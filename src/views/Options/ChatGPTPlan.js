import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Link,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useI18n } from "../../hooks/I18n";
import { useSetting } from "../../hooks/Setting";
import { createBuiltinInstance } from "../../builtin-plugins";
import QuickTranslationTest from "./QuickTranslationTest";
import {
  CHATGPT_PLAN_NAME,
  CHATGPT_PLAN_TYPE,
  CHATGPT_USAGE_URL,
} from "../../chatgptPlan/constants";
import { chatGPTPlanCall } from "../../chatgptPlan/transport";

const setupURL =
  "https://github.com/gjj2828/kiss-translator/blob/feature/chatgpt-plan-browser-live/docs/chatgpt-plan-browser.md";
const connectionURL =
  "https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites";
const errors = {
  PLAN_BROWSER_ERROR: [
    "实验版后台无法连接；检查扩展权限、网络。",
    "Experimental browser worker unavailable. Check network and extension permissions.",
  ],
  BROWSER_OPEN_FAILED: [
    "无法打开默认浏览器。",
    "Could not open the default browser.",
  ],
  CONSENT_DECLINED: [
    "ChatGPT 授权已取消。",
    "ChatGPT authorization was cancelled.",
  ],
  SIGN_IN_TIMEOUT: [
    "登录超时，请重试。",
    "Sign-in timed out. Please try again.",
  ],
  SIGN_IN_REQUIRED: ["请先登录 ChatGPT。", "Sign in to ChatGPT first."],
  SESSION_EXPIRED: [
    "会话已失效，请重新登录该账户。",
    "Session expired. Sign in to that account again.",
  ],
  ACCOUNT_MISMATCH: [
    "授权返回了不同的账户。没有替换已保存的连接。",
    "The authorization returned a different account. Your existing connection was not replaced.",
  ],
  PLAN_PERMISSION_REQUIRED: [
    "当前账户尚未授予 ChatGPT 套餐使用权限。",
    "The account has not enabled ChatGPT plan usage.",
  ],
  PLAN_LIMIT: [
    "已达到套餐或应用用量上限。",
    "Your plan or app usage limit was reached.",
  ],
  PLAN_PAUSED: ["套餐用量已暂停。", "ChatGPT plan usage is paused."],
  PLAN_NOT_ELIGIBLE: [
    "当前账户或工作区不符合套餐接入条件。",
    "This account or workspace is not eligible for ChatGPT plan usage.",
  ],
  PLAN_FORBIDDEN: [
    "当前请求被 ChatGPT 的地区或权限策略拒绝。",
    "ChatGPT rejected this request due to a region or permission policy.",
  ],
  PLAN_AUTH_REJECTED: [
    "ChatGPT 未接受当前登录权限，请检查套餐和账户。",
    "ChatGPT rejected the current sign-in. Check the plan and account.",
  ],
  PLAN_PAGE_NOT_AUTHORIZED: [
    "请从 KISS 工具栏弹窗发起此网页的翻译。",
    "Start this page’s translation from the KISS toolbar menu.",
  ],
  MODEL_NOT_AVAILABLE: [
    "该模型已不可用，请刷新列表。",
    "This model is unavailable. Refresh the model list.",
  ],
  SECURE_STORAGE: [
    "无法打开浏览器实验版加密凭据。没有回退明文。",
    "Could not open the encrypted browser vault. No plaintext fallback.",
  ],
};

