// 授权码仅在指定回调页与后台 worker 之间短时流转；不持久化、不输出 URL。
(async () => {
  const query=location.search;
  history.replaceState(null,"",location.pathname);
  const status=document.getElementById("status");
  try{
    const result=await chrome.runtime.sendMessage({action:"kiss:chatgpt-plan:oauth-callback",query});
    status.textContent=result?.ok?"Callback received. Check KISS settings for sign-in result.":"Callback rejected. Start a fresh sign-in from KISS settings.";
  }catch{
    status.textContent="Callback unavailable. Start a fresh sign-in from KISS settings.";
  }
})();
