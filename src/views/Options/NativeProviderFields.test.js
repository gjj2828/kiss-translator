import { act, Simulate } from "react-dom/test-utils";
import { createRoot } from "react-dom/client";
import NativeProviderFields from "./NativeProviderFields";
import { nativeProviderCall } from "../../providers/nativeMessage/transport";
jest.mock("../../providers/nativeMessage/transport",()=>({nativeProviderCall:jest.fn()}));
jest.mock("../../hooks/I18n",()=>({useI18n:()=> (key,fallback)=>fallback||key}));
jest.mock("../../hooks/Confirm",()=>({useConfirm:()=>jest.fn(async()=>true)}));
jest.mock("./QuickTranslationTest",()=>()=> <div>FIXTURE_TRANSLATION_TEST</div>);
test("native service controls perform explicit permission, consent, login, model selection and revoke",async()=>{
 const prior=globalThis.chrome;
 globalThis.chrome={permissions:{request:jest.fn(async()=>true)}};
 const rootElement=document.createElement("div");document.body.append(rootElement);
 const root=createRoot(rootElement);
 const api={apiSlug:"fixture",apiName:"Fixture",provider:{implementation:{host:"com.kissnative.provider.fixture"},nativeUi:{loginLabel:"Fixture sign-in",consentText:"Fixture consent",welcomeText:"Shared usage",usageLabel:"Usage",usageUrl:"https://example.invalid/usage",setupText:"Install fixture"}}};
 const initial={activeId:"",noticeSeen:false,profiles:[]};
 const signed={activeId:"fixture",noticeSeen:false,profiles:[{id:"fixture",label:"Fixture user",signedIn:true,planEnabled:true,consented:true,model:""}]};
 const acknowledged={...signed,noticeSeen:true};
 const model={...acknowledged,profiles:[{...signed.profiles[0],model:"fixture-model"}]};
 nativeProviderCall.mockImplementation(async (_,method)=>({status:initial,login:signed,"acknowledge-plan":acknowledged,models:[{slug:"fixture-model",display_name:"Fixture Model"}],"choose-model":model,logout:{state:initial,remoteConfirmed:false}}[method]));
 const button=t=>[...document.querySelectorAll("button")].find(b=>b.textContent.includes(t));
 const click=async t=>act(async()=>button(t).click());
 try{
   await act(async()=>root.render(<NativeProviderFields api={api}/>));
   expect(nativeProviderCall).not.toHaveBeenCalled();
   await click("Enable / check local provider");
   expect(globalThis.chrome.permissions.request).toHaveBeenCalledWith({permissions:["nativeMessaging"]});
   expect(button("Fixture sign-in").disabled).toBe(true);
   await act(async()=>rootElement.querySelector('[type="checkbox"]').click());
   await click("Fixture sign-in");
   expect(nativeProviderCall).toHaveBeenCalledWith("fixture","login",{id:"",consent:true,enablePlan:false},expect.anything());
   await click("Got it");await click("Load available models");
   const picker=[...document.querySelectorAll('[role="combobox"]')].find(e=>e.parentElement.parentElement.textContent.includes("Translation model"));
   await act(async()=>Simulate.mouseDown(picker,{button:0}));
   await act(async()=>[...document.querySelectorAll('[role="option"]')].find(e=>e.textContent==="Fixture Model").click());
   expect(rootElement.textContent).toContain("FIXTURE_TRANSLATION_TEST");
   await click("Sign out and revoke");
   expect(rootElement.textContent).toContain("remote revocation is unconfirmed");
 }finally{await act(async()=>root.unmount());rootElement.remove();globalThis.chrome=prior;}
});
