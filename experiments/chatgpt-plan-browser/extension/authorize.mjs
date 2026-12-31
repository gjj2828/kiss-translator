import {send} from "./send.mjs";
const approve=document.getElementById("approve"),deny=document.getElementById("deny"),status=document.getElementById("status");
async function decide(allow){
  approve.disabled=deny.disabled=true;
  try{
    // 真正导航至合成 loopback；由浏览器 DNR 处理，而非假造跳转结果。
    window.location.replace((await send("authorize",{allow})).location);
  }catch(e){status.textContent=e.message;}
}
approve.onclick=()=>decide(true);
deny.onclick=()=>decide(false);
try{
  document.getElementById("account").textContent=(await send("info")).account;
  approve.disabled=deny.disabled=false;
}catch(e){status.textContent=e.message;}
