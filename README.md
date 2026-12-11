# MGU CarLife+

> **0.4.3 连接页修复预发布版**：新增取消与使用说明，修正已连接后重新打开的页面状态。安装包使用 MGU 支持的数字版本。详见 [预发布说明](https://github.com/JackieZ123430/mgu-carlife-plus/releases/tag/v0.4.3)。



## 首次连接与手机端入口

请先阅读 **[完整使用说明与连接排查](docs/connection.md)**。

- 三星集成版从「设置 → 已连接的设备 → 三星车联 → CarLife」进入连接功能；独立版打开官方 CarLife+ 的连接车机功能。
- 若提示“下载完整版本”，当前入口可能只是占位程序，按提示通过官方应用商店安装/更新对应完整版。已能正常启动连接的系统集成版无需重装独立版。
- 当前已验证的局域网方法需要手机与车机处于可互通的同一 Wi-Fi/热点。仅打开应用首页或仅配对蓝牙不足以确认无线服务已启动。
- 正常连接不需要 ADB、USB 调试或电脑；刷机后须重新核对应用授权、无线设置和蓝牙配对。

[English](README.en.md)

> **本项目免费提供，不提供商业销售、付费激活或付费安装支持。** 源码采用 GPL-3.0-only；分发和修改须遵守许可证。这项支持政策不限制许可证授予的商业分发权利。

在 BMW iDrive 7 的 MGU P18 上运行百度 CarLife+ 无线投屏。打开车机的「应用程序 → 已安装的应用程序 → 百度 CarLife（无线）」，选择实际发现的手机。车机使用现有 CarLife 接收服务处理投屏、原车音频和仪表转向引导。

> **连接前提（0.4.2）：** 当前有实测记录的基础路径是手机与车机处于可互通的同一 Wi-Fi／热点，且手机已实际启动 CarLife 无线连接。蓝牙配对成功不等于 Wi-Fi 已建链。“等待手机画面”存在已知的首帧等待超时缺失问题。详见 [连接条件与排查](docs/connection.md)。

## 实机截图

**打开无线 CarLife**。连接页显示 P18 发现的三星手机。

![P18 无线 CarLife 连接页，显示 CarLife 手机、上车自动连接和 BMW 蓝牙配对](docs/images/wireless-connection.png)

**连接后出画**。中控已进入 CarLife 音乐页。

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

[版本验证记录](docs/validation.md)：安装、后台接口与实际投屏分别记录。

| 项目 | 验证状态 |
| --- | --- |
| 车机和固件 | BMW MGU iDrive 7，P18，`P18_23w44.2-1-3` |
| 0.3.0 车机应用 | 已在 P18 安装，入口显示在「已安装的应用程序」。应用权限下可读取真实接收服务状态 |
| 三星 S23 Ultra 无线投屏 | 已在 0.3.0 的新入口发现并选择真机，P18 实测出画 |
| 上车自动连接 | 接收器基线在原车蓝牙已配对时曾开机自动出画，也有 Wi‑Fi Direct 等待手机地址超时的记录 |
| 原车音频 | 接收器基线已实测歌曲信息、静音暂停和解除静音后续播 |
| 仪表导航 | 接收器基线已实测转向箭头、距离变化和结束导航清除 |
| 实体 HUD、独立地图第二屏 | 实体 HUD 待实测，独立地图第二屏尚未实现 |

投屏数据走 CarLife 无线链路。原车蓝牙用于自动回连与原车蓝牙联动，首次系统配对提示仍需确认；配对状态不能代替 Wi-Fi 和视频链路状态。

## 安装

### 准备车机

- 车机为上表的 P18 固件，且原厂百度 CarLife 已启用。
- 无需预装本项目接收器。MGU Store 按目录依赖自动安装无线接收器及所需的 MGU Python。安装、卸载和恢复见 [接收器安装](docs/receiver.md)。
- MGU Store 及其安装后端、标准组件来源可用。接收器自动从匹配车机本地包提取应用所需的 SDK，不要求用户手工找 SDK。

### 在 MGU Store 添加源

1. 打开 MGU Store 的「设置 → 添加来源」，输入 `JackieZ123430/mgu-carlife-plus`。
2. 频道选 **Releases** 或 **main**，刷新商店，安装「百度 CarLife（无线）」。仓库根目录的 `mgu-repo.json` 支持分支安装，`catalog.json` 提供完整依赖目录。
3. 回到 iDrive 的「应用程序 → 已安装的应用程序」，打开「百度 CarLife（无线）」。在手机打开 CarLife+ 后，选择识别到的设备。

商店目录和应用包见 [Releases](https://github.com/JackieZ123430/mgu-carlife-plus/releases)。也可添加 HTTPS 来源：`https://raw.githubusercontent.com/JackieZ123430/mgu-carlife-plus/main/catalog.json`。

来源配置见 [MGU Store 官方文档](https://github.com/robertnisipeanu/mgu-store#sources)。

### USB 安装与卸载

解压 Release 的 `mgu-carlife-plus-0.4.2-usb.zip` 到 U 盘根目录，保留 `mgu-repo/mgu-carlife-plus/`。目录同时包含应用、接收器和依赖关系；离线使用时，MGU Store 的标准依赖需已安装。

在商店卸载应用；不再使用时再卸载「CarLife 无线接收器」，自动恢复安装前的服务配置，见 [卸载与恢复](docs/receiver.md#卸载与恢复)。

## 从源码构建

应用包生成器读入 [idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) 的 `kit/`，使用其 OAP 平台接口清单和权限元数据。构建需要 Python 3。终端示例使用 Git Bash 或其他 POSIX shell。

```sh
git clone https://github.com/cauliflowermossgrape/idrive7-apps.git ../idrive7-apps
mkdir -p dist
python3 app/build.py --kit ../idrive7-apps/kit \
  --usb-zip dist/mgu-carlife-plus-0.4.2-usb.zip
```

完整商店发行包由以下命令构建，包含应用、接收器和自动依赖目录。接收器仅支持已列出的 P18 原厂 CarLife 指纹，安装前自动校验；不会携带或替换原厂 SDK、固件或界面数据库。

```sh
python3 tools/build-release.py --kit ../idrive7-apps/kit --zig /path/to/zig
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
| 应用显示无线连接不可用 | 检查 `carlife.service` 和接收服务套接字，见 [接收器检查](docs/receiver.md#安装后的检查) |
| 搜不到手机 | 在手机打开 CarLife+，检查 Wi‑Fi、蓝牙和原车配对状态 |

## 反馈与贡献

[报告问题或提出功能请求](https://github.com/JackieZ123430/mgu-carlife-plus/issues/new/choose) · [贡献指南](CONTRIBUTING.md) · [变更记录](CHANGELOG.md) · [安全问题反馈](SECURITY.md)

## 许可证与来源

本项目自行编写的源码采用 [GNU GPL v3.0 only](LICENSE)。第三方内容保留各自许可，见 [第三方声明](THIRD_PARTY_NOTICES.md)。本项目与 BMW、百度及其关联公司无隶属或认证关系。

公开范围包含车机应用、无线接收、自动回连、音频修复和仪表转向桥。这里不包含宝马原厂 SDK、固件库、客户数据、签名私钥或其他产品的授权后台。

商店发行目录把接收器列为应用的必装依赖，适配配置随接收器提供。已安装 MGU Store 的兼容车机无需另外复制接收器或手动准备适配 JSON。

应用构建以 [idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) 的 OAP 平台元数据为输入，发布格式遵循 [MGU Store 的发布规范](https://github.com/robertnisipeanu/mgu-store/blob/main/docs/PUBLISHING.md)。BMW OAP SDK 和固件适配资源由匹配的车机环境提供。Release 的应用包未嵌入 SDK。
