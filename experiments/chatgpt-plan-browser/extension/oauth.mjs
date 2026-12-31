// 纯合成协议实验。无真实 OAuth URL、无网络请求、无凭据落盘。
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const issuer = "urn:kiss:synthetic-issuer";
const scope = "urn:kiss:synthetic-translate";
export const accounts = ["demo-personal", "demo-workspace"];
export const phrases = Object.freeze({
  "Hello, world!": "你好，世界！",
  "The browser is ready.": "浏览器已准备就绪。",
  "This is a synthetic test.": "这是一个合成测试。"
});
export function check(ok, error) { if (!ok) throw new Error(error); }
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
const unb64 = s => Uint8Array.from(atob(s.replaceAll("-","+").replaceAll("_","/")), c => c.charCodeAt(0));
const json64 = x => b64(encoder.encode(JSON.stringify(x)));
const parse64 = x => JSON.parse(decoder.decode(unb64(x)));
export const random = () => b64(crypto.getRandomValues(new Uint8Array(32)));
export const challenge = async v => b64(await crypto.subtle.digest("SHA-256", encoder.encode(v)));
const now = () => Math.floor(Date.now()/1000);
const expired = x => Date.now() >= x.deadline;
export async function attemptFor(account, registeredClient = null) {
  check(accounts.includes(account), "Unknown synthetic account");
  const verifier = random();
  const port = 49152 + crypto.getRandomValues(new Uint16Array(1))[0] % 16384;
  return {
    account, registeredClient, verifier, challenge: await challenge(verifier), state: random(), nonce: random(),
    deadline: Date.now()+90000,
    redirectUri: "http://127.0.0.1:"+port+"/_kiss_synthetic/"+random()+"/auth/callback"
  };
}
export function ruleFor(a, tabId, target) {
  // 仅限本次随机合成路径/授权标签页；绝不匹配真实 OpenAI 回调。
  const escaped = a.redirectUri.replace(/[.*+?^$()|[\]\\{}]/g,"\\$&");
  return {
    id: 1, priority: 1,
    condition: {regexFilter: "^"+escaped+"(\\?.*)$",resourceTypes:["main_frame"],isUrlFilterCaseSensitive:true,tabIds:[tabId]},
    action: {type:"redirect",redirect:{regexSubstitution:target+"\\1"}}
  };
}
export class SyntheticProvider {
  #keys = crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]);
  #clients = new Map();
  #codes = new Map();
  #grants = new Map();
  async key() {return (await this.#keys).publicKey;}
  authorize(a, approve) {
    check(!expired(a),"Authorization expired");
    const url = new URL(a.redirectUri);
    url.searchParams.set("state",a.state);
    if (!approve) {url.searchParams.set("error","access_denied"); return url.href;}
    let client = this.#clients.get(a.account);
    check(!a.registeredClient || a.registeredClient === client,"Synthetic registration mismatch");
    if (!client) {client = "demo_client_"+random(); this.#clients.set(a.account,client);}
    for (const [c,g] of this.#codes) if (expired(g)) this.#codes.delete(c);
    const code = "demo_code_"+random();
    const {challenge, nonce, redirectUri, deadline, account} = a;
    this.#codes.set(code,{client,challenge,nonce,redirectUri,deadline,account});
    url.searchParams.set("client_id",client); url.searchParams.set("code",code);
    return url.href;
  }
  async exchange(client,code,verifier,uri) {
    const grant = this.#codes.get(code);
    // 一次性消费，即使验证失败也不允许再次兑换。
    this.#codes.delete(code);
    check(grant && !expired(grant),"Used or expired synthetic code");
    check(grant.client === client && grant.redirectUri === uri,"Client or callback mismatch");
    check(await challenge(verifier) === grant.challenge,"Invalid synthetic PKCE");
    const exp = now()+300;
    const claims = {iss:issuer,aud:client,sub:grant.account,nonce:grant.nonce,exp,iat:now()};
    const body = json64({alg:"ES256",typ:"JWT"})+"."+json64(claims);
    const signature = await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},(await this.#keys).privateKey,encoder.encode(body));
    const accessToken = "demo_access_"+random();
    this.#grants.set(accessToken,exp);
    return {accessToken,idToken:body+"."+b64(signature),scope,exp};
  }
  revoke(token) {this.#grants.delete(token);}
  translate(token,phrase) {
    check(this.#grants.get(token)>now(),"No live synthetic grant");
    check(Object.hasOwn(phrases,phrase),"Only fixed demonstration phrases are supported");
    return phrases[phrase];
  }
}
export async function validate(token,key,client,a) {
  const parts = token.split(".");
  check(parts.length===3,"Malformed synthetic ID token");
  const [h,p,s]=parts;
  const header=parse64(h);
  check(header.alg==="ES256" && header.typ==="JWT","Invalid token header");
  check(await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},key,unb64(s),encoder.encode(h+"."+p)),"Invalid demo token signature");
  const c=parse64(p);
  check(c.iss===issuer && c.aud===client,"Invalid issuer or audience");
  check(c.sub===a.account && c.nonce===a.nonce,"Invalid subject or nonce");
  check(Number.isInteger(c.exp) && c.exp>now() && Number.isInteger(c.iat) && c.iat<=now(),"Invalid token time");
}
export async function finish(a,query,provider) {
  check(!expired(a),"Synthetic authorization expired");
  const p = new URLSearchParams(query);
  for (const k of ["state","error","client_id","code"]) check(p.getAll(k).length<=1,"Ambiguous callback");
  check(p.get("state")===a.state,"Invalid state");
  check(!p.has("error"),"Synthetic permission denied");
  const client=p.get("client_id"), code=p.get("code");
  check(client?.startsWith("demo_client_") && code?.startsWith("demo_code_"),"Missing synthetic code/client");
  check(!a.registeredClient || client===a.registeredClient,"Wrong registered client");
  const t=await provider.exchange(client,code,a.verifier,a.redirectUri);
  try {
    check(t.scope===scope,"Missing synthetic translation grant");
    await validate(t.idToken,await provider.key(),client,a);
    return {...t,client,account:a.account};
  } catch(e) {provider.revoke(t.accessToken); throw e;}
}
