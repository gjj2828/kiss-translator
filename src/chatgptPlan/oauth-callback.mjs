// 实验性兼容路径，非官方 OSS listener。本扩展只接收自己发起的、指定标签页的 OAuth 回调。
export const CALLBACK_PATH="/chatgpt-plan-callback.html";
export const CALLBACK_ACTION="kiss:chatgpt-plan:oauth-callback";
export const CALLBACK_RULE=783225;
export function makeCallbackRule(uri,tabId,extensionURL){
  const escaped=uri.replace(/[.*+?^$()|[\]\\{}]/g,"\\$&");
  return {
    id:CALLBACK_RULE,priority:1000,
    condition:{regexFilter:"^"+escaped+"(\\?.*)$",isUrlFilterCaseSensitive:true,resourceTypes:["main_frame"],tabIds:[tabId]},
    action:{type:"redirect",redirect:{regexSubstitution:extensionURL+"\\1"}}
  };
}
const error=code=>Object.assign(new Error(code),{code});
export function installBrowserCallback(chrome){
  let pending;
  const cleanup=()=>chrome.declarativeNetRequest.updateSessionRules({removeRuleIds:[CALLBACK_RULE]});
  // 仅清理本模块规则，不能删除 KISS 其它 DNR 规则。
  const ready=cleanup();
  void ready.catch(()=>{});
  chrome.runtime.onMessage.addListener((m,s,reply)=>{
    if(m?.action!==CALLBACK_ACTION) return false;
    const p=pending;
    // 先验证发送页和标签，任何内容脚本/普通网页的消息都不接收。
    if(!p || s?.id!==chrome.runtime.id || s.tab?.id!==p.tabId || s.frameId!==0 ||
       s.url?.split(/[?#]/,1)[0]!==chrome.runtime.getURL(CALLBACK_PATH) ||
       typeof m.query!=="string" || m.query.length>8192){
      reply({ok:false});
      return false;
    }
    if(p.done){reply({ok:false});return false;}
    const params=new URLSearchParams(m.query);
    if(params.getAll("state").length!==1 || params.get("state")!==p.state){
      reply({ok:false});
      return false;
    }
    p.done=true;
    p.receive(m.query);
    reply({ok:true});
    return false;
  });
  return async function open(attempt, authorizationURL,signal){
    await ready;
    if(pending)throw error("ACCOUNT_CHANGING");
    if(signal?.aborted)throw error("CONSENT_DECLINED");
    const tab=await chrome.tabs.create({url:"about:blank"});
    let timeout,keepalive,removed,abort;
    const p={state:attempt.state,tabId:tab.id,done:false,receive:undefined};
    pending=p;
    const result=new Promise((resolve,reject)=>{
      p.receive=resolve;
      removed=id=>{if(id===tab.id)reject(error("CONSENT_DECLINED"));};
      abort=()=>reject(error("CONSENT_DECLINED"));
      chrome.tabs.onRemoved.addListener(removed);
      signal?.addEventListener("abort",abort,{once:true});
      timeout=setTimeout(()=>reject(error("SIGN_IN_TIMEOUT")),180000);
      // MV3 worker 不保证常驻。仅在用户发起、限时的 OAuth 事务中维持其生命周期。
      keepalive=setInterval(()=>{void chrome.runtime.getPlatformInfo().catch(()=>{});},20000);
    });
    void result.catch(()=>{});
    try {
      await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds:[CALLBACK_RULE],addRules:[makeCallbackRule(attempt.redirectUri,tab.id,chrome.runtime.getURL(CALLBACK_PATH))]
      });
      if(signal?.aborted)throw error("CONSENT_DECLINED");
      await chrome.tabs.update(tab.id,{url:authorizationURL});
      return await result;
    } finally {
      pending=null;
      clearTimeout(timeout);clearInterval(keepalive);
      chrome.tabs.onRemoved.removeListener(removed);
      signal?.removeEventListener("abort",abort);
      // 失败也清理；没有故障 URL/标签页查询回退，不读取其它 OAuth 回调。
      await cleanup();
    }
  };
}
