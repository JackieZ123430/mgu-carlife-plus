# MGU CarLife+

[English](README.en.md)

> **0.4.23 预发布版 · 双栏连接页和手机名称记忆**
>
> [下载测试版](https://github.com/JackieZ123430/mgu-carlife-plus/releases/tag/v0.4.23-rc.1) · [P18 验证记录](docs/validation.md) · [0.4.21 正式版](https://github.com/JackieZ123430/mgu-carlife-plus/releases/tag/v0.4.21)

## 连接方法

1. 手机和车机连接同一个 Wi-Fi。
2. 打开手机 CarLife+ 的连接车机功能。
3. 在车机打开「百度 CarLife（无线）」，选择手机。

若手机提示下载完整版，按提示从手机应用商店安装或更新。

[使用车机或手机热点](docs/connection.md#使用热点) · [上车自动连接](docs/connection.md#上车自动连接) · [断开和切换](docs/connection.md#断开和切换)

> **本项目免费提供，不提供商业销售、付费激活或付费安装支持。** 源码采用 GPL-3.0-only；分发和修改须遵守许可证。这项支持政策不限制许可证授予的商业分发权利。

在 BMW iDrive 7 的 MGU P18 上运行百度 CarLife+ 无线投屏。打开车机的「应用程序 → 已安装的应用程序 → 百度 CarLife（无线）」，选择实际发现的手机。车机使用现有 CarLife 接收服务处理投屏、原车音频和仪表转向引导。


## 实机截图

**P18 实机连接页（0.4.23）**

宽屏左侧显示设备和操作，右侧显示原厂手机图。窄屏、无法识别屏幕尺寸的车机和 iDrive 8 使用原生列表。首次出画后，车机会[记住手机上报的名称](docs/connection.md#列表里的手机名称)。

![P18 无线 CarLife 连接页，显示搜索状态、上车自动连接和使用说明](docs/images/wireless-connection.png)

**连接后出画**。此前接收器基线实测的 CarLife 音乐页。

![三星 S23 Ultra 连接后在 P18 中控显示的 CarLife 音乐页](docs/images/carlife-projection.png)

## 目录

- [功能与兼容性](#功能与兼容性)
- [安装](#安装)
- [从源码构建](#从源码构建)
- [项目结构](#项目结构)
- [故障排查](#故障排查)
- [反馈与贡献](#反馈与贡献)
- [许可证与来源](#许可证与来源)

## 功能与兼容性

[车主实测与台架记录](docs/validation.md) 分开列出了实车反馈、模拟测试和安装检查。

| 项目 | 验证状态 |
| --- | --- |
| ID7 | 台架固件 `P18_23w44.2-1-3`。另有一台 [03/22 的 G20](https://github.com/JackieZ123430/mgu-carlife-plus/issues/2#issuecomment-8134672475) 确认 0.4.18 能上车自动播放和离车后回连 |
| ID8 | 已验证安装包、界面配置和模拟安装回滚，实车投屏待验证 |
| 三星 S23 Ultra 无线投屏 | 已在 0.3.0 的新入口发现并选择真机，P18 实测出画 |
| 上车自动连接和有线切换 | [vivo 智能车载用户](https://github.com/JackieZ123430/mgu-carlife-plus/issues/1#issuecomment-8221707503) 确认自动连接后音乐正常出声，多次切换有线和无线均未再占用 |
| 原车音频 | 接收器基线已实测歌曲信息、静音暂停和解除静音后续播 |
| 仪表导航 | 接收器基线已实测转向箭头、距离变化和结束导航清除 |
| 实体 HUD、独立地图第二屏 | 实体 HUD 待实测，独立地图第二屏尚未实现 |

手机连接车机热点后，CarLife 可以直接传输画面和音乐，无需先切到蓝牙音频。使用蓝牙引导的 Wi-Fi Direct 时，首次配对请在手机和车机上确认。

## 安装

### 准备车机

- 车机已启用原厂百度 CarLife。ID7 / ID8 使用独立界面，接收器要求匹配的原厂库和接口，详见[安装范围](docs/receiver.md)。
- 无需预装本项目接收器。MGU Store 按目录依赖自动安装无线接收器及所需的 MGU Python。安装、卸载和恢复见 [接收器安装](docs/receiver.md)。
- MGU Store 及其安装后端、标准组件来源可用。接收器自动从匹配车机本地包提取应用所需的 SDK，不要求用户手工找 SDK。

### 在 MGU Store 添加源

**停车后再更新。** 更新期间投屏会中断，部分车机可能重启。

1. 在 MGU Store 的「来源」中选择 `JackieZ123430/mgu-carlife-plus`。第一次使用时先添加此来源。
2. 测试 0.4.23 时选 **分支（Branch）→ `release/0.4.23`**。刷新商店，确认「百度 CarLife（无线）」和「CarLife 无线接收器」都显示 **0.4.23**，再安装或更新。
3. 回到 iDrive 的「应用程序 → 已安装的应用程序」，打开「百度 CarLife（无线）」。在手机打开 CarLife+ 后，选择识别到的设备。

使用正式版时保留 **Releases** 频道。测试版也提供独立的 [HTTPS 目录](https://raw.githubusercontent.com/JackieZ123430/mgu-carlife-plus/v0.4.23-rc.1/catalog.json) 和 [U 盘安装包](https://github.com/JackieZ123430/mgu-carlife-plus/releases/download/v0.4.23-rc.1/mgu-carlife-plus-0.4.23-usb.zip)。

来源配置见 [MGU Store 官方文档](https://github.com/robertnisipeanu/mgu-store#sources)。

### USB 安装与卸载

将下载的 `mgu-carlife-plus-<版本号>-usb.zip` 解压到 U 盘根目录，保留 `mgu-repo/mgu-carlife-plus/`。包内包含应用和接收器。离线安装前，车机需已装好 MGU Store 的标准依赖。

在商店卸载应用；不再使用时再卸载「CarLife 无线接收器」，自动恢复安装前的服务配置，见 [卸载与恢复](docs/receiver.md#卸载与恢复)。

## 从源码构建

应用包生成器读入 [idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) 的 `kit/`，使用其 OAP 平台接口清单和权限元数据。构建需要 Python 3。终端示例使用 Git Bash 或其他 POSIX shell。

```sh
git clone https://github.com/cauliflowermossgrape/idrive7-apps.git ../idrive7-apps
mkdir -p dist
python3 app/build.py --kit ../idrive7-apps/kit \
  --usb-zip dist/carlife-app-only.zip
```

完整商店发行包由以下命令构建，包含应用、接收器和自动依赖目录。接收器安装前自动校验原厂库和主程序接口；不会携带或替换原厂 SDK、固件或界面数据库。

```sh
python3 tools/build-release.py --kit ../idrive7-apps/kit --zig /path/to/zig --rc 1
```

构建生成 `dist/catalog.json`，应用和接收器分别为独立 tgz。原生桥也可单独构建：

```sh
zig cc -target x86_64-linux-gnu.2.24 -O2 -s -shared -fPIC \
  -Wall -Wextra -Werror receiver/native/factory-bridge.c \
  -o dist/factory-bridge.so -ldl -lpthread
```

运行离线回归：

```sh
node receiver/tests/session.test.js
node receiver/tests/auto-reconnect.test.js
python3 receiver/tests/store-install.py --stage receiver/prebuilt
python3 receiver/tests/verify-factory-audio.py --zig /path/to/zig
```

## 项目结构

| 路径 | 用途 |
| --- | --- |
| [`app/`](app/) | OAP 入口、RHMI 页面、接收服务客户端和 MGU Store 应用包构建 |
| [`receiver/src/`](receiver/src/) | 手机发现、蓝牙配对、Wi‑Fi Direct、CarLife 会话、回连和接收服务端 |
| [`receiver/native/`](receiver/native/) | 与原车媒体及仪表转向引导对接的原生桥 |
| [`receiver/platform/`](receiver/platform/) | P18 服务配置示例及已验证固件输入的校验值 |
| [`receiver/tests/`](receiver/tests/) | 会话、静音和原车音频回归测试 |

## 故障排查

| 现象 | 检查项 |
| --- | --- |
| 商店看不到应用 | 核对来源地址和 Releases 频道，再刷新应用列表 |
| 安装时报本地 SDK 不可用 | 安装器自动提取本车 SDK；请附固件版本及完整安装错误，勿另行下载来源不明的 SDK |
| 应用显示无线连接不可用 | 确认应用与无线接收器已安装且版本一致，技术排查见[接收器检查](docs/receiver.md#检查) |
| 搜不到手机 | 确认两端连着同一 Wi-Fi，在手机 CarLife+ 里打开连接车机功能 |
| 车机重启后能搜到但连不上 | 让手机重新加入车机热点，在车机上重选一次手机，等到出画 |
| 拔线后仍提示有线占用 | 核对商店中应用和无线接收器版本，参考[断开和切换](docs/connection.md#断开和切换) |
| 进度在走却没声音 | 查看原车当前音源，选择「百度 CarLife 音乐」。已选中时无需先切收音机 |

## 反馈与贡献

[报告问题或提出功能请求](https://github.com/JackieZ123430/mgu-carlife-plus/issues/new/choose) · [贡献指南](CONTRIBUTING.md) · [变更记录](CHANGELOG.md) · [安全问题反馈](SECURITY.md)

## [Contributors](https://github.com/JackieZ123430/mgu-carlife-plus/graphs/contributors)

感谢 [@KayipCheung](https://github.com/KayipCheung) 在 [PR #3](https://github.com/JackieZ123430/mgu-carlife-plus/pull/3) 中贡献切歌时保留原车音频通道、受限重连和 Wi-Fi 回连方案。相关改动已移植到 0.4.17。

## 许可证与来源

本项目自行编写的源码采用 [GNU GPL v3.0 only](LICENSE)。第三方内容保留各自许可，见 [第三方声明](THIRD_PARTY_NOTICES.md)。本项目与 BMW、百度及其关联公司无隶属或认证关系。

公开范围包含车机应用、无线接收、自动回连、音频修复和仪表转向桥。这里不包含宝马原厂 SDK、固件库、客户数据、签名私钥或其他产品的授权后台。

商店发行目录把接收器列为应用的必装依赖，适配配置随接收器提供。已安装 MGU Store 的兼容车机无需另外复制接收器或手动准备适配 JSON。

应用构建以 [idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) 的 OAP 平台元数据为输入，发布格式遵循 [MGU Store 的发布规范](https://github.com/robertnisipeanu/mgu-store/blob/main/docs/PUBLISHING.md)。BMW OAP SDK 和固件适配资源由匹配的车机环境提供。Release 的应用包未嵌入 SDK。
