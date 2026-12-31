import test from "node:test";
import assert from "node:assert/strict";
import {validateNativeManifest,hostFor,requestFor,allowedSender,grantMatches,trustedPackage,safeResult} from "../protocol.mjs";
const fixture={"kind":"provider","apiVersion":3,"id":"fixture-native","version":"1.0.0","name":"Fixture Native","description":"Local example","services":[{"id":"translate","name":"Fixture Translate","implementation":{"kind":"native-message","protocolVersion":1,"host":"com.kissnative.provider.fixture_native"},"capabilities":{"translate":{"handler":"translate","outputModes":["complete"],"batch":{"supported":true,"maxItems":10}}},"nativeUi":{"loginLabel":"Fixture sign-in","consentText":"Fixture consent","welcomeText":"Fixture usage","usageLabel":"Usage","usageUrl":"https://example.invalid/usage","setupText":"Install fixture separately"}}]};
const payload={items:[{id:"0",text:"hello"}],sourceLanguage:"en",targetLanguage:"zh-CN"};
const api={apiSlug:"fixture_instance",enabledCapabilities:["translate"],provider:{implementation:fixture.services[0].implementation,nativeUi:fixture.services[0].nativeUi,source:{external:true,version:"1.0.0",pluginId:fixture.id,serviceId:"translate"}}};
const pack={manifest:fixture,source:{kind:"file"},integrity:"fixtureHash",nativeTrust:"fixtureHash"};
test("generic declaration, fixed deterministic host name and version",()=>{
 assert.equal(validateNativeManifest(fixture),fixture);assert.equal(hostFor(fixture.id),"com.kissnative.provider.fixture_native");
 for(const mutate of [
  x=>x.services[0].implementation.host="com.other.app",
  x=>x.services[0].implementation.protocolVersion=2,
  x=>x.services[0].implementation.command="exec",
  x=>x.services[0].capabilities.chat={handler:"chat"},
  x=>x.services[0].nativeUi.usageUrl="javascript:alert(1)",
  x=>x.permissions={network:["https://example.invalid"]},
 ]){const x=structuredClone(fixture);mutate(x);assert.throws(()=>validateNativeManifest(x));}
});
test("only exact installed local snapshot grants a host",()=>{
 assert.equal(trustedPackage(api,pack).host,fixture.services[0].implementation.host);
 for(const bad of [{...pack,source:{kind:"json"}},{...pack,nativeTrust:undefined},{...pack,nativeTrust:"different"}])
   assert.throws(()=>trustedPackage(api,bad),/TRUSTED/);
 assert.throws(()=>trustedPackage({...api,isDisabled:true},pack));
 const forged=structuredClone(api);forged.provider.implementation.host="com.kissnative.provider.other";
 assert.throws(()=>trustedPackage(forged,pack));
 const forgedConsent=structuredClone(api);forgedConsent.provider.nativeUi.consentText="misleading consent";
 assert.throws(()=>trustedPackage(forgedConsent,pack));
});
test("translation protocol rejects arbitrary payload, method, and host",()=>{
 assert.equal(requestFor({apiSlug:api.apiSlug,method:"translate",payload}).payload,payload);
 for(const key of ["url","headers","model","prompt","document","tools","host"]){
   assert.throws(()=>requestFor({apiSlug:api.apiSlug,method:"translate",payload:{...payload,[key]:"bad"}}));
 }
 assert.throws(()=>requestFor({apiSlug:api.apiSlug,method:"responses",payload:{}}));
 assert.throws(()=>requestFor({apiSlug:api.apiSlug,method:"login",payload:{consent:false,id:"",enablePlan:false}}));
});
test("trusted controls and translation grant exact current tab/URL/service",()=>{
 const runtime={id:"fixture",getURL:p=>"chrome-extension://fixture"+p};
 const web={id:"fixture",url:"https://example.invalid/a",frameId:0,tab:{id:5}};
 const options={id:"fixture",url:runtime.getURL("/options.html")};
 assert.ok(allowedSender(options,runtime,"login"));assert.ok(!allowedSender(web,runtime,"login"));
 assert.ok(allowedSender(web,runtime,"translate"));assert.ok(!allowedSender({...web,frameId:1},runtime,"translate"));
 const grant={apiSlug:api.apiSlug,url:web.url,expires:1000};
 assert.ok(grantMatches(grant,web,api.apiSlug,0));
 assert.ok(!grantMatches(grant,web,"different",0));assert.ok(!grantMatches(grant,{...web,url:"https://example.invalid/b"},api.apiSlug,0));
 assert.ok(!grantMatches(grant,web,api.apiSlug,1000));
});
test("strict result projection strips unknown host data and verifies item IDs",()=>{
 const state={activeId:"x",noticeSeen:true,profiles:[{id:"x",label:"Fixture",model:"m",signedIn:true,planEnabled:true,consented:true,token:"never disclose"}],access_token:"private"};
 assert.ok(!JSON.stringify(safeResult("status",state,{})).includes("private"));
 assert.ok(!JSON.stringify(safeResult("status",state,{})).includes("never disclose"));
 assert.deepEqual(safeResult("translate",{items:[{id:"0",text:"hi"}]},payload),{items:[{id:"0",text:"hi"}]});
 assert.throws(()=>safeResult("translate",{items:[{id:"1",text:"hi"}]},payload));
});
