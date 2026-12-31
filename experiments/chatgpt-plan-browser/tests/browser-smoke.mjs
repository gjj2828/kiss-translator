// Optional browser smoke test; npm dependencies are not needed by the extension itself.
// Run with a locally installed Playwright + Chromium.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_PACKAGE||"playwright");
const dir=fileURLToPath(new URL("../extension",import.meta.url));
const profile=await mkdtemp(join(tmpdir(),"kiss-synth-test-"));
let context;
try {
  context=await chromium.launchPersistentContext(profile,{
    channel:"chromium",headless:true,
    args:["--disable-extensions-except="+dir,"--load-extension="+dir,"--disable-background-networking"]
  });
  const worker=context.serviceWorkers()[0]||await context.waitForEvent("serviceworker",{timeout:15000});
  const id=new URL(worker.url()).host;
  const url="chrome-extension://"+id+"/";
  const main=await context.newPage();
  await main.goto(url+"index.html");
  async function start(account){
    await main.locator("#account").selectOption(account);
    const authPage=context.waitForEvent("page");
    await main.locator("#sign-in").click();
    const auth=await authPage;
    await auth.waitForURL(url+"authorize.html");
    await auth.locator("#approve").waitFor();
    await auth.waitForFunction(()=>!document.getElementById("approve").disabled);
    return auth;
  }
  async function refresh(){
    await main.locator("#refresh").click();
  }
  async function verifyDone(auth){
    await auth.waitForURL(url+"callback.html");
    await auth.locator("#status").filter({hasText:"全部验证通过"}).waitFor({timeout:15000});
    assert.equal(await auth.evaluate(()=>location.search),"");
    assert.deepEqual(await worker.evaluate(()=>chrome.declarativeNetRequest.getSessionRules()),[]);
    await refresh();
    await main.waitForFunction(()=>!document.getElementById("translate").disabled);
  }
  const a=await start("demo-personal");
  const rules=await worker.evaluate(()=>chrome.declarativeNetRequest.getSessionRules());
  assert.equal(rules.length,1);
  assert.equal(rules[0].condition.tabIds.length,1);
  // 同一个合成路径但错误标签页：不能匹配；即使本地端口没有 listener 也应安全失败。
  const rule=rules[0],suffix="(\\?.*)$",path=rule.condition.regexFilter.slice(1,-suffix.length).replaceAll("\\.",".");
  assert.ok(path.includes("/_kiss_synthetic/"));
  const other=await context.newPage();
  await other.goto(path+"?code=demo_probe").catch(()=>{});
  assert.notEqual(other.url(),url+"callback.html");
  assert.ok(!other.url().startsWith(url+"callback.html?"));
  await other.close();
  await a.locator("#approve").click();
  await verifyDone(a);
  const first=await main.locator("#details").textContent();
  await main.locator("#translate").click();
  await main.locator("#result").filter({hasText:"你好，世界！"}).waitFor();
  await a.close();
  await main.locator("#sign-out").click();
  await main.waitForFunction(()=>document.getElementById("translate").disabled);
  const b=await start("demo-personal");
  await b.locator("#approve").click();
  await verifyDone(b);
  assert.equal(await main.locator("#details").textContent(),first);
  await b.close();
  const c=await start("demo-workspace");
  await c.locator("#deny").click();
  await c.waitForURL(url+"callback.html");
  await c.locator("#status").filter({hasText:"合成回调失败"}).waitFor();
  await refresh();
  assert.equal(await main.locator("#details").textContent(),first);
  assert.deepEqual(await worker.evaluate(()=>chrome.declarativeNetRequest.getSessionRules()),[]);
  await c.close();
  const d=await start("demo-workspace");
  await d.locator("#approve").click();
  await verifyDone(d);
  assert.notEqual(await main.locator("#details").textContent(),first);
  await d.close();
  console.log("PASS: actual browser DNR redirect, wrong-tab isolation, cleanup, translation, logout, reuse, and denied/successful account switch");
} finally {
  await context?.close();
  await rm(profile,{recursive:true,force:true});
}
