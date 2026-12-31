import {
  CHATGPT_PLAN_ENABLED,
  CHATGPT_PLAN_PORT,
  CHATGPT_PLAN_HOST,
  CHATGPT_PLAN_MAX_CHARS,
  CHATGPT_PLAN_MAX_ITEMS,
  CHATGPT_PLAN_GRANT_TAB,
} from "./constants";

const emptyMethods = new Set([
  "status",
  "models",
  "acknowledge-plan",
  "resume",
]);
const LANG = /^[A-Za-z][A-Za-z0-9-]{1,34}$/;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const IDENTIFIER = /^[a-zA-Z0-9_-]{1,64}$/;
const allowedWebSchemes = new Set(["https:", "http:", "file:"]);
const safeTag = /^[a-zA-Z0-9_.:-]{1,128}$/;

const obj = (x) => x && typeof x === "object" && !Array.isArray(x);
const exactKeys = (x, keys) =>
  obj(x) &&
  Object.keys(x).length === keys.length &&
  keys.every((key) => Object.hasOwn(x, key));

export function sanitizeRequest(message, sender, runtime) {
  if (!exactKeys(message, ["method", "payload"]) || sender?.id !== runtime.id)
    return null;
  let page, extension;
  try {
    page = new URL(sender.url);
    extension = new URL(runtime.getURL("/"));
  } catch {
    return null;
  }
  const extensionPage =
    page.protocol === extension.protocol &&
    page.hostname === extension.hostname;
  const { method, payload } = message;
  if (method === "translate") {
    if (
      (!extensionPage &&
        (!Number.isInteger(sender.tab?.id) ||
          !allowedWebSchemes.has(page.protocol))) ||
      !exactKeys(payload, ["items", "sourceLanguage", "targetLanguage"]) ||
      typeof payload.sourceLanguage !== "string" ||
      typeof payload.targetLanguage !== "string" ||
      !LANG.test(payload.sourceLanguage) ||
      !LANG.test(payload.targetLanguage) ||
      payload.targetLanguage.toLowerCase() === "auto" ||
      !Array.isArray(payload.items) ||
      !payload.items.length ||
      payload.items.length > CHATGPT_PLAN_MAX_ITEMS
    )
      return null;
    let size = 0;
    const ids = new Set();
    for (const item of payload.items) {
      if (
        !exactKeys(item, ["id", "text"]) ||
        typeof item.id !== "string" ||
        !/^[0-9]{1,6}$/.test(item.id) ||
        ids.has(item.id) ||
        typeof item.text !== "string"
      )
        return null;
      ids.add(item.id);
      size += item.text.length;
    }
    return size <= CHATGPT_PLAN_MAX_CHARS ? { method, payload } : null;
  }
  // 网页里的内容脚本从来不能看到账户信息或触发登录、换模型和退出。
  if (!extensionPage || page.pathname !== "/options.html") return null;
  if (emptyMethods.has(method))
    return exactKeys(payload, []) ? { method, payload: {} } : null;
  if (method === "login")
    return exactKeys(payload, ["id", "consent", "enablePlan"]) &&
      typeof payload.id === "string" &&
      (payload.id === "" || IDENTIFIER.test(payload.id)) &&
      payload.consent === true &&
      typeof payload.enablePlan === "boolean"
      ? { method, payload }
      : null;
  if (method === "logout" || method === "activate")
    return exactKeys(payload, ["id"]) &&
      typeof payload.id === "string" &&
      IDENTIFIER.test(payload.id)
      ? { method, payload }
      : null;
  if (method === "choose-model")
    return exactKeys(payload, ["id", "model"]) &&
      typeof payload.id === "string" &&
      IDENTIFIER.test(payload.id) &&
      typeof payload.model === "string" &&
      MODEL.test(payload.model)
      ? { method, payload }
      : null;
  return null;
}

