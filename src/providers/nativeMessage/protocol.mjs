// Native provider contract v1. Declarative metadata only; no executable JS, URLs for inference,
// custom headers, arbitrary host names/commands, or generic native RPC.
export const NATIVE_PROVIDER_KIND = "native-message";
export const NATIVE_PROVIDER_PROTOCOL = 1;
export const NATIVE_PROVIDER_PORT = "kiss-native-provider-v1";
export const GRANT_NATIVE_TAB = "kiss:native-provider:grant-tab";
export const NATIVE_PROVIDER_ENABLED =
  process.env.REACT_APP_NATIVE_PROVIDERS === "true" &&
  ["chrome", "edge"].includes(process.env.REACT_APP_CLIENT);
export const isNativeProvider = api =>
  api?.provider?.implementation?.kind === NATIVE_PROVIDER_KIND;
export const nativeManifest = manifest =>
  manifest?.services?.some?.(s => s?.implementation?.kind === NATIVE_PROVIDER_KIND);
export const err = code => Object.assign(new Error(code),{code});
const requireValid=(ok,code="INVALID_NATIVE_PROVIDER")=>{if(!ok)throw err(code);};
const exact=(o,keys)=>o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const text=(x,n)=>typeof x==="string"&&x.trim().length>0&&x.length<=n;
const identifier=x=>typeof x==="string"&&/^[a-zA-Z0-9_-]{1,128}$/.test(x);
const model=x=>typeof x==="string"&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(x);
const lang=x=>typeof x==="string"&&/^[A-Za-z][A-Za-z0-9-]{1,34}$/.test(x);
export function hostFor(id){
  requireValid(typeof id==="string"&&/^[a-z][a-z0-9-]{1,62}$/.test(id)&&!id.includes("--"));
  return "com.kissnative.provider."+id.replaceAll("-","_");
}
export function safeHelpURL(raw){
  try{const u=new URL(raw);return u.protocol==="https:"&&!u.username&&!u.password?u.href:"";}
  catch{return "";}
}
export function validateNativeManifest(raw){
  // 仅允许单一翻译能力及固定协议，拒绝混用 HTTP 声明式规则、脚本、命令或其它网络配置。
  requireValid(exact(raw,["kind","apiVersion","id","version","name","description","services"]) &&
    raw.kind==="provider"&&raw.apiVersion===3&&typeof raw.version==="string"&&/^\d+\.\d+\.\d+$/.test(raw.version)&&text(raw.name,120)&&text(raw.description,2000)&&
    Array.isArray(raw.services)&&raw.services.length===1);
  const s=raw.services[0];
  requireValid(exact(s,["id","name","implementation","capabilities","nativeUi"])&&identifier(s.id)&&!["__proto__","constructor","prototype"].includes(s.id)&&text(s.name,120)&&
    exact(s.implementation,["kind","protocolVersion","host"])&&s.implementation.kind===NATIVE_PROVIDER_KIND&&
    s.implementation.protocolVersion===NATIVE_PROVIDER_PROTOCOL&&s.implementation.host===hostFor(raw.id)&&
    exact(s.capabilities,["translate"]));
  const t=s.capabilities.translate;
  requireValid(exact(t,["handler","outputModes","batch"])&&t.handler==="translate"&&
    Array.isArray(t.outputModes)&&t.outputModes.length===1&&t.outputModes[0]==="complete"&&
    exact(t.batch,["supported","maxItems"])&&t.batch.supported===true&&Number.isInteger(t.batch.maxItems)&&t.batch.maxItems>=1&&t.batch.maxItems<=100);
  const ui=s.nativeUi;
  requireValid(exact(ui,["loginLabel","consentText","welcomeText","usageLabel","usageUrl","setupText"])&&
    text(ui.loginLabel,100)&&text(ui.consentText,2000)&&text(ui.welcomeText,2000)&&text(ui.usageLabel,120)&&
    safeHelpURL(ui.usageUrl)&&text(ui.setupText,2000));
  return raw;
}
const empty=new Set(["status","models","acknowledge-plan","resume"]);
export function validTranslation(p){
  return exact(p,["items","sourceLanguage","targetLanguage"])&&lang(p.sourceLanguage)&&lang(p.targetLanguage)&&p.targetLanguage.toLowerCase()!=="auto"&&Array.isArray(p.items)&&p.items.length>0&&p.items.length<=100&&
    p.items.every(i=>exact(i,["id","text"])&&typeof i.id==="string"&&/^[0-9]{1,6}$/.test(i.id)&&typeof i.text==="string")&&
    new Set(p.items.map(i=>i.id)).size===p.items.length&&p.items.reduce((n,i)=>n+i.text.length,0)<=24000;
}
export function requestFor(message){
  requireValid(exact(message,["apiSlug","method","payload"])&&identifier(message.apiSlug),"INVALID_NATIVE_REQUEST");
  const {method,payload:p}=message;
  const valid=empty.has(method)?exact(p,[]):method==="translate"?validTranslation(p):
    method==="login"?exact(p,["id","consent","enablePlan"])&&(p.id===""||identifier(p.id))&&p.consent===true&&typeof p.enablePlan==="boolean":
    ["logout","activate"].includes(method)?exact(p,["id"])&&identifier(p.id):
    method==="choose-model"?exact(p,["id","model"])&&identifier(p.id)&&model(p.model):false;
  requireValid(valid,"INVALID_NATIVE_REQUEST");
  return message;
}
export function trustedPackage(instance,pack){
  // Host 名只来自本机明确认可的 JSON 文件，不信任同步过来的实例快照。
  requireValid(isNativeProvider(instance)&&!instance.isDisabled&&instance.provider.source?.external===true&&
    instance.enabledCapabilities?.includes("translate")&&pack?.source?.kind==="file"&&
    typeof pack.integrity==="string"&&pack.nativeTrust===pack.integrity,"NATIVE_PROVIDER_NOT_TRUSTED");
  validateNativeManifest(pack.manifest);
  const source=instance.provider.source,s=pack.manifest.services[0];
  requireValid(source.pluginId===pack.manifest.id&&source.serviceId===s.id&&source.version===pack.manifest.version&&
    instance.provider.implementation.host===s.implementation.host&&instance.provider.implementation.protocolVersion===1&&
    exact(instance.provider.nativeUi,Object.keys(s.nativeUi))&&Object.keys(s.nativeUi).every(k=>instance.provider.nativeUi[k]===s.nativeUi[k]),"NATIVE_PROVIDER_NOT_TRUSTED");
  return {host:s.implementation.host,providerId:pack.manifest.id,maxItems:s.capabilities.translate.batch.maxItems,nativeUi:s.nativeUi};
}
export function allowedSender(sender,runtime,method){
  if(sender?.id!==runtime.id)return false;
  try{
    const page=new URL(sender.url),root=new URL(runtime.getURL("/"));
    if(page.protocol===root.protocol&&page.hostname===root.hostname)
      return page.pathname==="/options.html"||(method==="translate"&&page.pathname==="/popup.html");
    return method==="translate"&&sender.frameId===0&&Number.isInteger(sender.tab?.id)&&["http:","https:"].includes(page.protocol);
  }catch{return false;}
}
export function pageURL(raw){
  try{const u=new URL(raw);u.hash="";return ["https:","http:"].includes(u.protocol)?u.href:"";}
  catch{return "";}
}
export function grantMatches(grant,sender,apiSlug,now=Date.now()){
  return sender?.frameId===0&&Number.isInteger(sender.tab?.id)&&grant?.apiSlug===apiSlug&&Boolean(grant.url)&&grant.url===pageURL(sender.url)&&now<grant.expires;
}
function safeState(result){
  requireValid(result&&Array.isArray(result.profiles)&&result.profiles.length<=24&&typeof result.noticeSeen==="boolean"&&(result.activeId===""||identifier(result.activeId)),"NATIVE_RESPONSE_INVALID");
  const ids=new Set();
  const profiles=result.profiles.map(p=>{
    requireValid(identifier(p?.id)&&!ids.has(p.id)&&text(p.label,400)&&(p.model===""||model(p.model))&&["signedIn","planEnabled","consented"].every(k=>typeof p[k]==="boolean"),"NATIVE_RESPONSE_INVALID");
    ids.add(p.id);
    return {id:p.id,label:p.label,model:p.model,signedIn:p.signedIn,planEnabled:p.planEnabled,consented:p.consented,
      ...(typeof p.pausedUntil==="string"&&p.pausedUntil.length<=80&&{pausedUntil:p.pausedUntil})};
  });
  requireValid(result.activeId===""||ids.has(result.activeId),"NATIVE_RESPONSE_INVALID");
  return {activeId:result.activeId,noticeSeen:result.noticeSeen,profiles};
}
export function safeResult(method,result,payload){
  // 不把原生响应原样广播给内容脚本/选项页。所有字段均按方法投影。
  if(method==="translate"){
    requireValid(Array.isArray(result?.items)&&result.items.length===payload.items.length,"NATIVE_RESPONSE_INVALID");
    const map=new Map();
    for(const row of result.items){
      requireValid(exact(row,["id","text"])&&typeof row.id==="string"&&typeof row.text==="string"&&row.text.length<=240000&&!map.has(row.id),"NATIVE_RESPONSE_INVALID");map.set(row.id,row.text);
    }
    requireValid(payload.items.every(i=>map.has(i.id)),"NATIVE_RESPONSE_INVALID");
    return {items:payload.items.map(i=>({id:i.id,text:map.get(i.id)}))};
  }
  if(method==="models"){
    requireValid(Array.isArray(result)&&result.length<=1000,"NATIVE_RESPONSE_INVALID");
    const ids=new Set();
    return result.map(m=>{
      requireValid(model(m?.slug)&&text(m.display_name,240)&&!ids.has(m.slug),"NATIVE_RESPONSE_INVALID");ids.add(m.slug);return {slug:m.slug,display_name:m.display_name};
    });
  }
  if(method==="logout"){
    requireValid(typeof result?.remoteConfirmed==="boolean","NATIVE_RESPONSE_INVALID");return {state:safeState(result.state),remoteConfirmed:result.remoteConfirmed};
  }
  return safeState(result);
}
