import test from "node:test";
import assert from "node:assert/strict";
import {attemptFor,ruleFor,SyntheticProvider,finish,validate} from "../extension/oauth.mjs";
const setup=async()=>{const p=new SyntheticProvider();const a=await attemptFor("demo-personal");const q=new URL(p.authorize(a,true)).search;return {p,a,q};};
test("valid synthetic grant and translation, revoke and reuse registration",async()=>{
 const {p,a,q}=await setup();
 const s=await finish(a,q,p);
 assert.equal(p.translate(s.accessToken,"Hello, world!"),"你好，世界！");
 assert.throws(()=>p.translate(s.accessToken,"secret"),/fixed/);
 await assert.rejects(finish(a,q,p),/Used/);
 p.revoke(s.accessToken); assert.throws(()=>p.translate(s.accessToken,"Hello, world!"),/live/);
 const b=await attemptFor(a.account,s.client);
 const second=await finish(b,new URL(p.authorize(b,true)).search,p);
 assert.equal(second.client,s.client);
 const c=await attemptFor("demo-workspace");
 const third=await finish(c,new URL(p.authorize(c,true)).search,p);
 assert.notEqual(third.client,s.client);
});
test("wrong or duplicate state; denied consent; expired callback",async()=>{
 const {p,a,q}=await setup();
 await assert.rejects(finish({...a,state:"wrong"},q,p),/state/);
 await assert.rejects(finish(a,q+"&state="+a.state,p),/Ambiguous/);
 await assert.rejects(finish(a,new URL(p.authorize(a,false)).search,p),/denied/);
 await assert.rejects(finish({...a,deadline:0},q,p),/expired/);
});
test("PKCE, redirect URI, client mismatch fail and consume code",async()=>{
 for(const bad of [{verifier:"wrong"},{redirectUri:"http://127.0.0.1:55555/other"},{registeredClient:"wrong"}]){
  const {p,a,q}=await setup();
  await assert.rejects(finish({...a,...bad},q,p));
  if(!bad.registeredClient) await assert.rejects(finish(a,q,p),/Used/);
 }
});
test("signed ID token validates issuer/audience/nonce and signature",async()=>{
 const {p,a,q}=await setup();const s=await finish(a,q,p);const k=await p.key();
 await assert.rejects(validate(s.idToken,k,s.client,{...a,nonce:"wrong"}),/nonce/);
 await assert.rejects(validate(s.idToken,k,"wrong",a),/audience/);
 await assert.rejects(validate(s.idToken,await new SyntheticProvider().key(),s.client,a),/signature/);
});
test("DNR regex matches only exact synthetic callback with query and tab id",async()=>{
 const {a}=await setup(),r=ruleFor(a,42,"chrome-extension://demo/callback.html"),rx=new RegExp(r.condition.regexFilter);
 assert.equal(r.condition.isUrlFilterCaseSensitive,true); assert.deepEqual(r.condition.tabIds,[42]); assert.deepEqual(r.condition.resourceTypes,["main_frame"]);
 assert.ok(rx.test(a.redirectUri+"?code=demo"));
 assert.ok(!rx.test(a.redirectUri)); assert.ok(!rx.test(a.redirectUri.replace("/_kiss_synthetic/","/other/")+"?code=demo"));
 assert.ok(!rx.test("http://127.0.0.1:1455/auth/callback?code=real"));
 assert.equal((a.redirectUri+"?code=demo").replace(rx,r.action.redirect.regexSubstitution.replace("\\1","$1")),"chrome-extension://demo/callback.html?code=demo");
});