const grantKey = (tabId) => "kiss_chatgpt_plan_tab_" + tabId;
const pageURL = (raw) => {
  try {
    const url = new URL(raw);
    url.hash = "";
    return allowedWebSchemes.has(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
};

export async function grantChatGPTPlanTab(tabId, chrome = globalThis.chrome) {
  if (!CHATGPT_PLAN_ENABLED || !Number.isInteger(tabId) || tabId < 0)
    return false;
  const tab = await chrome.tabs.get(tabId);
  const url = pageURL(tab.url);
  if (!url) return false;
  await chrome.storage.session.set({
    [grantKey(tabId)]: { url, expires: Date.now() + 60 * 60 * 1000 },
  });
  return true;
}

export async function hasPlanTranslationGrant(
  sender,
  chrome = globalThis.chrome
) {
  const extension = new URL(chrome.runtime.getURL("/"));
  const frame = new URL(sender.url);
  if (
    frame.protocol === extension.protocol &&
    frame.hostname === extension.hostname
  )
    return true;

  // 首版只支持当前顶层文档：进入该页本身不等于允许其消耗套餐。
  // 只有扩展弹窗或 Chrome 命令、菜单触发的翻译动作才能打开该标签页的授权。
  if (sender.frameId !== 0 || !Number.isInteger(sender.tab?.id)) return false;
  const key = grantKey(sender.tab.id);
  const grant = (await chrome.storage.session.get(key))[key];
  return (
    Boolean(grant?.url) &&
    Date.now() < grant.expires &&
    grant.url === pageURL(sender.url)
  );
}

export function installChatGPTPlanRelay(runtime = globalThis.chrome?.runtime) {
  if (!CHATGPT_PLAN_ENABLED || !runtime?.connectNative) return;
  const chrome = globalThis.chrome;
  let localProfile;
  const profileID = () => {
    if (!localProfile) {
      // 仅浏览器本地保存随机配置标识，不同步账号或凭据；
      // 共享一台 Windows 电脑的不同 Chrome/Edge 配置不会串用登录。
      const key = "kiss_chatgpt_plan_local_profile";
      localProfile = chrome.storage.local
        .get(key)
        .then(async (stored) => {
          if (
            typeof stored[key] === "string" &&
            /^[a-f0-9]{32}$/.test(stored[key])
          )
            return stored[key];
          const id = globalThis.crypto.randomUUID().replaceAll("-", "");
          await chrome.storage.local.set({ [key]: id });
          return id;
        })
        .catch((error) => {
          localProfile = undefined;
          throw error;
        });
    }
    return localProfile;
  };
  runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.action !== CHATGPT_PLAN_GRANT_TAB) return false;
    let trusted = false;
    try {
      const url = new URL(sender.url);
      trusted =
        sender.id === runtime.id &&
        url.protocol === "chrome-extension:" &&
        url.hostname === runtime.id &&
        url.pathname === "/popup.html";
    } catch {
      // 不信任没有可验证来源的页面。
    }
    if (!trusted) return false;
    grantChatGPTPlanTab(message.args?.tabId, chrome).then(respond, () =>
      respond(false)
    );
    return true;
  });
  const clearTab = (tabId) => {
    chrome.storage.session.remove(grantKey(tabId)).catch(() => {});
  };
  chrome.tabs.onRemoved.addListener(clearTab);
  chrome.tabs.onUpdated.addListener((tabId, change) => {
    if (change.status === "loading") clearTab(tabId);
  });
  const translations = new Set();
  let controlInProgress = false;
  runtime.onConnect.addListener((front) => {
    if (front.name !== CHATGPT_PLAN_PORT) return;
    let native;
    let received = false;
    let disconnected = false;
    let release = () => {};
    const finish = (message) => {
      if (disconnected) return;
      disconnected = true;
      release();
      // 先回收监听器再断开，避免与另一个请求的端口交叉清理。
      if (native) {
        native.onMessage.removeListener(onNative);
        native.onDisconnect.removeListener(onNativeDisconnect);
        native.disconnect();
      }
      if (message) {
        try {
          front.postMessage(message);
        } catch {
          // 页面被关闭，不必再向已断开的端口报告错误。
        }
      }
    };
    const onNative = ({ result, error } = {}) => {
      if (error) {
        const filtered = {};
        for (const key of [
          "code",
          "upstreamCode",
          "requestId",
          "parameter",
          "bodyShape",
        ]) {
          if (typeof error[key] === "string" && safeTag.test(error[key]))
            filtered[key] = error[key];
        }
        if (Number.isInteger(error.status)) filtered.status = error.status;
        finish({ error: filtered });
      } else {
        finish({ result });
      }
    };
    const onNativeDisconnect = () => {
      // 读取 Chrome 的连接错误但不转发用户的本地路径。
      void runtime.lastError;
      finish({ error: { code: "HELPER_UNAVAILABLE" } });
    };
    front.onDisconnect.addListener(() => finish());
    front.onMessage.addListener(async (raw) => {
      if (received || disconnected) return;
      received = true;
      const message = sanitizeRequest(raw, front.sender, runtime);
      if (!message) return finish({ error: { code: "INVALID_MESSAGE" } });
      if (message.method === "translate") {
        if (
          !(await hasPlanTranslationGrant(front.sender, chrome).catch(
            () => false
          ))
        )
          return finish({ error: { code: "PLAN_PAGE_NOT_AUTHORIZED" } });
        if (disconnected) return;
        // KISS 本身批处理，再在工作进程边界限制全浏览器并发。
        if (controlInProgress)
          return finish({ error: { code: "ACCOUNT_CHANGING" } });
        if (translations.size >= 8)
          return finish({ error: { code: "TRANSLATION_BUSY" } });
        translations.add(finish);
        release = () => translations.delete(finish);
      } else if (
        ["login", "activate", "logout", "choose-model"].includes(message.method)
      ) {
        if (controlInProgress)
          return finish({ error: { code: "ACCOUNT_CHANGING" } });
        controlInProgress = true;
        release = () => {
          controlInProgress = false;
        };
        for (const cancel of translations)
          cancel({ error: { code: "ACCOUNT_CHANGING" } });
      }
      try {
        const profile = await profileID();
        if (disconnected) return;
        native = runtime.connectNative(CHATGPT_PLAN_HOST);
        native.onMessage.addListener(onNative);
        native.onDisconnect.addListener(onNativeDisconnect);
        native.postMessage({ ...message, profile });
      } catch {
        finish({ error: { code: "HELPER_UNAVAILABLE" } });
      }
    });
  });
}
