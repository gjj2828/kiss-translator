export const issuer="https://auth.openai.com";
export const resource="https://api.openai.com/v1";
export const appName="KISS Plan Browser Preview";
const scope="openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const encoder=new TextEncoder();
const decoder=new TextDecoder();
export const fail=code=>Object.assign(new Error(code),{code});
export function check(ok,code){if(!ok)throw fail(code);}
const b64=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
const unb64=s=>Uint8Array.from(atob(s.replaceAll("-","+").replaceAll("_","/")),c=>c.charCodeAt(0));
const decode=s=>JSON.parse(decoder.decode(unb64(s)));
const random=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
const clientPattern=/^oaiapp_[A-Za-z0-9_-]{1,200}$/;
export const hasPlan=scope=>typeof scope==="string" && ["resource.invoke","chatgpt.tokens.use.direct"].every(x=>scope.split(/\s+/).includes(x));
export async function prepare(host,saved,enablePlan){
  const verifier=random(),state=random(),nonce=random();
  const port=49152+crypto.getRandomValues(new Uint16Array(1))[0]%16384;
  const redirectUri="http://127.0.0.1:"+port+"/auth/callback";
  const query=new URLSearchParams({
    client_id:saved?.client||"dynamic_agent_client",ext_agent_host_id:host,
    response_type:"code",redirect_uri:redirectUri,scope,resource,state,nonce,
    code_challenge:b64(await crypto.subtle.digest("SHA-256",encoder.encode(verifier))),code_challenge_method:"S256"
  });
  if(!saved?.client)query.set("agent_name_hint",appName);
  // 复登固定已授权 client；不用 ID token 作浏览器 URL hint，避免出现在地址/历史记录。
  if(enablePlan && saved?.client)query.set("prompt","consent");
  return {verifier,state,nonce,redirectUri,url:issuer+"/api/accounts/authorize?"+query};
}
export function parseCallback(query,a,saved){
  const p=new URLSearchParams(query);
  for(const key of ["state","error","code","client_id"])check(p.getAll(key).length<=1,"INVALID_CALLBACK");
  check(p.get("state")===a.state,"INVALID_CALLBACK");
  if(p.has("error"))throw fail(p.get("error")==="access_denied"?"CONSENT_DECLINED":"OAUTH_FAILED");
  const client=saved?.client||p.get("client_id");
  check(clientPattern.test(client||"") && (!p.has("client_id")||p.get("client_id")===client),"INVALID_CALLBACK");
  const code=p.get("code");
  check(typeof code==="string" && code.length>0 && code.length<=4096,"INVALID_CALLBACK");
  return {client,code};
}
function safeAuthURL(raw){
  const u=new URL(raw);
  check(u.origin===issuer&&!u.username&&!u.password&&!u.hash,"OIDC_DISCOVERY_FAILED");
  return u.href;
}
export async function readJson(response,max=2*1024*1024){
  const reader=response.body?.getReader();
  check(reader,"INVALID_RESPONSE");
  let length=0,text="";
  const dec=new TextDecoder();
  try{
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      length+=value.byteLength;
      check(length<=max,"INVALID_RESPONSE");
      text+=dec.decode(value,{stream:true});
    }
    return JSON.parse(text+dec.decode());
  }finally{await reader.cancel().catch(()=>{});}
}
const signalFor=(signal,ms)=>signal?AbortSignal.any([signal,AbortSignal.timeout(ms)]):AbortSignal.timeout(ms);
export function createOAuth(fetcher=globalThis.fetch){
  async function request(url,init={},timeout=25000){
    // 禁止跟随重定向、携带浏览器 session cookie 和任意调用者 URL；不记录请求/响应内容。
    try{return await fetcher(url,{...init,credentials:"omit",cache:"no-store",redirect:"error",referrerPolicy:"no-referrer",signal:signalFor(init.signal,timeout)});}
    catch{throw fail(init.signal?.aborted?"CONSENT_DECLINED":"NETWORK_ERROR");}
  }
  async function discovery(signal){
    const r=await request(issuer+"/.well-known/openid-configuration",{signal});
    check(r.ok,"OIDC_DISCOVERY_FAILED");
    const data=await readJson(r);
    check(data.issuer===issuer,"OIDC_DISCOVERY_FAILED");
    return {jwks:safeAuthURL(data.jwks_uri),revoke:safeAuthURL(data.revocation_endpoint)};
  }
  async function validate(idToken,client,nonce,subject,signal){
    try{
      check(typeof idToken==="string" && idToken.length<=32768,"ID_TOKEN_INVALID");
      const parts=idToken.split(".");
      check(parts.length===3,"ID_TOKEN_INVALID");
      const [head,body,sig]=parts,header=decode(head),claims=decode(body);
      check(header.alg==="RS256" && typeof header.kid==="string" && !header.crit,"ID_TOKEN_INVALID");
      const d=await discovery(signal);
      const r=await request(d.jwks,{signal});
      check(r.ok,"ID_TOKEN_INVALID");
      const keys=(await readJson(r)).keys;
      const match=keys.filter(k=>k.kid===header.kid && k.kty==="RSA" && (!k.alg||k.alg==="RS256")&&(!k.use||k.use==="sig"));
      check(match.length===1,"ID_TOKEN_INVALID");
      const key=await crypto.subtle.importKey("jwk",match[0],{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
      check(await crypto.subtle.verify("RSASSA-PKCS1-v1_5",key,unb64(sig),encoder.encode(head+"."+body)),"ID_TOKEN_INVALID");
      const audience=Array.isArray(claims.aud)?claims.aud:[claims.aud],now=Math.floor(Date.now()/1000);
      check(claims.iss===issuer && audience.includes(client) &&
        (audience.length===1||claims.azp===client) && (!claims.azp||claims.azp===client) &&
        Number.isFinite(claims.exp)&&claims.exp>now && Number.isFinite(claims.iat)&&claims.iat<=now+60 &&
        (!claims.nbf||claims.nbf<=now) && typeof claims.sub==="string"&&claims.sub.length>0&&claims.sub.length<=512 &&
        (nonce===undefined||claims.nonce===nonce),"ID_TOKEN_INVALID");
      check(!subject||claims.sub===subject,"ACCOUNT_MISMATCH");
      return {subject:claims.sub,email:typeof claims.email==="string"?claims.email.slice(0,320):""};
    }catch(e){throw fail(e.code==="ACCOUNT_MISMATCH"?"ACCOUNT_MISMATCH":"ID_TOKEN_INVALID");}
  }
  async function token(values,signal,oldScope){
    const r=await request(issuer+"/api/accounts/oauth/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({...values,resource}),signal});
    const t=await readJson(r,65536);
    if(!r.ok)throw fail(t.error==="invalid_grant"&&values.grant_type==="refresh_token"?"SESSION_EXPIRED":"PLAN_AUTH_REJECTED");
    const granted=t.scope??oldScope;
    check(typeof t.access_token==="string"&&t.access_token.length>0&&typeof t.refresh_token==="string"&&t.refresh_token.length>0 &&
          typeof t.token_type==="string"&&t.token_type.toLowerCase()==="bearer" && Number.isFinite(t.expires_in)&&t.expires_in>0 &&
          typeof granted==="string","INVALID_TOKEN_RESPONSE");
    return {access:t.access_token,refresh:t.refresh_token,idToken:t.id_token,scope:granted,expires:Date.now()+t.expires_in*1000};
  }
  async function revoke(client,refresh,signal){
    try{
      const d=await discovery(signal);
      const r=await request(d.revoke,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({client_id:client,token:refresh,token_type_hint:"refresh_token"}),signal});
      return r.status===200;
    }catch{return false;}
  }
  return {request,validate,token,revoke};
}
