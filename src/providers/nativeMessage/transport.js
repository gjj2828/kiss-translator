import { browser } from "../../libs/browser";
import { createInvocation } from "../invocation";
import { NATIVE_PROVIDER_ENABLED, NATIVE_PROVIDER_PORT, err } from "./protocol.mjs";

export function nativeProviderCall(apiSlug,method,payload={}, {signal,runtime=browser?.runtime}={}){
  return new Promise((resolve,reject)=>{
    if(!NATIVE_PROVIDER_ENABLED||!runtime?.connect)return reject(err("NATIVE_PROVIDER_UNSUPPORTED"));
    if(signal?.aborted)return reject(err("REQUEST_CANCELLED"));
    const port=runtime.connect({name:NATIVE_PROVIDER_PORT});
    let done=false;
    const finish=(error,result)=>{
      if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener("abort",abort);
      port.onMessage.removeListener(receive);port.onDisconnect.removeListener(disconnect);
      try{port.disconnect();}catch{/* already disconnected */}
      if(error)reject(error);else resolve(result);
    };
    const receive=response=>response?.error?finish(err(response.error.code||"NATIVE_PROVIDER_ERROR")):
      response&&Object.hasOwn(response,"result")?finish(null,response.result):finish(err("NATIVE_RESPONSE_INVALID"));
    const disconnect=()=>finish(err("NATIVE_HOST_UNAVAILABLE"));
    const abort=()=>finish(err("REQUEST_CANCELLED"));
    const timer=setTimeout(()=>finish(err("REQUEST_TIMEOUT")),method==="login"?255000:118000);
    port.onMessage.addListener(receive);port.onDisconnect.addListener(disconnect);signal?.addEventListener("abort",abort,{once:true});
    if(signal?.aborted)return abort();
    try{port.postMessage({apiSlug,method,payload});}catch{finish(err("NATIVE_HOST_UNAVAILABLE"));}
  });
}
export function invokeNativeProvider(instance,capability,input,options={}){
  return createInvocation(async ctx=>{
    if(capability!=="translate")throw err("CAPABILITY_DISABLED");
    // Discard document URL, titles, prompt templates, glossary, arbitrary headers,
    // assets and all other caller data before sending to the fixed translation RPC.
    return nativeProviderCall(instance.apiSlug,"translate",{
      items:input.items.map(({id,text})=>({id,text})),sourceLanguage:input.sourceLanguage||"auto",targetLanguage:input.targetLanguage
    },{signal:ctx.signal});
  },options);
}
