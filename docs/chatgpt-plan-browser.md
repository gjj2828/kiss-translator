# KISS Plan Browser Preview（非官方、实验版）

这是独立第三分支，纯 Chromium MV3 扩展，不需要 Windows 原生助手，也不提供本地 HTTP 服务或通用 API 代理。仅用于用户在知情情况下评估。如果不愿承担未受支持的接入风险，请使用正常 API Key 方案或原生分支；不要在实验版授权真实账户。

**重要：此回调接法不被官方文档列为支持的流程，不能称为合规正式接入。** OpenAI OSS 动态注册要求先开启真正的 loopback listener，再打开浏览器，并明确要求不把 token 放在 browser storage。此分支参考 Shizue 的 DNR 思路，在用户明确授权后让浏览器将指定标签页/随机端口的回调重定向到扩展，而不是创建 HTTP listener；令牌经非导出的 AES-GCM 密钥加密保存于扩展专用 IndexedDB，同一 profile 的密钥和密文仍都在浏览器中。加密不等于系统 Keychain/DPAPI，也不改变官方约束。没有得到 OpenAI 对这种接法的批准，不保证未来可用、不保证账号安全或服务端接受，禁止绕过地区、权限、套餐限制或对外提供 API。

官方：[注册与授权](https://developers.openai.com/siwc/token-sharing-open-source/sign-in) / [账户与会话](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions) / [模型与推理](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference) / [条款](https://openai.com/policies/sign-in-with-chatgpt-terms/)。
参考：[Shizue MIT 源码](https://github.com/rokrokss/shizue-extension/tree/93680c2da06cf29576e4a756e047df7ee10cb35b)。仅参考设计，未复制源码，没有借用其身份、凭据或 client ID。

## 安装、使用（Chrome/Edge MV3；其他浏览器未验证）
1. 下载本分支构建 ZIP，解压。在 chrome://extensions 或 edge://extensions 打开开发者模式，加载已解压的扩展目录（包含 manifest.json）。此实验有独立扩展 ID，不覆盖原版或 Windows 原生助手版。
2. KISS 设置 → 翻译服务 → ChatGPT 套餐翻译。阅读实验警告，勾选知情授权，点击 Continue with ChatGPT。登录只在 OpenAI 正常授权页面进行，不输入凭据给 KISS，不导入别的客户端 token。
3. 完成官方个人账号登录、选择工作区、授权，在返回页看到回调已接收后回到刚才设置页确认登录状态。**收到回调不代表登录成功**。若 DNR、服务器、套餐或地区不支持，不继续尝试替代私有端点。
4. 首次使用时确认共享额度提示，点击获取可用模型，选择模型，再加入翻译服务。先用设置中的快速测试；需要网页双语翻译时，从 KISS 工具栏菜单主动选择此服务并发起翻译。授权只覆盖当前顶层 URL 和限定时间。没有自动开启套餐。
5. 设置中可以退出并撤销。如果远程撤销未确认，应去 ChatGPT 设置 → 已连接应用断开此实验应用。额度用完后本地暂停；先去官方用量页确认，未恢复前不要重复请求或切换账号来规避用量。

## 实现边界及隐私
- 扩展运行自己的应用名 KISS Plan Browser Preview，自己的每 profile 稳定随机 host ID，使用官方动态注册、Authorization Code + PKCE S256、随机 state/nonce，并在公开 JWKS 上校验 RS256 ID token 签名、issuer/audience/subject、nonce、有效期。后续同账户复用其 issued client ID，不重建注册来增加配额。
- 临时 DNR rule 只匹配该次授权指定 tab ID、随机端口及精确 callback path，处理后/取消/超时清理；worker 重启先清理残留。没有标签页 URL 读取回退。若 DNR 匹配失败，OAuth 无法完成；不手动复制 code/token。KISS 内容脚本不进入鉴权域与 loopback 页。
- Token 仅存在 extension-origin 独立 IndexedDB 的 AES-GCM 密文及短时 worker 内存，key 不可导出；不进 chrome.storage.local/session、同步、缓存/导出配置、日志，不给内容脚本发 token。其他普通 KISS 设置仍由 KISS 自身存储机制存放。非导出 key 仍能被拥有扩展环境控制权限的代码使用，不防住主机恶意软件或扩展被篡改。删除扩展/浏览器 profile 后无法恢复；远程授权须单独撤销。
- 访问仅官方公开 models / responses，Bearer 凭据不传给任意自定义 URL、不开私有 backend、无 API key 接口。固定翻译提示、仅段落/语言/ID、模型由账号 catalog 显式选择。store=false、stream=true，读取成功终止事件并验证译文 ID。遇权限拒绝、额度上限、令牌过期均失败关闭；不自动轮换账号、无自动额度绕过。
- 仅支持用户启动翻译（当前标签页由相同 tab ID 与 URL 授权，最长 1h）、设置测试和明确启用的面板翻译。不要求浏览器自动采集网页日志。

## 开发与验证
Node >=20：`node --test src/chatgptPlan/tests/*.test.mjs`（只使用合成 token 和 mock HTTP，不访问真实授权/推理服务）。
全量构建：Node 24 + pnpm 9.14.4；`pnpm install --frozen-lockfile --ignore-scripts` 后 `CI=true pnpm build:chrome --lite --chatgpt-plan`。产物 build/chrome-lite-chatgpt-plan；可在本分支 Actions 获取 ZIP（需该工作流成功）。
本地 mock/单元测试不证明真实登录成功或官方审核通过。正式授权前应核实受支持流程及适用条款；不能以实验可运行代表合规。

本地验证：5 组 Node 协议/worker 回调/翻译/加密/账户编排测试运行通过。完整 React/KISS 构建依赖在该云电脑未成功安装，真实 Chromium 可执行文件缺失；需以 CI 构建产物和用户知情的本地浏览器验证为准。尚未使用任何真实账号执行 OAuth 或 API 请求。
