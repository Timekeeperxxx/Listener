# Listener

Listener 是 Mac 和 iPhone 上的 QQ 音乐播放器。连接自己的账户，就能听每日推荐、打开自建和收藏的歌单、跟随逐字歌词，也可以把歌曲下载到当前设备。可播放的曲目和音质取决于 QQ 音乐的账户权益及地区。

## 下载安装

| 平台 | v0.7.1 安装包 | 安装方式 |
| --- | --- | --- |
| Mac · Apple Silicon，macOS 12.3 或更新版本 | [下载 DMG](https://github.com/Timekeeperxxx/Listener/releases/download/v0.7.1/Listener_0.7.1_aarch64.dmg) | 打开磁盘映像，将 Listener 拖入「应用程序」。已有版本可在「设置 → 存储与更新」中检查更新。 |
| iPhone · iOS 26 或更新版本 | [下载 IPA](https://github.com/Timekeeperxxx/Listener/releases/download/v0.7.1/Listener_0.7.1_iOS_Native.ipa) | 使用 iLoader 导入并签名安装，也可以在 Xcode 中构建。 |

[查看所有已发布版本](https://github.com/Timekeeperxxx/Listener/releases) · [阅读 v0.7.1 更新说明](docs/releases/0.7.1.md) · [iPhone 构建与安装指南](#原生-iphone-项目)

## 在 Mac 上听歌

以下桌面界面示意使用原创示例曲目和封面。

### 从推荐和歌单开始

半透明侧栏可以一键打开「喜欢的歌曲」、最近播放、自建和收藏的歌单。推荐页以当日首曲的封面呈现「每日 30 首」，旁边可以点播「为你推荐」的单曲，向下还有推荐歌单和 QQ 音乐排行榜。浏览时，底部悬浮播放栏始终可以切歌、拖动进度或打开队列。

![Mac 推荐页，左侧为资料库和歌单，右侧并列展示每日 30 首海报与推荐曲目，底部是悬浮播放栏](docs/screenshots/desktop-recommendations.jpg)

- **找一首歌。** 按 `⌘F` 聚焦顶部搜索框。输入时会显示 QQ 音乐的歌曲、歌手和专辑建议。选择歌曲可搜索对应曲目，选择歌手或专辑可直达详情。完整搜索结果也包含公开歌单。按 `⌘K` 可按名称跳转到个人歌单、打开迷你播放器或切换主题。
- **浏览长列表。** 发现页的歌手、专辑和歌单目录，歌手的歌曲与专辑，搜索结果和歌单曲目都支持滚动到页尾附近自动加载。也可手动加载、失败后重试，或点击「回到顶部」。在长歌单或歌手歌曲列表中，可以用「查找当前歌曲」翻到正在播放的曲目。
- **从歌单中间开始听。** 在「喜欢的歌曲」或其他长歌单中，点击行内播放键或右键选择「播放」，选中的歌曲立即请求播放，剩余页在后台补入队列。离开歌单还能继续补全。启用筛选或排序时会保留对应的选曲和顺序，分页失败会显示具体原因。
- **整理资料库和队列。** 可以创建、重命名和删除自建歌单，管理红心歌曲、关注歌手和收藏专辑。多选歌曲后可以批量加入队列或自己的歌单。播放队列支持指定下一首、调整顺序、随机和循环，重新打开应用时会恢复该账户上次的队列和进度，按播放即可续听。

### 跟着歌词听

点击播放栏中的歌名或按 `L` 展开沉浸歌词。当前句随音频时间逐字或逐行高亮。手动滚动时，邻近歌词会变清晰，可以点选一句跳转。可按歌曲提供的内容显示译文和音译，也可在迷你播放器、桌面悬浮歌词和菜单栏之间选择适合的听歌方式。

![Mac 深色歌词页，左侧显示北岸《潮汐来信》的封面和播放控制，右侧高亮当前歌词并保留上下句](docs/screenshots/desktop-lyrics.jpg)

Mac 界面使用 Tauri 2 和 Vue 3，歌词由 AMLL 在系统网页视图（WKWebView）中绘制。切换到新封面时，只采样一次可读取的封面颜色生成背景。开启系统「减少动态效果」后，背景静止。

### 按习惯调整设置

按 `⌘,` 打开设置。六个分区可以分别处理这些常用操作。

| 分区 | 可以调整什么 |
| --- | --- |
| 账户 | 扫码连接 QQ 音乐、查看续期状态、刷新资料库。登录凭据保存在本机钥匙串。 |
| 通用与外观 | 跟随系统或选择浅色、深色，设置关窗后继续播放，打开迷你播放器或下载管理。 |
| 播放与音质 | 选择 MP3、无损 FLAC 或 Hi-Res 等音质，设置下一首预加载、自动衔接、队列播完续播和定时停止。已下载的音频优先从本机播放。 |
| 歌词 | 预览字号、行距、译文和音译，开关流动背景、桌面歌词和菜单栏歌词，按 100 毫秒微调全局或本首歌词时间。 |
| 快捷键 | 自定义全局快捷键，查看应用内按键。 |
| 存储与更新 | 查看缓存占用、调整上限、管理下载、清理当前账户的搜索历史，或检查应用更新。 |

![Mac 歌词设置，左侧六个分区中选中了歌词，右侧以 115% 字号、1.6 倍行距预览歌词、译文及音译](docs/screenshots/desktop-settings.jpg)

## 在 iPhone 上听歌

iPhone 版使用原生 SwiftUI、系统 Liquid Glass 和 AVPlayer。连接 QQ 音乐时可以使用 QQ 授权、二维码或手机号，具体验证步骤由 QQ 决定。播放页在封面下显示当前句和下一句，展开歌词后可浏览全文并点选跳转。两端共享 QQ 音乐接口和本地资料库的 Rust 代码，各自在设备钥匙串中保存登录凭据。

下图来自使用测试数据的 iPhone 模拟器。

| 正在播放 | 同步歌词 |
| :---: | :---: |
| <img src="docs/screenshots/iphone-player.jpg" width="290" alt="iPhone 正在播放页，封面下有两句歌词和播放控制"> | <img src="docs/screenshots/iphone-lyrics.jpg" width="290" alt="iPhone 同步歌词页，当前句逐字高亮"> |

## 开发

桌面开发需要 macOS 12.3+、Node.js 22.12+、Rust 1.90+ 和 Xcode Command Line Tools。当前发布的 macOS 安装包适用于 Apple Silicon。

```sh
npm ci
npm run mac:dev
```

独立 HTML 演示：

```sh
npm run demo
# 打开 http://127.0.0.1:4173/demo.html
```

网页中的线上目录和统一搜索读取 QQ 公开资料；个人歌单、播放、歌词及收藏写入是演示交互。账户登录、真实播放、全局快捷键和更新安装需要桌面应用。运行时无需 Node.js 服务。

## 构建与发布

本地开发构建：

```sh
npm run mac:build:unsigned
```

发布构建需要与应用公钥匹配的更新签名私钥：

```sh
# 可以提供密钥文件路径，也可以通过受保护的环境变量提供密钥内容
export TAURI_SIGNING_PRIVATE_KEY=/path/to/signing.key
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD=''
npm run mac:build
npm run release:manifest
```

未设置变量时，构建脚本查找 `~/.config/listener/updates/signing.key`。私钥不在仓库中。构建产物：

- `src-tauri/target/release/bundle/macos/Listener.app`
- 同目录下的 `Listener.app.tar.gz`、`.sig` 和 `latest.json`
- `src-tauri/target/release/bundle/dmg/Listener_版本_aarch64.dmg` 及 SHA-256 文件

将 macOS 更新包、签名、清单、DMG 和 iPhone IPA 上传到同一个 `v版本` GitHub Release。macOS 客户端从最新正式 Release 读取清单，下载后校验签名及签名绑定的版本。构建架构改变时需给清单脚本传入正确架构，并通过 `LISTENER_BUNDLE_DIR` 指定对应产物目录。

DMG 由 `hdiutil` 创建和验证，避免构建期间调用 Finder。当前应用为本地 ad-hoc 签名，尚未做 Apple Developer ID 公证；更新包签名与 Apple 公证是两件不同的事。

本地验证命令也收录在 [GitHub Actions 检查模板](docs/ci/check.yml) 中。要启用自动检查，将模板复制到 `.github/workflows/check.yml`。通过 HTTPS 使用 GitHub OAuth 推送工作流变更时，授权须包含 `workflow` 权限。

## 原生 iPhone 项目

[ListenerNative.xcodeproj](ios/ListenerNative.xcodeproj) 是独立的 SwiftUI 项目，使用系统 Liquid Glass 标签栏、迷你播放器和 AVPlayer。Xcode 的 **Build Rust Core** 阶段构建 `crates/listener-ios-ffi` 静态库并链接 `listener-core`，复用 QQ 音乐接口、系统钥匙串和 SQLite 资料库。QQ 自己提供的授权及安全验证页面仍由系统浏览组件显示。

```sh
rustup target add aarch64-apple-ios
npm run ios:build
```

真机包输出到 `src-tauri/target/aarch64-apple-ios/release/ios-native/Listener_版本_iOS_Native.ipa`。它沿用原 iPhone 版的应用标识，使用同一签名安装时可继续使用原数据。可用 iLoader 签名安装，也可以在 Xcode 的 ListenerNative target 中选择自己的开发团队运行。

构建需要完整 Xcode 和 iOS 26 或更新的 SDK，最低部署版本为 iOS 26.0。连接并解锁 iPhone，在本机 [iLoader](https://iloader.app/) 选择设备和 **Import IPA**，导入安装包后签名安装。

模拟器构建需要 `rustup target add aarch64-apple-ios-sim`，然后运行 `npm run ios:build -- --simulator --debug`。模拟器的 App 和账户数据与真机分开。

## 操作

| 操作 | 快捷键 |
|---|---|
| 播放 / 暂停 | 空格 |
| 前后跳转 5 秒 | ← / → |
| 展开 / 关闭歌词 | L |
| 聚焦顶部搜索框 | ⌘F |
| 打开快速跳转面板 | ⌘K |
| 打开 / 收起队列 | Q |
| 打开设置 | ⌘, |
| 全局播放 / 暂停 | ⌃⌥空格 |
| 全局上一首 / 下一首 | ⌃⌥← / ⌃⌥→ |
| 全局显示主窗口 | ⌃⌥M |

全局快捷键可在设置中修改。默认关窗后继续播放，通过菜单栏或 Dock 打开主窗口；⌘Q 完全退出。歌词正偏移使歌词提前，负偏移使歌词延后。恢复播放不会自动开始，也不会复用有期限的旧音源地址。

## 结构与验证

`src` 包含 Vue 界面、Pinia 状态、歌词 Worker 和独立演示。`ios` 包含原生 SwiftUI 项目。`crates/listener-core` 包含两端共享的 QQ 音乐接入、登录、SQLite、下载、缓存和歌词处理。`crates/listener-ios-ffi` 为 SwiftUI 提供 C 接口。`src-tauri` 负责桌面命令、窗口和更新。歌词读取实时音频时钟，迷你窗口和桌面歌词共用主窗口的音频状态。

```sh
npm test
npm run build
npm run build:demo
cargo test --workspace --lib
cargo clippy --workspace --all-targets -- -D warnings
```

QQ 接口错误、会话失效和权益不足会明确显示，不以演示数据代替。会员/地区、登录到期续期与云端写入的所有组合仍需对应账户验收。较旧 macOS 的音频、材质和全局快捷键需要对应设备验证。下载不提供断点续传。

## 许可

AGPL-3.0-only，与 [AMLL](https://github.com/Steve-xmh/applemusic-like-lyrics) 一致。字体和其他依赖说明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

协议接入参考 [QQMusicApi](https://github.com/l-1124/QQMusicApi) 和 QQ 音乐实际响应，写请求格式参考 [qmweb-sign](https://github.com/jixunmoe/qmweb-sign)。框架能力见 [Tauri Updater](https://v2.tauri.app/plugin/updater/)、[系统托盘](https://v2.tauri.app/learn/system-tray/) 和 [全局快捷键](https://v2.tauri.app/plugin/global-shortcut/)。

开发小记：本项目的界面设计和代码开发有大量 AI 参与，测试和文档整理也有 AI 协助。