export default function ChatGPTPlan() {
  const i18n = useI18n();
  const index = i18n.language?.startsWith("zh") ? 0 : 1;
  const tr = (zh, en) => [zh, en][index];
  const { setting, updateSetting } = useSetting();
  const existing = setting.transApis?.find(
    (api) => api.apiType === CHATGPT_PLAN_TYPE
  );
  const [state, setState] = useState(null);
  const [selected, setSelected] = useState("");
  const [models, setModels] = useState([]);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState(null);
  const [warning, setWarning] = useState(false);
  const pending = useRef(null);
  const active = state?.profiles.find((p) => p.id === state.activeId);
  const candidate = state?.profiles.find((p) => p.id === selected);
  const usingPlan = Boolean(
    active?.signedIn && active.planEnabled && active.consented
  );
  const showWelcome = usingPlan && !state.noticeSeen;
  const enabled = usingPlan && active.model && state.noticeSeen;

  useEffect(() => {
    const controller = new AbortController();
    chatGPTPlanCall("status", {}, { signal: controller.signal })
      .then((data) => {
        setState(data);
        setSelected(data.activeId || "");
      })
      .catch((e) => {
        if (e.name !== "AbortError") setError(e);
      });
    return () => {
      controller.abort();
      pending.current?.abort();
    };
  }, []);

  const run = async (name, method, payload = {}) => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(name);
    setError(null);
    setWarning(false);
    try {
      const result = await chatGPTPlanCall(method, payload, {
        signal: controller.signal,
      });
      if (method === "models") {
        setModels(result);
      } else {
        const next = result.state || result;
        setState(next);
        setSelected(next.activeId || (method === "logout" ? payload.id : ""));
        if (method === "logout") {
          setWarning(!result.remoteConfirmed);
          setModels([]);
        } else if (["activate", "login"].includes(method)) {
          setConsent(false);
          setModels([]);
        }
      }
    } catch (e) {
      if (e.name !== "AbortError") {
        setError(e);
        // 刷新令牌失效后，显示已登出的账户；临时网络错误则保留当前连接。
        if (["SESSION_EXPIRED", "PLAN_PERMISSION_REQUIRED"].includes(e.code)) {
          try {
            setState(
              await chatGPTPlanCall("status", {}, { signal: controller.signal })
            );
          } catch {
            // 保留原始诊断。
          }
        }
      }
    } finally {
      pending.current = null;
      setBusy("");
    }
  };

  const add = () =>
    updateSetting((prev) => {
      const apis = prev.transApis || [];
      const found = apis.find((api) => api.apiType === CHATGPT_PLAN_TYPE);
      return {
        ...prev,
        transApis: found
          ? apis.map((api) =>
              api.apiSlug === found.apiSlug
                ? { ...api, isDisabled: false }
                : api
            )
          : [
              ...apis,
              createBuiltinInstance(
                CHATGPT_PLAN_TYPE,
                "ChatGPTPlan-KISS",
                CHATGPT_PLAN_NAME
              ),
            ],
      };
    });
  const usageLink = (
    <Link href={CHATGPT_USAGE_URL} target="_blank" rel="noopener noreferrer">
      {tr("管理 ChatGPT 用量", "Manage ChatGPT usage")}
    </Link>
  );

  return (
    <Stack
      component="section"
      spacing={1.5}
      sx={{ p: 2, border: 1, borderColor: "divider", borderRadius: 2 }}
    >
      <Typography variant="h6">
        {tr("ChatGPT 套餐翻译", "Translate with your ChatGPT plan")}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {tr(
          "纯浏览器实验版，无需本地助手，通过自己的 ChatGPT 账户授权请求翻译。",
          "Browser-only experiment. No native helper; authorize your own ChatGPT account for translation."
        )}
      </Typography>
      <Alert severity="warning">
        {tr(
          "未获官方支持的实验版：浏览器 DNR 替代本机回调监听，OAuth 凭据保存在本浏览器的加密 IndexedDB 中，不等于系统密钥库，仍不符合官方 browser storage 要求。不保证实际登录、后续可用性或账号风险，请知情选择。",
          "Unsupported experiment: DNR replaces the local callback listener, and OAuth tokens are encrypted in this browser's IndexedDB, not an OS vault. This does not satisfy the official browser-storage guidance. Sign-in, continued availability and account safety are not guaranteed."
        )}
      </Alert>
      <Stack
        direction="row"
        spacing={2}
        useFlexGap
        flexWrap="wrap"
        alignItems="center"
      >
        <Link href={setupURL} target="_blank" rel="noopener noreferrer">
          {tr("安装与隐私说明", "Setup and privacy")}
        </Link>
        {usageLink}
        <Link href={connectionURL} target="_blank" rel="noopener noreferrer">
          {tr("查看断开连接方法", "How to disconnect")}
        </Link>
      </Stack>
      {error && (
        <Alert severity="warning">
          {errors[error.code || error.message]?.[index] ||
            tr(
              "操作失败，请检查扩展、网络或 ChatGPT 连接。",
              "The operation failed. Check the extension, network, or ChatGPT connection."
            )}{" "}
          <Box component="code" sx={{ overflowWrap: "anywhere" }}>
            {[
              error.code || error.message,
              error.status,
              error.upstreamCode,
              error.requestId,
            ]
              .filter(Boolean)
              .join(" · ")}
          </Box>
        </Alert>
      )}
      {warning && (
        <Alert severity="warning">
          {tr(
            "本地已退出，但未确认远程撤销。可到上方“查看断开连接方法”手动断开。",
            "Signed out locally, but revocation could not be confirmed. Disconnect the app in ChatGPT settings."
          )}
        </Alert>
      )}
      {!state ? (
        <Button
          sx={{ alignSelf: "start" }}
          variant="outlined"
          disabled={!!busy}
          onClick={() => run("check", "status")}
        >
          {tr("重试连接", "Retry connection")}
        </Button>
      ) : (
        <>
          {state.profiles.length > 0 && (
            <TextField
              select
              fullWidth
              size="small"
              disabled={!!busy}
              label={tr("ChatGPT 账户", "ChatGPT account")}
              value={selected}
              onChange={(e) => {
                setSelected(e.target.value);
                setConsent(false);
              }}
            >
              {state.profiles.map((p) => (
                <MenuItem key={p.id} value={p.id}>
                  {p.label}
                  {p.id === active?.id ? tr("（当前）", " (active)") : ""}
                  {!p.signedIn ? tr("（已退出）", " (signed out)") : ""}
                </MenuItem>
              ))}
              <MenuItem value="">
                {tr("添加新账户或工作区", "Add account or workspace")}
              </MenuItem>
            </TextField>
          )}
          {!candidate?.signedIn || !candidate.planEnabled ? (
            <>
              <FormControlLabel
                control={
                  <Checkbox
                    checked={consent}
                    disabled={!!busy}
                    onChange={(_, checked) => setConsent(checked)}
                  />
                }
                label={tr(
                  "我了解上述实验风险并同意：选用此服务并发起翻译后，待译文本将发送到 OpenAI，并消耗当前 ChatGPT 套餐用量。已授权网页可随滚动翻译后续段落；已开启的剪贴板自动翻译只在使用扩展面板时生效。",
                  "I understand the experimental risks and agree to send text to OpenAI and use my ChatGPT plan when I start a translation with this service, including paragraphs loaded while scrolling and any clipboard auto-translation I enabled in the extension panel."
                )}
              />
              <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                <Button
                  variant="contained"
                  disabled={!consent || !!busy}
                  onClick={() =>
                    run("login", "login", {
                      id: selected,
                      consent: true,
                      enablePlan: Boolean(
                        candidate?.signedIn && !candidate.planEnabled
                      ),
                    })
                  }
                >
                  {busy === "login"
                    ? tr("等待 ChatGPT 授权…", "Waiting for ChatGPT…")
                    : candidate?.signedIn
                      ? tr("启用 ChatGPT 套餐", "Enable ChatGPT plan usage")
                      : "Continue with ChatGPT"}
                </Button>
                {busy === "login" && (
                  <Button onClick={() => pending.current?.abort()}>
                    {tr("取消", "Cancel")}
                  </Button>
                )}
              </Stack>
            </>
          ) : null}
          {candidate?.signedIn && (
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
              {candidate.id !== active?.id && candidate.planEnabled && (
                <Button
                  disabled={!!busy}
                  variant="outlined"
                  onClick={() => run("activate", "activate", { id: selected })}
                >
                  {tr("使用此账户", "Use this account")}
                </Button>
              )}
              <Button
                disabled={!!busy}
                onClick={() => run("logout", "logout", { id: selected })}
              >
                {tr("退出并撤销此账户", "Sign out and revoke this account")}
              </Button>
            </Stack>
          )}
          {usingPlan && !showWelcome && (
            <>
              <Typography variant="body2">
                {tr("使用 ChatGPT 套餐：", "Using ChatGPT plan: ")}
                {active.label}
              </Typography>
              {active.pausedUntil && (
                <Alert severity="warning">
                  {tr(
                    "服务端报告用量上限，已暂停新请求。先到 ChatGPT 检查额度再继续。",
                    "New requests are paused after a usage limit. Check your ChatGPT usage before resuming."
                  )}{" "}
                  {usageLink}
                  <Button
                    size="small"
                    disabled={!!busy}
                    onClick={() => run("resume", "resume")}
                  >
                    {tr("解除本地暂停", "Resume locally")}
                  </Button>
                </Alert>
              )}
              <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
                <Button
                  variant="outlined"
                  disabled={!!busy}
                  onClick={() => run("models", "models")}
                >
                  {models.length
                    ? tr("刷新模型", "Refresh models")
                    : tr("获取账户可用模型", "Load available models")}
                </Button>
                {models.length > 0 && (
                  <TextField
                    select
                    fullWidth
                    size="small"
                    disabled={!!busy}
                    label={tr("翻译模型", "Translation model")}
                    value={
                      models.some((m) => m.slug === active.model)
                        ? active.model
                        : ""
                    }
                    onChange={(e) =>
                      run("model", "choose-model", {
                        id: active.id,
                        model: e.target.value,
                      })
                    }
                  >
                    {models.map((model) => (
                      <MenuItem key={model.slug} value={model.slug}>
                        {model.display_name}
                      </MenuItem>
                    ))}
                  </TextField>
                )}
                {!models.length && active.model && (
                  <Typography variant="body2" alignSelf="center">
                    {active.model}
                  </Typography>
                )}
              </Stack>
              {enabled && (
                <Stack
                  direction="row"
                  alignItems="center"
                  spacing={1}
                  useFlexGap
                  flexWrap="wrap"
                >
                  {!existing || existing.isDisabled ? (
                    <Button variant="contained" disabled={!!busy} onClick={add}>
                      {tr("加入翻译服务列表", "Add to translation services")}
                    </Button>
                  ) : (
                    <>
                      <Typography variant="body2">
                        {tr(
                          "已加入服务列表。可在翻译菜单选择 ChatGPT Plan。",
                          "Available in your translation menu as ChatGPT Plan."
                        )}
                      </Typography>
                      <QuickTranslationTest
                        api={existing}
                        disabled={!!busy || Boolean(active.pausedUntil)}
                      />
                    </>
                  )}
                </Stack>
              )}
            </>
          )}
        </>
      )}
      <Dialog
        open={showWelcome}
        onClose={() => run("notice", "acknowledge-plan")}
      >
        <DialogTitle>
          {tr("你正在使用 ChatGPT 套餐", "You’re using your ChatGPT plan")}
        </DialogTitle>
        <DialogContent>
          {tr(
            "这项服务的请求会消耗 ChatGPT 套餐用量，不会获得独立额度。",
            "Eligible requests in this app count toward your ChatGPT plan, not a separate allowance."
          )}{" "}
          {usageLink}
        </DialogContent>
        <DialogActions>
          <Button
            disabled={!!busy}
            onClick={() => run("notice", "acknowledge-plan")}
          >
            {tr("知道了", "Got it")}
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
