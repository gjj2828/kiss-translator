# KISS Plan Translator：在 Windows 使用 ChatGPT 套餐翻译

这是 KISS Translator 的独立预览版，不是原版的 JSON 插件，也不是 OpenAI 官方扩展。不替换原版扩展的配置。只支持 Windows x64 的 Chrome 和 Edge。ChatGPT 套餐通过官方 **Sign in with ChatGPT** 流程连接，不需要 API Key，不需要另行付费使用这个功能。

## 安装一次

1. 把 Windows 预览包解压到一个固定位置。运行 `install.cmd`，它只为当前 Windows 用户安装本地助手，无需管理员权限。预览版二进制未签名，运行前请核对包的来源及 SHA-256；不要跳过组织的应用安全限制。
2. 打开 `chrome://extensions` 或 `edge://extensions`。启用开发者模式，在“加载已解压的扩展”中选包里的 `extension` 文件夹。它显示为 **KISS Plan Translator**；如果与原版同时启用，建议先暂时停用原版，避免两个扩展同时操作网页。
3. 打开新版扩展设置的“翻译服务 → ChatGPT 套餐翻译”。查看数据发送说明、勾选同意，点 **Continue with ChatGPT**。默认浏览器会打开 OpenAI 授权页；完成后回到扩展设置。
4. 确认套餐用量说明，点击“获取账户可用模型”并选择模型，再点“加入翻译服务列表”。如列表提供 **GPT-6 Luna**，可以先用它测试。先点击设置里的试译，确认成功再试网页。
5. 翻译网页：在扩展工具栏弹窗中选 **ChatGPT Plan**，点击本页的翻译开关（也可用浏览器快捷键或右键翻译）。此次操作只授权该标签页的顶层网页；刷新、导航或授权过期后需再从工具栏发起。不会因浏览到一个新网页就自动消耗套餐。

之后由 Chrome/Edge 在需要时启动本地助手。没有常驻后台服务，不需要打开终端、`npm start`、开机自启或配对码。其他 KISS 服务照常可选。预览版当前没有本站自定义 AI 提示词、词表、模型 URL、iframe 自动翻译或原文随模型切换的 KISS 持久缓存；使用 Lite 构建时也不包含 KISS 本地模型。

## 数据和控制

- 登录采用 OpenAI 官方 HTTPS 授权，系统浏览器返还到为这次登录临时监听的 `127.0.0.1:<port>/auth/callback`。本地助手校验一次性参数及 OpenAI 签发的身份令牌。这是 OAuth 回调，不是翻译端口，登录结束立即关闭。
- 每个已验证的账户/工作区分别保存注册 ID。需要保存的登录凭据只保存在当前 Windows 用户的文件中，各 Chrome/Edge 浏览器配置互相隔离，用 Windows DPAPI CurrentUser 加密；不会存入扩展设置、配置备份、同步或调试日志。设置只显示已验证账户的邮箱和区分同名连接的序号。
- 翻译只把待译段落、序号、目标/源语言发送给 OpenAI；不附带页面地址、标题、浏览记录、原始页面全文、文档摘要、图片或自定义提示词。网页上实际选用整页翻译时，待译段落可能覆盖整页可见文本。请求使用官方 `/v1/responses`，`stream: true`、`store: false`。这不是对 OpenAI 其他处理与留存政策的额外承诺；适用 [OpenAI 隐私政策](https://openai.com/policies/privacy-policy/)。
- 不提供通用 API 中转、账户轮换或独立额度。套餐或应用达到上限时，本服务暂停发送新的翻译请求；请在 [ChatGPT 用量设置](https://chatgpt.com/settings/usage) 检查限额，确认后解除本地暂停。不改走 API Key 计费。
- 在设置可换模型、切换账户、退出并尝试撤销每个账户。若网络导致远程撤销未确认，按 [官方断开应用说明](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites) 在 ChatGPT 侧断开。卸载前先退出账户，再关闭 Chrome/Edge，运行 `uninstall.cmd` 并在浏览器移除此扩展。助手移除后本机仍保留加密的注册记录，方便重装复用；如不再使用，可手动删除 `%LOCALAPPDATA%\KISSPlanTranslator\credentials`。
- 扩展没有额外的遥测或代理服务器。预览版安装目录和扩展使用说明适用于此 fork；不要把它转交给不信任本机运行环境的用户。若你发现安全问题，请按仓库安全说明私下报告，不要贴出凭据、OAuth 链接或页面内容。

## 源码与验证

本分支遵循 KISS Translator 的 GPL-3.0 许可。本地助手是依据公开协议独立编写的实现，未包含 Sign in with ChatGPT DevKit 的非商业授权代码或 OpenAI 商标图形。Go 及依赖许可随二进制包提供。Windows Chrome/Edge 的真实 ChatGPT 登录与页面翻译仍须在持有合适套餐的本机完成验收；模拟测试不代表服务端给所有账户放行。

构建人员使用 Node.js 24、pnpm 9.14.4 和 Go 1.27.5：

```sh
pnpm install --frozen-lockfile --ignore-scripts
CI=true pnpm build:chrome --lite --chatgpt-plan
CI=true pnpm run test --watchAll=false --runInBand src/chatgptPlan
# Edge 可直接加载同一 Chromium 扩展目录。
cd native/chatgpt-plan
go test ./...
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o kiss-plan-host.exe .
```

默认 KISS 构建不含这项功能，也不会申请 Native Messaging 权限。要保留普通 KISS 构建包含的本地模型，可使用 `pnpm build:chrome --chatgpt-plan` 生成完整扩展。

官方文档：[注册与登录](https://developers.openai.com/siwc/token-sharing-open-source/sign-in) · [会话与本地凭据](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions) · [模型和推理](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference) · [条款](https://openai.com/policies/sign-in-with-chatgpt-terms/) · [Chromium Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)
