import {send} from "./send.mjs";
const $=id=>document.getElementById(id);
let timer, busy=false, previous=null;
function render(s){
  $("status").textContent=s.message;
  $("details").textContent=s.account?"Demo account: "+s.account+"\nDemo client ID: "+s.client:"尚无合成登录";
  $("sign-in").disabled=s.pending;
  $("cancel").disabled=!s.pending;
  $("sign-out").disabled=!s.account;
  $("translate").disabled=!s.account||s.pending;
  if(previous!==s.account) $("result").textContent="";
  previous=s.account;
  clearTimeout(timer);
  if(s.pending) timer=setTimeout(refresh,1500);
}
const failure=e=>{$("status").textContent="实验错误："+e.message;};
async function refresh(){
  if(busy)return;
  try{render(await send("status"));}catch(e){failure(e);}
}
async function run(op,values){
  if(busy)return;
  busy=true;clearTimeout(timer);
  try{
    const s=await send(op,values);
    if(op==="translate")$("result").textContent="模拟译文："+s.text;
    else render(s);
  }catch(e){failure(e);}
  finally{busy=false;}
}
$("sign-in").onclick=()=>run("begin",{account:$("account").value});
$("cancel").onclick=()=>run("cancel");
$("sign-out").onclick=()=>run("signout");
$("translate").onclick=()=>run("translate",{phrase:$("phrase").value});
$("refresh").onclick=refresh;
document.addEventListener("visibilitychange",()=>{if(!document.hidden)refresh();});
refresh();
