import { browser } from "../libs/browser";
import { CHATGPT_PLAN_ENABLED, CHATGPT_PLAN_PORT } from "./constants";

const abortError = () =>
  new DOMException("Translation cancelled.", "AbortError");

// 控制和翻译都经扩展专用连接。断开时背景 worker 会取消请求。
export function chatGPTPlanCall(
  method,
  payload = {},
  { signal, runtime = browser?.runtime } = {}
) {
  return new Promise((resolve, reject) => {
    if (!CHATGPT_PLAN_ENABLED || !runtime?.connect)
      return reject(new Error("UNSUPPORTED_PLATFORM"));
    if (signal?.aborted) return reject(abortError());
    const port = runtime.connect({ name: CHATGPT_PLAN_PORT });
    let done = false;
    const finish = (error, result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      port.onMessage.removeListener(receive);
      port.onDisconnect.removeListener(onDisconnect);
      port.disconnect();
      if (error) reject(error);
      else resolve(result);
    };
    const receive = (response) => {
      if (response?.error) {
        const { code, status, upstreamCode, requestId, parameter, bodyShape } =
          response.error;
        finish(
          Object.assign(new Error(code || "PLAN_BROWSER_ERROR"), {
            code,
            status,
            upstreamCode,
            requestId,
            parameter,
            bodyShape,
          })
        );
      } else if (response && Object.hasOwn(response, "result")) {
        finish(null, response.result);
      } else {
        finish(new Error("INVALID_PLAN_BROWSER_RESPONSE"));
      }
    };
    const onAbort = () => finish(abortError());
    const onDisconnect = () => finish(new Error("PLAN_BROWSER_DISCONNECTED"));
    const timer = setTimeout(
      () => finish(new Error("PLAN_BROWSER_TIMEOUT")),
      method === "login" ? 255000 : 118000
    );
    port.onMessage.addListener(receive);
    port.onDisconnect.addListener(onDisconnect);
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) return onAbort();
    try {
      port.postMessage({ method, payload });
    } catch {
      finish(new Error("PLAN_BROWSER_DISCONNECTED"));
    }
  });
}
