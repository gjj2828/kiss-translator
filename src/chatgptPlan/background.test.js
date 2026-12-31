import { sanitizeRequest } from "./background";

const runtime = {
  id: "fixture",
  getURL: (path) => "chrome-extension://fixture" + path,
};
const options = { id: "fixture", url: runtime.getURL("/options.html#/apis") };
const web = {
  id: "fixture",
  url: "https://example.invalid/article",
  tab: { id: 1 },
};
const translation = {
  method: "translate",
  payload: {
    items: [{ id: "0", text: "Hello world" }],
    sourceLanguage: "auto",
    targetLanguage: "zh-CN",
  },
};

test("translation requests are restricted to text, languages and IDs", () => {
  expect(sanitizeRequest(translation, web, runtime)).toEqual(translation);
  for (const key of [
    "url",
    "headers",
    "model",
    "prompt",
    "document",
    "tools",
  ]) {
    const unsafe = {
      ...translation,
      payload: { ...translation.payload, [key]: {} },
    };
    expect(sanitizeRequest(unsafe, web, runtime)).toBeNull();
  }
  expect(
    sanitizeRequest(translation, { ...web, id: "another-extension" }, runtime)
  ).toBeNull();
  expect(
    sanitizeRequest(translation, { ...web, tab: undefined }, runtime)
  ).toBeNull();
  expect(
    sanitizeRequest(
      {
        ...translation,
        payload: {
          ...translation.payload,
          items: [{ id: "0", text: "x".repeat(24001) }],
        },
      },
      web,
      runtime
    )
  ).toBeNull();
});

test("authorization and account data stay in the options page", () => {
  const requests = [
    { method: "status", payload: {} },
    { method: "models", payload: {} },
    { method: "login", payload: { id: "", consent: true, enablePlan: false } },
    { method: "logout", payload: { id: "test-user" } },
    {
      method: "choose-model",
      payload: { id: "test-user", model: "gpt-6-luna" },
    },
  ];
  for (const request of requests) {
    expect(sanitizeRequest(request, web, runtime)).toBeNull();
    expect(
      sanitizeRequest(
        request,
        { ...options, url: runtime.getURL("/not-options.html") },
        runtime
      )
    ).toBeNull();
    expect(sanitizeRequest(request, options, runtime)).toEqual(request);
  }
  expect(
    sanitizeRequest({ method: "send-api", payload: {} }, options, runtime)
  ).toBeNull();
  expect(
    sanitizeRequest(
      {
        method: "login",
        payload: { id: "", consent: false, enablePlan: false },
      },
      options,
      runtime
    )
  ).toBeNull();
});

test("only top-level pages with the exact current tab grant can spend plan usage", async () => {
  const { hasPlanTranslationGrant } = require("./background");
  const sender = { ...web, frameId: 0 };
  const chrome = {
    runtime,
    storage: {
      session: {
        get: jest.fn(async (key) => ({
          [key]: { url: sender.url, expires: Date.now() + 60000 },
        })),
      },
    },
  };
  expect(await hasPlanTranslationGrant(sender, chrome)).toBe(true);
  expect(await hasPlanTranslationGrant({ ...sender, frameId: 1 }, chrome)).toBe(
    false
  );
  expect(
    await hasPlanTranslationGrant(
      { ...sender, url: "https://example.invalid/another-page" },
      chrome
    )
  ).toBe(false);
  chrome.storage.session.get.mockResolvedValueOnce({});
  expect(await hasPlanTranslationGrant(sender, chrome)).toBe(false);
});
