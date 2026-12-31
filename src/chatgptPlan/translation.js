import { chatGPTPlanCall } from "./transport";
import { CHATGPT_USAGE_URL, CHATGPT_PLAN_ENABLED } from "./constants";

/** 只有段落和语言可以跨越扩展后台边界。网页 URL、提示词、端点和请求体均不转发。 */
export async function* translateWithChatGPTPlan(
  texts,
  { fromLang, toLang, signal }
) {
  if (!CHATGPT_PLAN_ENABLED) throw new Error("UNSUPPORTED_PLATFORM");
  const { items } = await chatGPTPlanCall(
    "translate",
    {
      items: texts.map((text, index) => ({ id: String(index), text })),
      sourceLanguage: fromLang || "auto",
      targetLanguage: toLang,
    },
    { signal }
  ).catch((error) => {
    if (error.code === "PLAN_PAGE_NOT_AUTHORIZED")
      error.message =
        "Start ChatGPT Plan translation from the KISS toolbar popup.";
    if (error.code === "PLAN_LIMIT" || error.code === "PLAN_PAUSED")
      error.message =
        "ChatGPT Plan translation is paused. Manage usage: " +
        CHATGPT_USAGE_URL;
    throw error;
  });
  if (
    !Array.isArray(items) ||
    items.length !== texts.length ||
    items.some(
      (item, index) =>
        item?.id !== String(index) || typeof item.text !== "string"
    )
  )
    throw new Error("TRANSLATION_INVALID");
  for (let i = 0; i < items.length; i++) {
    yield {
      id: i,
      result: [items[i].text, fromLang === "auto" ? "" : fromLang],
    };
  }
}
