# Native Provider Protocol v1 (opt-in KISS host)

This branch extends KISS's existing **local JSON plugin import** without shipping a native executable or any provider OAuth implementation in the core. Existing HTTP/declarative plugins and default builds are unchanged. Use `pnpm build:chrome --lite --native-providers` for the opt-in Chromium build. The standard `pnpm build:chrome --lite` does not declare nativeMessaging or accept these plugins.

## Provider package

The normal plugin file-dialog accepts the additional manifest service kind `native-message`. The manifest is JSON, one service with only complete text translation and a bounded batch descriptor (max 100); protocolVersion 1, KISS SDK apiVersion 3. Native host name is derived from the package id: `com.kissnative.provider.<id with '-' replaced by '_'>`. No remote install, auto-update, mixed network rules, external JavaScript, executable payload or arbitrary endpoint/action names. The provider's own distribution supplies its independently installed local program. Example provider package/source lives under examples/native-provider-plugins solely to demonstrate independent distribution; it is not bundled into the core extension.

Import local JSON in **Settings → Interface plugins → local installation**; inspect host name, source and warning before trusting. **Translation services → Add → Interface plugin** selects the installed service. Open its service card, click **Enable / check local provider** to explicitly grant Chrome's optional nativeMessaging permission. This is when the host is first launched, and only on demand thereafter.

The package store keeps local confirmation keyed to the normalized package fingerprint. Sync/export of the service snapshot and plugin index does not confer trust. Every request resolves the enabled service by its saved API slug and verifies that the exact local package version and fingerprint are still trusted. Only the deterministic provider host can be contacted. Browser native permission is checked each call. A changed/deleted package or disabled service terminates in-flight work. The extension requests no nativeMessaging permission during default installation; only this opt-in build declares it optional. Permission revocation disables calls.

## Wire contract

The extension host communicates with `chrome.runtime.connectNative` using one JSON request and reply per process. Chrome frames messages on stdio. The provider must register its exact host in the user's browser with **only** the core extension origin in allowed_origins, verify the caller origin itself, validate the protocol and provider ID, and enforce its own bounds and identity. The request envelope is:

```json
{"protocolVersion":1,"providerId":"example","profile":"<32 hex chars>","method":"translate","payload":{"sourceLanguage":"en","targetLanguage":"zh-CN","items":[{"id":"0","text":"Hello"}]}}
```

The core never forwards an arbitrary host name, OS command, URL, headers, cookies, API key, model, prompt, tool or document context; only translation text+IDs+language and fixed settings actions.
- options-only: status, login (explicit consent, selected account ID), logout, activate, models, choose-model, acknowledge-plan, resume.
- translate: up to 100 items / 24000 text code units; results exactly same item IDs and text. The provider must own model selection, protected credential storage, actual translation and quota semantics.
- replies `{result: ...}` or `{error:{code:"SAFE_CODE"}}`; account metadata is a projected list, no credentials. Core rejects/strips extra fields. Native request cancellation closes the host port. No browser credentials are required by this protocol.

Normal web translation is restricted to an explicitly started translation from the KISS toolbar popup, with the selected service and current top-level URL/tab bound for at most 1h. Switching service requires a new explicit grant. Reload/navigation removes grant; user must start again. Web DOM messages cannot authorize paid local providers. Direct text input in extension popup and settings quick test remain available. Automatic clipboard reads are suppressed when any native provider is enabled, so prior clipboard settings cannot silently begin spending its allowance. Background/offscreen tasks, arbitrary file APIs, and frame-level translation are intentionally not supported by protocol v1.

Native Messaging supports Chrome/Edge on multiple desktop OSes; a provider supplies its platform-specific binary. The core cannot authenticate an unsigned unpacked build cryptographically: the pinned public extension key defines the expected extension ID, and host origin allowlist reduces accidental linkage, but a local malicious program or unpacked extension can mimic identity. Install software only from a trusted source. No silent download, automatic native executable installation, or background HTTP gateway.

Chrome references: [Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging), [permissions](https://developer.chrome.com/docs/extensions/reference/api/permissions), [Chromium security FAQ](https://chromium.googlesource.com/chromium/src/+/HEAD/extensions/docs/security_faq.md).

Source: src/providers/nativeMessage, provider package integration, NativeProviderFields. This branch is a preview; separately packaged provider is maintained as an independent module and does not require changes to the core for another provider that supports the same fixed contract.

Multiple service cards pointing to the same provider use that provider's same browser-profile account and selected model; they do not create independent quota pools or stores.
