import {accounts,attemptFor,ruleFor,check,finish,SyntheticProvider} from "./oauth.mjs";
const provider = new SyntheticProvider();
const registered = new Map(); // worker 内存：重启时全部销毁
let pending=null, active=null;
let message="尚未模拟授权。不能登录 ChatGPT。", serial=Promise.resolve();
// worker 重启后，旧内存事务失效；清理可能残留的 DNR session rule。
const ready=chrome.declarativeNetRequest.getSessionRules().then(rules=>chrome.declarativeNetRequest.updateSessionRules({removeRuleIds:rules.map(r=>r.id)}));
const queue=fn=>{
  const result=serial.then(()=>ready).then(fn);
  serial=result.catch(()=>{});
  return result;
};
const from=(s,page)=>s.id===chrome.runtime.id && s.url?.split(/[?#]/,1)[0]===chrome.runtime.getURL(page);
function status() {
  if (active && active.exp<=Date.now()/1000) {
    provider.revoke(active.accessToken); active=null; message="合成会话已过期。";
  }
  return {message,pending:!!pending,account:active?.account??null,client:active?.client??null};
}
async function clear() {
  clearTimeout(pending?.timer);
  pending=null;
  await chrome.declarativeNetRequest.updateSessionRules({removeRuleIds:[1]});
}
async function begin(account) {
  check(!pending,"已有模拟授权正在进行");
  const a=await attemptFor(account,registered.get(account));
  const tab=await chrome.tabs.create({url:"about:blank"});
  pending={...a,tabId:tab.id,authorized:false};
  try {
    await chrome.declarativeNetRequest.updateSessionRules({removeRuleIds:[1],addRules:[ruleFor(a,tab.id,chrome.runtime.getURL("callback.html"))]});
    pending.timer=setTimeout(()=>queue(async()=>{
      if(pending?.state===a.state) {await clear();message="模拟授权超时。";}
    }).catch(()=>{}),Math.max(0,a.deadline-Date.now()));
    message="等待合成授权…";
    await chrome.tabs.update(tab.id,{url:chrome.runtime.getURL("authorize.html")});
    return status();
  } catch(e) {await clear(); message="模拟授权无法启动。";throw e;}
}
async function handle(m,s) {
  const ui=from(s,"index.html");
  const localAuth=from(s,"authorize.html") && s.tab?.id===pending?.tabId;
  const cb=from(s,"callback.html") && s.tab?.id===pending?.tabId;
  // 仅接受本扩展的指定页面。普通网页没有后台接口或翻译代理。
  switch(m?.op) {
    case "status": check(ui,"Invalid sender");return status();
    case "begin": check(ui,"Invalid sender");return begin(m.account);
    case "cancel": check(ui,"Invalid sender");await clear();message="模拟授权已取消。";return status();
    case "info": check(localAuth && pending,"No synthetic transaction");return {account:pending.account};
    case "authorize":
      check(localAuth && pending && !pending.authorized && typeof m.allow==="boolean","No pending synthetic transaction");
      const location=provider.authorize(pending,m.allow);
      pending.authorized=true;
      return {location}; // 只有合成授权码；无令牌暴露给页面
    case "callback": {
      check(cb && pending?.authorized && typeof m.query==="string" && m.query.length<=2000,"No matching synthetic transaction");
      const a=pending;
      await clear();
      try {
        const next=await finish(a,m.query,provider);
        if(active) provider.revoke(active.accessToken);
        active=next;registered.set(next.account,next.client);message="合成授权成功（非 ChatGPT）";
        return {};
      } catch(e) {message="合成授权失败："+e.message;throw e;}
    }
    case "translate": check(ui && active && !pending,"No active synthetic session");return {text:provider.translate(active.accessToken,m.phrase)};
    case "signout":
      check(ui,"Invalid sender");
      if(pending) await clear();
      if(active) provider.revoke(active.accessToken);
      active=null;message="已模拟退出。";return status();
    default: throw new Error("Unknown synthetic operation");
  }
}
chrome.runtime.onMessage.addListener((m,s,reply)=>{
  queue(()=>handle(m,s)).then(data=>reply({ok:true,data}),e=>reply({ok:false,error:e.message}));
  return true;
});
chrome.tabs.onRemoved.addListener(id=>{
  queue(async()=>{if(pending?.tabId===id){await clear();message="合成授权标签页已关闭。";}}).catch(()=>{});
});
chrome.action.onClicked.addListener(()=>chrome.runtime.openOptionsPage());
