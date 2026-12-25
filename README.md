# 星幕 · iOS 出包最小仓（public）

本仓只用于 **在免费 macOS runner 上出未签名 ipa**，不是主仓。

- 主仓（含安卓壳、TV 原生工程、服务端）：私有，`yinqiang0327/xingmu`
- 本仓内容：`src/`（手机端前端渲染层）+ `ios/`（Swift 壳）+ `resources/` + 构建脚本与配置
- 出包方式：Actions → `iOS unsigned ipa` → Run workflow（唯一触发方式，不随 push 自动跑）
- 签名：ipa 未签名，由使用者自行签名（Sideloadly / 自己的证书）

产物：Actions 运行页的 Artifacts → `xingmu-ios-unsigned`（含 `Xingmu-unsigned.ipa` 与 `.app`），保留 7 天。
