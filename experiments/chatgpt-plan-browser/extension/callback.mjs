import {send} from "./send.mjs";
const query=location.search;
history.replaceState(null,"",location.pathname);
const status=document.getElementById("status");
try{
  await send("callback",{query});
  status.textContent="DNR 回调、合成 PKCE、state、签名、nonce 全部验证通过。";
}catch(e){status.textContent="合成回调失败："+e.message;}
