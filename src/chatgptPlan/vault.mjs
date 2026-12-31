// 凭据隔离在扩展自身 IndexedDB origin，不进入 KISS 的设置、同步、导出或 content-script 存储。
// AES-GCM 密钥不可导出，但仍在同一浏览器 profile，不等于 OS 密钥库。
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const aad = encoder.encode("kiss-plan-browser-v1");
const secureStorage = () => Object.assign(new Error("SECURE_STORAGE"), {code:"SECURE_STORAGE"});
export const newKey = () => crypto.subtle.generateKey({name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
export async function seal(key, value) {
  const iv=crypto.getRandomValues(new Uint8Array(12));
  return {iv, data:await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:aad},key,encoder.encode(JSON.stringify(value)))};
}
export async function unseal(key, record) {
  return JSON.parse(decoder.decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:record.iv,additionalData:aad},key,record.data)));
}
const request = req => new Promise((resolve,reject)=>{
  req.onsuccess=()=>resolve(req.result);
  req.onerror=()=>reject(secureStorage());
});
function openDB(indexedDB) {
  const req=indexedDB.open("kiss-plan-browser-credentials-v1",1);
  req.onupgradeneeded=()=>req.result.createObjectStore("vault");
  return request(req);
}
function put(db, key, value) {
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("vault","readwrite");
    tx.oncomplete=resolve;
    tx.onabort=tx.onerror=()=>reject(secureStorage());
    tx.objectStore("vault").put(value,key);
  });
}
function get(db, key) {
  return request(db.transaction("vault","readonly").objectStore("vault").get(key));
}
export function createVault(indexedDB=globalThis.indexedDB) {
  let opening;
  async function initialize() {
    if(!opening) opening=(async()=>{
      const db=await openDB(indexedDB);
      let key=await get(db,"key");
      // 有已有密文但没有密钥时失败，不覆盖、也不回退明文。
      if(!key){
        if(await get(db,"state")) throw secureStorage();
        key=await newKey();
        await put(db,"key",key);
      }
      if(key.extractable!==false || key.algorithm?.name!=="AES-GCM") throw secureStorage();
      return {db,key};
    })().catch(()=>{opening=null;throw secureStorage();});
    return opening;
  }
  return {
    async read(){
      try {
        const {db,key}=await initialize(), record=await get(db,"state");
        if(!record) return null;
        return await unseal(key,record);
      }catch{throw secureStorage();}
    },
    async write(value){
      try {
        const {db,key}=await initialize();
        await put(db,"state",await seal(key,value));
      }catch{throw secureStorage();}
    }
  };
}
