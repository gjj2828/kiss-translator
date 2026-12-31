import test from "node:test";
import assert from "node:assert/strict";
const base="chrome-extension://synthetic-test/";
function event(){const handlers=[];return {addListener(f){handlers.push(f);},fire(...args){for(const f of handlers)f(...args);},handlers};}
function simulateChrome(){
  let id=100;
  const tabs=new Map(), rules=new Map(), onMessage=event(), onRemoved=event();
  return {
    tabs:{onRemoved,async create({url}){const tab={id:++id,url};tabs.set(tab.id,tab);return tab;},
      async update(id,{url}){tabs.get(id).url=url;return tabs.get(id);}},
    declarativeNetRequest:{
      async getSessionRules(){return [...rules.values()];},
      async updateSessionRules({removeRuleIds=[],addRules=[]}){for(const key of removeRuleIds)rules.delete(key);for(const r of addRules)rules.set(r.id,r);}
    },
    runtime:{id:"synthetic-test",getURL:p=>base+p,onMessage},
    action:{onClicked:event()},
    // 仿真 Chrome 的规则匹配；此测试不能替代真正浏览器。
    redirect(url,tabId){
      for(const r of rules.values()){
        const re=new RegExp(r.condition.regexFilter);
        if(r.condition.tabIds.includes(tabId)&&r.condition.resourceTypes.includes("main_frame")&&re.test(url))
          return url.replace(re,r.action.redirect.regexSubstitution.replace("\\1","$1"));
      }
      return url;
    },
    ask(op,tabId,page,params={}){
      return new Promise(resolve=>onMessage.handlers.at(-1)({op,...params},{id:"synthetic-test",url:base+page,tab:{id:tabId}},resolve));
    }
  };
}
test("worker entrypoint: consent, scoped callback, account reuse, rejection, cancel, restart",async()=>{
 const c=simulateChrome();globalThis.chrome=c;
 await import("../extension/worker.mjs");
 const ui=(op,p)=>c.ask(op,1,"index.html",p);
 assert.equal((await ui("translate",{phrase:"Hello, world!"})).ok,false);
 async function start(account){
   assert.equal((await ui("begin",{account})).ok,true);
   const [rule]=await c.declarativeNetRequest.getSessionRules();
   assert.ok(rule);
   return rule.condition.tabIds[0];
 }
 async function callback(id,allow){
   const r=await c.ask("authorize",id,"authorize.html",{allow});
   assert.equal(r.ok,true);
   const url=r.data.location;
   assert.equal(c.redirect(url,id+1000),url);
   const unrelated="http://127.0.0.1:1455/auth/callback?code=not-real";
   assert.equal(c.redirect(unrelated,id),unrelated);
   const result=c.redirect(url,id);
   assert.ok(result.startsWith(base+"callback.html?"));
   const query=new URL(result).search;
   assert.equal((await c.ask("callback",id+1,"callback.html",{query})).ok,false);
   return c.ask("callback",id,"callback.html",{query});
 }
 const first=await start("demo-personal");
 assert.equal((await callback(first,true)).ok,true);
 const session=(await ui("status")).data;
 assert.equal(session.account,"demo-personal");assert.ok(session.client.startsWith("demo_client_"));
 assert.deepEqual(await c.declarativeNetRequest.getSessionRules(),[]);
 assert.equal((await ui("translate",{phrase:"Hello, world!"})).data.text,"你好，世界！");
 assert.equal((await c.ask("translate",2,"authorize.html",{phrase:"Hello, world!"})).ok,false);
 assert.equal((await ui("signout")).ok,true);
 assert.equal((await ui("translate",{phrase:"Hello, world!"})).ok,false);
 const second=await start("demo-personal");
 assert.equal((await callback(second,true)).ok,true);
 assert.equal((await ui("status")).data.client,session.client);
 const third=await start("demo-workspace");
 assert.equal((await callback(third,false)).ok,false);
 assert.equal((await ui("status")).data.account,session.account);
 assert.deepEqual(await c.declarativeNetRequest.getSessionRules(),[]);
 const fourth=await start("demo-workspace");
 assert.equal((await callback(fourth,true)).ok,true);
 assert.notEqual((await ui("status")).data.client,session.client);
 const fifth=await start("demo-personal");
 assert.equal((await ui("cancel")).ok,true);
 assert.equal((await c.ask("authorize",fifth,"authorize.html",{allow:true})).ok,false);
 assert.deepEqual(await c.declarativeNetRequest.getSessionRules(),[]);
 // 重新实例化 worker，模拟浏览器丢失内存而临时 DNR 规则尚存。
 await c.declarativeNetRequest.updateSessionRules({addRules:[{id:1}]});
 await import("../extension/worker.mjs?restart");
 assert.equal((await ui("status")).data.account,null);
 assert.equal((await ui("translate",{phrase:"Hello, world!"})).ok,false);
 assert.deepEqual(await c.declarativeNetRequest.getSessionRules(),[]);
});
