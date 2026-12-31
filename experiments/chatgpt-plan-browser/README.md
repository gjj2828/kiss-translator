# KISS 纯浏览器 OAuth 合成实验

**不是真实 ChatGPT 登录方案。** 这个独立实验从 dev 派生，不修改正式 KISS 翻译服务、native 分支或权限。无需 Node、npm start、本地助手；加载 extension 目录即可尝试 Chromium MV3（Chrome/Edge）；无需真实账号、API key 或订阅。

## 安装和体验
1. 下载本分支源码，解压，打开 chrome://extensions/ 或 edge://extensions/，开启开发者模式。
2. 选择“加载已解压的扩展”，目录为 experiments/chatgpt-plan-browser/extension。打开扩展图标（进入实验设置）。
3. 点击模拟授权。在独立合成授权页选择批准或拒绝。批准后浏览器实际导航到随机的 127.0.0.1 端口/合成专用路径，临时 DNR 负责拦截至扩展回调页。如回调成功，页面显示验证通过。
4. 回到设置，查看合成账户、client ID，点击运行模拟翻译（3 句离线固定译文）。退出后不能翻译；在 worker 未销毁时再登录同一合成账号，client ID 不变；切换另一个账号则不同。拒绝与取消授权不会建立会话。
5. 不妨等 worker 休眠（关闭设置/授权标签页）、点击扩展重新进入：会话可能丢失，这是本方案有意保留的限制，不使用浏览器持久化或 session storage 保存令牌。

## 实验与 Shizue 的区别
- 参考 Shizue MIT 许可项目（[源码固定版本](https://github.com/rokrokss/shizue-extension/tree/93680c2da06cf29576e4a756e047df7ee10cb35b)，重点 src/services/background/chatgpt.ts 和 src/lib/chatgptAuth.ts）。独立编写本实验，没有复制其代码。
- Shizue 对真实 OpenAI OSS OAuth 动态注册发起授权，使用临时 DNR 代替本机 listener，另有标签页回退路径；它使用 chrome.storage.local 保存账号凭据，并在每次登录时重新注册。本实验只使用自己签名的合成 ID token，合成 code 一次性消费、校验 PKCE S256/state/nonce/issuer/audience/subject/expiry/签名；不会打开或处理 OpenAI OAuth。仅需 loopback host permission；规则还限一次随机合成路径与授权标签页，退出、取消、回调、标签页关闭、超时清理，worker 重启时强制清理。若 worker 在超时前休眠，规则可能留存至下一次唤醒或浏览器退出，但仍限于原标签页和随机合成路径。CSP 禁止扩展页面向外发起 fetch 等连接。
- 合成 credential 仅存在 worker 内存，不写任何 browser storage；用户看见的 demo client ID 是非凭据的模拟标识。翻译仅处理固定测试样本，不加任何真实模型或通用代理。
- 无真实账号权限；不是把 ChatGPT 订阅转 API，也不代表 OpenAI 审批。

## 为什么暂不能接入真实 ChatGPT（2026-12-31 核对）
[OSS 注册登录文档](https://developers.openai.com/siwc/token-sharing-open-source/sign-in) 要求实际 HTTP loopback listener 在打开浏览器前就位，首次注册与复登均使用 127.0.0.1 的同路径；只允许端口变化。[账户与会话](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions) 要求不将 token 保存到 browser storage、同账户复登复用 client、保护凭据。[SIWC 条款](https://openai.com/policies/sign-in-with-chatgpt-terms/) 要求受支持的授权流程并遵循文档。DNR 拦截演示仅验证浏览器行为，无法证明该方法得到 OpenAI 支持。不开真实 OAuth，不读取网页 cookie，不使用 Shizue client。
[Chrome Identity](https://developer.chrome.com/docs/extensions/reference/api/identity) 的浏览器专属 HTTPS 回调虽是正规浏览器 API，尚不是 OSS 动态注册文档规定的 loopback。[合作伙伴申请 client ID](https://developers.openai.com/siwc/request-client-id) 是另一条路径：要经过审核，明确注册 callback 并获套餐调用授权，还需得到用于扩展且无需辅助程序的安全凭据处理方式的支持；并非目前已有。只有明确获支持后才能开发并验证实际登录、用户授权、真实模型目录、翻译、刷新/撤销等。原生助手分支仍是现成方案。

## 复现/验证
`node --test experiments/chatgpt-plan-browser/tests/oauth.test.mjs`（Node 20+，依赖标准 WebCrypto，无 npm 包）。真实浏览器验证可按上面的步骤操作。不要使用真实 ChatGPT 凭据。此实验是自包含参考实现，不是完整的 KISS 商品版本，不能添加到正常翻译服务。没有更改正式发行版本。



使用 `node --test experiments/chatgpt-plan-browser/tests/*.test.mjs` 运行全部离线测试（含 worker 消息入口及模拟 Chrome DNR 匹配）；`browser-smoke.mjs` 提供真实 Playwright/Chromium 浏览器测试，需单独安装相应开发依赖。本次云电脑的 Chromium 可执行文件缺失，Playwright 官方下载返回 HTTP 403，因此真实浏览器测试未完成。不将离线测试当作实际 Chrome DNR 验证结论。
