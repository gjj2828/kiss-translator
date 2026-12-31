import {useState,useRef,useEffect} from "react";
import {Alert,Button,Checkbox,FormControlLabel,Link,MenuItem,Stack,TextField,Typography} from "@mui/material";
import {useConfirm} from "../../hooks/Confirm";
import {useI18n} from "../../hooks/I18n";
import {nativeProviderCall} from "../../providers/nativeMessage/transport";
import {NATIVE_PROVIDER_ENABLED,safeHelpURL} from "../../providers/nativeMessage/protocol.mjs";
import QuickTranslationTest from "./QuickTranslationTest";

// Generic UI. All provider-specific labels, consent text and help links are
// declared by the locally imported provider JSON; core knows no OAuth provider.
export default function NativeProviderFields({api,deleteApi,onCollapse}){
  const i18n=useI18n(),confirm=useConfirm();
  const zh = {
    warning:"请仅安装可信来源的本机插件程序，它以当前操作系统用户权限运行。",
    unsupported:"请安装支持本机 provider 的独立 KISS 核心预览版。",
    failure:"本机 provider 操作失败：", revoke_warning:"本机已退出，但尚未确认远端撤销，请到服务方设置断开连接。",
    connect:"启用并检查本机 provider", account:"账户", new_account:"添加账户 / 工作区",
    consent:"我同意将翻译文本发送给此服务并使用账户额度。", enable_plan:"启用订阅额度", login:"登录", cancel:"取消",
    activate:"使用此账户", logout:"退出并撤销", acknowledge:"知道了", paused:"用量已暂停，请先确认服务方额度。",
    resume:"解除本地暂停", models:"获取可用模型", model:"翻译模型", delete:"删除服务",
    delete_note:"请先退出撤销权限。删除服务不会卸载本机程序。", collapse:"收起"
  };
  const tr=(key,fallback)=>i18n("native_provider_"+key,i18n.language?.startsWith("zh")?(zh[key]||fallback):fallback);
  const ui=api.provider.nativeUi||{};
  const [state,setState]=useState(null),[selected,setSelected]=useState(""),[models,setModels]=useState([]);
  const [busy,setBusy]=useState(""),[consent,setConsent]=useState(false),[error,setError]=useState(""),[warning,setWarning]=useState(false);
  const pending=useRef(null);
  useEffect(()=>()=>pending.current?.abort(),[]);
  const active=state?.profiles.find(p=>p.id===state.activeId),candidate=state?.profiles.find(p=>p.id===selected);
  const allowed=active?.signedIn&&active?.planEnabled&&active?.consented;
  const run=async(method,payload={})=>{
    if(pending.current)return;
    const controller=new AbortController();pending.current=controller;setBusy(method);setError("");setWarning(false);
    try{
      const result=await nativeProviderCall(api.apiSlug,method,payload,{signal:controller.signal});
      if(method==="models")setModels(result);
      else{
        const next=result.state||result;
        setState(next);setSelected(next.activeId||(method==="logout"?payload.id:""));
        if(method==="logout")setWarning(!result.remoteConfirmed);
        if(["login","logout","activate"].includes(method)){setModels([]);setConsent(false);}
      }
    }catch(e){if(!controller.signal.aborted)setError(e.code||"NATIVE_PROVIDER_ERROR");}
    finally{pending.current=null;setBusy("");}
  };
  const connect=async()=>{
    try{
      // Must execute directly in the button user gesture. Ordinary builds have
      // no nativeMessaging permission; this opt-in build declares it optional.
      const ok=await globalThis.chrome?.permissions?.request({permissions:["nativeMessaging"]});
      if(!ok){setError("NATIVE_PERMISSION_REQUIRED");return;}
      await run("status");
    }catch{setError("NATIVE_PERMISSION_REQUIRED");}
  };
  const usage=safeHelpURL(ui.usageUrl);
  return (
    <Stack spacing={2} className="kt-service-card">
      <Typography variant="h6">{api.apiName}</Typography>
      <Alert severity="warning">
        {tr("warning","Only install a native provider executable you trust. The host runs with your current operating-system user privileges.")}
        <br /><strong>{api.provider.implementation.host}</strong>
        <br />{ui.setupText}
      </Alert>
      {!NATIVE_PROVIDER_ENABLED&&<Alert severity="error">{tr("unsupported","Install the opt-in Native Provider host build.")}</Alert>}
      {error&&<Alert severity="error">{tr("failure","Native provider operation failed:")} {error}</Alert>}
      {warning&&<Alert severity="warning">{tr("revoke_warning","Local sign-out completed, but remote revocation is unconfirmed. Disconnect in the provider's settings.")}</Alert>}
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        <Button disabled={!!busy||!NATIVE_PROVIDER_ENABLED} variant="outlined" onClick={connect}>
          {tr("connect","Enable / check local provider")}
        </Button>
        {usage&&<Button component={Link} href={usage} target="_blank" rel="noopener noreferrer">{ui.usageLabel}</Button>}
      </Stack>
      {state&&<>
        <TextField fullWidth select size="small" label={tr("account","Account")} disabled={!!busy} value={selected}
          onChange={e=>{setSelected(e.target.value);setConsent(false);}}>
          <MenuItem value="">{tr("new_account","Add account / workspace")}</MenuItem>
          {state.profiles.map(p=><MenuItem key={p.id} value={p.id}>{p.label}{p.id===active?.id?" (active)":""}{!p.signedIn?" (signed out)":""}</MenuItem>)}
        </TextField>
        {(!candidate?.signedIn||!candidate.planEnabled)&&<>
          <FormControlLabel control={<Checkbox checked={consent} disabled={!!busy} onChange={(_,v)=>setConsent(v)}/>}
            label={ui.consentText||tr("consent","I agree to send text to this provider and use my account's allowance.")}/>
          <Button variant="contained" disabled={!consent||!!busy} onClick={()=>run("login",{id:selected,consent:true,enablePlan:!!candidate?.signedIn})}>
            {candidate?.signedIn?tr("enable_plan","Enable subscription usage"):ui.loginLabel||tr("login","Sign in")}
          </Button>
          {busy==="login"&&<Button onClick={()=>pending.current?.abort()}>{tr("cancel","Cancel")}</Button>}
        </>}
        {candidate?.signedIn&&<Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
          {candidate.id!==active?.id&&candidate.planEnabled&&<Button disabled={!!busy} onClick={()=>run("activate",{id:selected})}>{tr("activate","Use account")}</Button>}
          <Button disabled={!!busy} onClick={()=>run("logout",{id:selected})}>{tr("logout","Sign out and revoke")}</Button>
        </Stack>}
        {allowed&&!state.noticeSeen&&<Alert severity="info">{ui.welcomeText}
          <Button disabled={!!busy} onClick={()=>run("acknowledge-plan")}>{tr("acknowledge","Got it")}</Button>
        </Alert>}
        {allowed&&state.noticeSeen&&<>
          {active.pausedUntil&&<Alert severity="warning">{tr("paused","Usage paused. Check the provider's usage before resuming.")}
            <Button disabled={!!busy} onClick={()=>run("resume")}>{tr("resume","Resume locally")}</Button>
          </Alert>}
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
            <Button disabled={!!busy} onClick={()=>run("models")}>{tr("models","Load available models")}</Button>
            {active.model&&<Typography alignSelf="center">{active.model}</Typography>}
          </Stack>
          {!!models.length&&<TextField fullWidth select size="small" label={tr("model","Translation model")} disabled={!!busy}
            value={models.some(m=>m.slug===active.model)?active.model:""} onChange={e=>run("choose-model",{id:active.id,model:e.target.value})}>
            {models.map(m=><MenuItem key={m.slug} value={m.slug}>{m.display_name}</MenuItem>)}
          </TextField>}
          {!!active.model&&<QuickTranslationTest api={api} disabled={!!busy||!!active.pausedUntil}/>}
        </>}
      </>}
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
        {deleteApi&&<Button color="error" disabled={!!busy} onClick={async()=>{if(await confirm({title:tr("delete","Delete service"),message:tr("delete_note","Sign out first to revoke access. Deleting this service does not uninstall the native host.")}))deleteApi(api.apiSlug);}}>{tr("delete","Delete service")}</Button>}
        {onCollapse&&<Button onClick={onCollapse}>{tr("collapse","Collapse")}</Button>}
      </Stack>
    </Stack>
  );
}
