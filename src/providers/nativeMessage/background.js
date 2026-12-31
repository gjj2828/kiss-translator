import {
  NATIVE_PROVIDER_ENABLED,NATIVE_PROVIDER_PORT,NATIVE_PROVIDER_PROTOCOL,err,
  allowedSender,requestFor,trustedPackage,grantMatches,pageURL,safeResult,
} from "./protocol.mjs";
import { getSettingWithDefault } from "../../libs/storage";
import { STOKEY_SETTING } from "../../config/storage";
import { getProviderPackage,subscribeProviderPackageChanges } from "../packageStore";
import { packageFingerprint } from "../packageFingerprint";
import { availableServiceIds } from "../lifecycle";

const KEY=tabId=>"kiss-native-provider-tab-"+tabId;
const optional={permissions:["nativeMessaging"]};
let profilePromise;
function profileId(){
  if(!profilePromise)profilePromise=new Promise((resolve,reject)=>{
    const req=indexedDB.open("kiss-native-provider-profile-v1",1);
    req.onupgradeneeded=()=>req.result.createObjectStore("profile");
    req.onerror=()=>reject(err("NATIVE_STORAGE"));
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction("profile","readwrite"),store=tx.objectStore("profile"),get=store.get("id");
      let id;
      get.onsuccess=()=>{
        id=get.result;
        if(typeof id!=="string"||!/^[a-f0-9]{32}$/.test(id)){
          id=globalThis.crypto.randomUUID().replaceAll("-","");store.put(id,"id");
        }
      };
      tx.oncomplete=()=>{db.close();resolve(id);};
      tx.onabort=tx.onerror=()=>{db.close();reject(err("NATIVE_STORAGE"));};
    };
  }).catch(e=>{profilePromise=null;throw e;});
  return profilePromise;
}
async function resolveProvider(apiSlug){
  const setting=await getSettingWithDefault();
  const instance=setting.transApis.find(api=>api.apiSlug===apiSlug&&!api.isDisabled);
  const id=instance?.provider?.source?.pluginId;
  if(!id)throw err("NATIVE_PROVIDER_NOT_TRUSTED");
  const pack=await getProviderPackage(id);
  const provider=trustedPackage(instance,pack);
  if(await packageFingerprint(pack)!==pack.integrity)throw err("NATIVE_PROVIDER_NOT_TRUSTED");
  return provider;
}
// Grant only from the actual extension toolbar popup, not KISS DOM messages or
// content scripts. Resolve the chosen service on the privileged side as well.
export async function grantNativeTab(args,sender,chrome=globalThis.chrome,resolve=resolveProvider){
  if(!NATIVE_PROVIDER_ENABLED||!chrome?.runtime)return false;
  if(sender?.id!==chrome.runtime.id||sender.url?.split(/[?#]/,1)[0]!==chrome.runtime.getURL("/popup.html"))return false;
  if(!Number.isInteger(args?.tabId)||typeof args.apiSlug!=="string"||typeof args.enable!=="boolean"||(args.enable&&typeof args.expectedURL!=="string"))return false;
  const key=KEY(args.tabId);
  if(!args.enable){await chrome.storage.session.remove(key);return true;}
  const tab=await chrome.tabs.get(args.tabId),url=pageURL(tab.url);
  if(!tab.active||!url||url!==pageURL(args.expectedURL))return false;
  await resolve(args.apiSlug);
  await chrome.storage.session.set({[key]:{url,apiSlug:args.apiSlug,expires:Date.now()+3600000}});
  return true;
}
const codeOf=e=>typeof e?.code==="string"&&/^[A-Z0-9_]{1,80}$/.test(e.code)?e.code:"NATIVE_PROVIDER_ERROR";

export function installNativeProviderRelay(chrome=globalThis.chrome,{resolve=resolveProvider,profile=profileId,subscribe=subscribeProviderPackageChanges}={}){
  if(!NATIVE_PROVIDER_ENABLED||!chrome?.runtime)return;
  const runtime=chrome.runtime;
  // Each native host has its own account-change lock and concurrent request limit.
  const active=new Set(),controls=new Set();
  const cancelTab=id=>{
    chrome.storage.session.remove(KEY(id)).catch(()=>{});
    for(const task of active)if(task.tabId===id)task.finish({error:{code:"NATIVE_TAB_NOT_GRANTED"}});
  };
  chrome.tabs.onRemoved.addListener(cancelTab);
  chrome.tabs.onUpdated.addListener((id,change)=>{if(change.status==="loading")cancelTab(id);});
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area!=="local"||!changes[STOKEY_SETTING])return;
    const enabled=availableServiceIds(changes[STOKEY_SETTING].newValue);
    if(!enabled)return;
    for(const task of active)if(!enabled.has(task.apiSlug))task.finish({error:{code:"SERVICE_UNAVAILABLE"}});
  });
  // Deleting or updating a local package invalidates any in-flight lease.
  subscribe(()=>{for(const task of active)task.finish({error:{code:"NATIVE_PROVIDER_CHANGED"}});});
  chrome.permissions.onRemoved?.addListener(p=>{
    if(p.permissions?.includes("nativeMessaging"))for(const task of active)task.finish({error:{code:"NATIVE_PERMISSION_REQUIRED"}});
  });
  runtime.onConnect.addListener(front=>{
    if(front.name!==NATIVE_PROVIDER_PORT)return;
    let native,task,started=false,closed=false,received=false;
    const finish=message=>{
      if(closed)return;
      closed=true;
      if(task){active.delete(task);if(task.control)controls.delete(task.host);}
      if(native){try{native.disconnect();}catch{/* closed */}}
      if(message){try{front.postMessage(message);}catch{/* closed */}}
    };
    front.onDisconnect.addListener(()=>finish());
    front.onMessage.addListener(async raw=>{
      if(started||closed)return;started=true;
      try{
        const m=requestFor(raw),sender=front.sender;
        if(!allowedSender(sender,runtime,m.method))throw err("NATIVE_SENDER_DENIED");
        const provider=await resolve(m.apiSlug);
        if(!(await chrome.permissions.contains(optional))||!runtime.connectNative)throw err("NATIVE_PERMISSION_REQUIRED");
        const isTranslate=m.method==="translate";
        if(isTranslate){
          if(m.payload.items.length>provider.maxItems)throw err("NATIVE_REQUEST_TOO_LARGE");
          const page=new URL(sender.url),root=new URL(runtime.getURL("/"));
          if(page.protocol!==root.protocol||page.hostname!==root.hostname){
            const key=KEY(sender.tab.id),stored=(await chrome.storage.session.get(key))[key];
            if(!grantMatches(stored,sender,m.apiSlug))throw err("NATIVE_TAB_NOT_GRANTED");
          }
        }
        if(closed)return;
        const control=["login","logout","activate","choose-model"].includes(m.method),host=provider.host;
        if(controls.has(host))throw err("ACCOUNT_CHANGING");
        if(isTranslate&&[...active].filter(t=>t.host===host&&t.translate).length>=8)throw err("TRANSLATION_BUSY");
        task={host,apiSlug:m.apiSlug,tabId:sender.tab?.id,control,translate:isTranslate,finish};
        if(control){
          controls.add(host);
          for(const old of active)if(old.host===host&&old.translate)old.finish({error:{code:"ACCOUNT_CHANGING"}});
        }
        active.add(task);
        const profileID=await profile();
        if(closed)return;
        // No generic connectNative wrapper exposed to plugin code. Fixed allowlisted
        // method/payload and deterministic trusted host identity only.
        native=runtime.connectNative(provider.host);
        native.onDisconnect.addListener(()=>{
          void runtime.lastError;
          finish({error:{code:"NATIVE_HOST_UNAVAILABLE"}});
        });
        native.onMessage.addListener(async response=>{
          if(closed||received)return;received=true;
          try{
            if(response?.error)throw err(codeOf(response.error));
            const current=await resolve(m.apiSlug);
            if(current.host!==host)throw err("NATIVE_PROVIDER_CHANGED");
            finish({result:safeResult(m.method,response?.result,m.payload)});
          }catch(e){finish({error:{code:codeOf(e)}});}
        });
        native.postMessage({protocolVersion:NATIVE_PROVIDER_PROTOCOL,providerId:provider.providerId,profile:profileID,method:m.method,payload:m.payload});
      }catch(e){finish({error:{code:codeOf(e)}});}
    });
  });
}
