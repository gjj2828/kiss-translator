export const CHATGPT_PLAN_ENABLED =
  process.env.REACT_APP_CHATGPT_PLAN === "true" &&
  ["chrome", "edge"].includes(process.env.REACT_APP_CLIENT);
export const CHATGPT_PLAN_TYPE = "ChatGPTPlan";
export const CHATGPT_PLAN_NAME = "ChatGPT Plan";
export const CHATGPT_PLAN_PORT = "kiss:chatgpt-plan:1";
export const CHATGPT_PLAN_HOST = "com.gjj2828.kiss_plan_translator";
export const CHATGPT_USAGE_URL = "https://chatgpt.com/settings/usage";
export const CHATGPT_PLAN_MAX_CHARS = 24000;
export const CHATGPT_PLAN_MAX_ITEMS = 100;
export const CHATGPT_PLAN_GRANT_TAB = "kiss:chatgpt-plan:grant-tab";
