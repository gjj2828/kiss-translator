import { parseProviderJson } from "../package";
import { STOKEY_SETTING } from "../../config/storage";
import { createServiceInstance } from "../instances";
import { installNativeProviderRelay, grantNativeTab } from "./background";
import { trustedPackage, NATIVE_PROVIDER_PORT } from "./protocol.mjs";

jest.mock("../../libs/storage",()=>({getSettingWithDefault:jest.fn()}));
jest.mock("../packageStore",()=>({getProviderPackage:jest.fn(),subscribeProviderPackageChanges:jest.fn()}));
jest.mock("../packageFingerprint",()=>({packageFingerprint:jest.fn()}));

const fixture={"kind":"provider","apiVersion":3,"id":"fixture-native","version":"1.0.0","name":"Fixture Native","description":"Local example","services":[{"id":"translate","name":"Fixture Translate","implementation":{"kind":"native-message","protocolVersion":1,"host":"com.kissnative.provider.fixture_native"},"capabilities":{"translate":{"handler":"translate","outputModes":["complete"],"batch":{"supported":true,"maxItems":10}}},"nativeUi":{"loginLabel":"Fixture sign-in","consentText":"Fixture consent","welcomeText":"Fixture usage","usageLabel":"Usage","usageUrl":"https://example.invalid/usage","setupText":"Install fixture separately"}}]};
const payload={items:[{id:"0",text:"hello"}],sourceLanguage:"en",targetLanguage:"zh-CN"};
function fakeEvent(){const handlers=[];return {addListener(f){handlers.push(f);},fire(...args){for(const f of handlers)f(...args);},handlers};}
function createFixture(){
  const pack={...parseProviderJson(fixture),source:{kind:"file"},integrity:"hash",nativeTrust:"hash"};
  const instance=createServiceInstance(pack.manifest,"translate",pack.implementations.translate,{},"fixture_instance");
  const ports=[],grants=new Map(),calls=[];
  const c={
    runtime:{id:"fixture",getURL:p=>"chrome-extension://fixture"+p,onConnect:fakeEvent(),
      connectNative(host){
        const native={onMessage:fakeEvent(),onDisconnect:fakeEvent(),disconnect(){},postMessage(message){calls.push({host,message,native});}};
        return native;
      }},
    tabs:{onRemoved:fakeEvent(),onUpdated:fakeEvent(),get:async id=>({id,active:true,url:"https://example.invalid/article"})},
    storage:{onChanged:fakeEvent(),session:{async get(key){return {[key]:grants.get(key)};},async set(values){for(const [k,v] of Object.entries(values))grants.set(k,v);},async remove(key){grants.delete(key);}}},
    permissions:{contains:jest.fn(async()=>true),onRemoved:fakeEvent()},
  };
  const resolve=async()=>trustedPackage(instance,pack);
  installNativeProviderRelay(c,{resolve,profile:async()=>"a".repeat(32),subscribe:()=>()=>{}});
  function front(sender){
    const p={name:NATIVE_PROVIDER_PORT,sender,onMessage:fakeEvent(),onDisconnect:fakeEvent(),postMessage:jest.fn()};
    ports.push(p);c.runtime.onConnect.fire(p);return p;
  }
  return {pack,instance,c,calls,front,resolve};
}
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
test("local JSON becomes a normal external service, but port guards trust, tab and payload",async()=>{
  const {instance,c,calls,front,pack,resolve}=createFixture();
  expect(instance.apiType).toBe("Plugin");
  expect(instance.provider.implementation.kind).toBe("native-message");
  const web={id:"fixture",url:"https://example.invalid/article",frameId:0,tab:{id:9}};
  const options={id:"fixture",url:c.runtime.getURL("/options.html")};
  const request={apiSlug:instance.apiSlug,method:"translate",payload};
  const ungranted=front(web);ungranted.onMessage.fire(request);await tick();
  expect(ungranted.postMessage).toHaveBeenCalledWith({error:{code:"NATIVE_TAB_NOT_GRANTED"}});
  expect(calls).toHaveLength(0);
  const untrustedGrant=await grantNativeTab({tabId:9,apiSlug:instance.apiSlug,expectedURL:web.url,enable:true},web,c,resolve);
  expect(untrustedGrant).toBe(false);
  expect(await grantNativeTab({tabId:9,apiSlug:instance.apiSlug,expectedURL:web.url,enable:true},{id:"fixture",url:c.runtime.getURL("/popup.html")},c,resolve)).toBe(true);
  const allowed=front(web);allowed.onMessage.fire(request);await tick();
  expect(calls[0].host).toBe("com.kissnative.provider.fixture_native");
  expect(calls[0].message).toEqual({providerId:"fixture-native",protocolVersion:1,profile:"a".repeat(32),method:"translate",payload});
  c.storage.onChanged.fire({[STOKEY_SETTING]:{newValue:JSON.stringify({transApis:[instance],uiLang:"en"})}},"local");
  expect(allowed.postMessage).not.toHaveBeenCalled();
  calls[0].native.onMessage.fire({result:{items:[{id:"0",text:"fixture translation"}]}});await tick();
  expect(allowed.postMessage).toHaveBeenCalledWith({result:{items:[{id:"0",text:"fixture translation"}]}});
  const wrong=front(web);wrong.onMessage.fire({...request,method:"status",payload:{}});await tick();
  expect(wrong.postMessage).toHaveBeenCalledWith({error:{code:"NATIVE_SENDER_DENIED"}});
  c.permissions.contains.mockResolvedValueOnce(false);
  const denied=front(options);denied.onMessage.fire({apiSlug:instance.apiSlug,method:"status",payload:{}});await tick();
  expect(denied.postMessage).toHaveBeenCalledWith({error:{code:"NATIVE_PERMISSION_REQUIRED"}});
  pack.nativeTrust=undefined;
  const revoked=front(options);revoked.onMessage.fire({apiSlug:instance.apiSlug,method:"status",payload:{}});await tick();
  expect(revoked.postMessage).toHaveBeenCalledWith({error:{code:"NATIVE_PROVIDER_NOT_TRUSTED"}});
  expect(calls).toHaveLength(1);
});
