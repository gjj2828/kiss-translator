import { act, Simulate } from "react-dom/test-utils";
import { createRoot } from "react-dom/client";
import ChatGPTPlan from "./ChatGPTPlan";
import { chatGPTPlanCall } from "../../chatgptPlan/transport";

jest.mock("../../chatgptPlan/transport", () => ({
  chatGPTPlanCall: jest.fn(),
}));
jest.mock("../../hooks/I18n", () => ({
  useI18n: () => Object.assign((_, fallback) => fallback, { language: "en" }),
}));
jest.mock("../../hooks/Setting", () => ({
  useSetting: () => {
    const React = require("react");
    const [setting, setSetting] = React.useState({ transApis: [] });
    return {
      setting,
      updateSetting: setSetting,
    };
  },
}));
jest.mock("../../builtin-plugins", () => ({
  createBuiltinInstance: (apiType, apiSlug, apiName) => ({
    apiType,
    apiSlug,
    apiName,
  }),
}));
jest.mock("./QuickTranslationTest", () => () => null);

test("the settings UI asks for consent, signs in, selects a model, adds the service, and revokes", async () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const initial = { activeId: "", noticeSeen: false, profiles: [] };
  const signedIn = {
    activeId: "fixture",
    noticeSeen: false,
    profiles: [
      {
        id: "fixture",
        label: "test@example.invalid",
        planEnabled: true,
        signedIn: true,
        consented: true,
        model: "",
      },
    ],
  };
  const acknowledged = { ...signedIn, noticeSeen: true };
  const model = {
    ...acknowledged,
    profiles: [{ ...signedIn.profiles[0], model: "gpt-6-luna" }],
  };
  chatGPTPlanCall.mockImplementation(async (method) => {
    switch (method) {
      case "status":
        return initial;
      case "login":
        return signedIn;
      case "acknowledge-plan":
        return acknowledged;
      case "models":
        return [{ slug: "gpt-6-luna", display_name: "GPT-6 Luna" }];
      case "choose-model":
        return model;
      case "logout":
        return { state: initial, remoteConfirmed: false };
      default:
        throw new Error(method);
    }
  });
  const button = (text) =>
    [...document.querySelectorAll("button")].find((b) =>
      b.textContent.includes(text)
    );
  const click = (text) => act(async () => button(text).click());
  try {
    await act(async () => root.render(<ChatGPTPlan />));
    expect(button("Continue with ChatGPT").disabled).toBe(true);
    await act(async () => container.querySelector('[type="checkbox"]').click());
    await click("Continue with ChatGPT");
    expect(chatGPTPlanCall).toHaveBeenCalledWith(
      "login",
      { id: "", consent: true, enablePlan: false },
      expect.anything()
    );
    await click("Got it");
    await click("Load available models");
    const picker = [...container.querySelectorAll('[role="combobox"]')].find(
      (el) =>
        el.parentElement.parentElement.textContent.includes("Translation model")
    );
    expect(picker).toBeTruthy();
    await act(async () => Simulate.mouseDown(picker, { button: 0 }));
    const option = [...document.querySelectorAll('[role="option"]')].find(
      (el) => el.textContent === "GPT-6 Luna"
    );
    expect(option).toBeTruthy();
    await act(async () => option.click());
    expect(chatGPTPlanCall).toHaveBeenCalledWith(
      "choose-model",
      { id: "fixture", model: "gpt-6-luna" },
      expect.anything()
    );
    await click("Add to translation services");
    expect(container.textContent).toContain(
      "Available in your translation menu as ChatGPT Plan"
    );
    await click("Sign out and revoke this account");
    expect(container.textContent).toContain(
      "revocation could not be confirmed"
    );
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
