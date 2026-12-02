# Listener 开发约定

Listener 交付 macOS Apple Silicon 和 iPhone 两个客户端。macOS 使用 Tauri 2、Vue 3 和 TypeScript，界面保持轻量，参考 Apple Music 与 YesPlayMusic，歌词使用 AMLL。iPhone 使用原生 SwiftUI 和 AVPlayer，Xcode 将共享 Rust 核心编译为静态库并链接到应用。旧版 Python/Linux 实现保留在 Git 历史中。

- 默认使用简体中文沟通，先说明结果，再说明依据。
- 跨端共享逻辑优先放在 `crates/listener-core/`，保持核心独立于 Tauri。QQ 请求、登录续期、凭据管理、SQLite 和文件读写（含下载与缓存）由 Rust 负责。macOS 系统能力由 Rust 接入，主窗口负责唯一的播放控制。iPhone 的界面和系统播放控制由原生客户端负责。
- 真实请求失败必须可见；不得用示例歌曲、空列表或默认成功代替错误。
- 账户数据按账户区分；异步响应不得跨账户或覆盖较新的请求。
- 扫码授权由用户完成。凭据只存钥匙串；不得提交 Cookie、用户数据库、日志、私钥或本地运行截图。
- 歌手、专辑、歌曲、歌单通过 QQ 真实 ID 导航，不从收藏中冒充完整目录。
- `src/demo` 仅用于 HTML 演示，正式桌面构建不能引入演示账号或模拟播放。
- 修改后运行相关测试及 `npm run build`。正式前端测试放在 `tests/**/*.test.ts`，使用 `npm test` 运行。Rust 变更运行 `cargo test --workspace --lib`。
- iPhone 开发使用完整 Xcode 和 iOS 26 或更新的 SDK，打开 `ios/ListenerNative.xcodeproj` 的 `ListenerNative` scheme 运行和调试。安装对应的 Rust target 后，运行 `npm run ios:build -- --simulator --debug` 验证模拟器构建（`aarch64-apple-ios-sim`），运行 `npm run ios:build` 生成真机 IPA（`aarch64-apple-ios`）。改动 iOS 客户端或共享核心时，用模拟器构建验证 `listener-ios-ffi` 静态库与 SwiftUI 应用能一起编译、链接。
- macOS 发布运行 `npm run mac:build` 和 `npm run release:manifest`。更新私钥通过本机配置或环境变量提供，绝不提交。
- 修改完成时说明改了什么、为什么、验证了什么、还没验证什么。
