# MGU CarLife+

[English](README.en.md)

> **本项目不支持任何形式的商业售卖。** 包括出售或转售安装包、收费发放及捆绑销售。

在 BMW iDrive 7 的 MGU P18 上运行百度 CarLife+ 无线投屏。打开车机的「应用程序 → 已安装的应用程序 → 百度 CarLife（无线）」，选择实际发现的手机。车机使用现有 CarLife 接收服务处理投屏、原车音频和仪表转向引导。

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

| 项目 | 验证状态 |
| --- | --- |
| 车机和固件 | BMW MGU iDrive 7，P18，`P18_23w44.2-1-3` |
| 0.3.0 车机应用 | 已在 P18 安装，入口显示在「已安装的应用程序」。应用权限下可读取真实接收服务状态 |
| 三星 S23 Ultra 无线投屏 | 已在 0.3.0 的新入口发现并选择真机，P18 实测出画 |
| 上车自动连接 | 接收器基线在原车蓝牙已配对时曾开机自动出画，也有 Wi‑Fi Direct 等待手机地址超时的记录 |
| 原车音频 | 接收器基线已实测歌曲信息、静音暂停和解除静音后续播 |
| 仪表导航 | 接收器基线已实测转向箭头、距离变化和结束导航清除 |
| 实体 HUD、独立地图第二屏 | 实体 HUD 待实测，独立地图第二屏尚未实现 |

首次连接使用原车蓝牙配对。投屏数据走 CarLife 无线链路，蓝牙配对用于连接流程。

## 安装

### 准备车机

- 车机为上表的 P18 固件，且原厂百度 CarLife 已启用。
- 车机已部署 P18 无线接收器和 0.3.0 应用接入。应用通过车机本地 Unix 套接字连接接收器。已有接收器的更新、检查和恢复路径见 [P18 接收器接入](docs/receiver.md)。
- MGU Store 及其安装后端可用。应用包使用车机提供的 BMW OAP SDK。若车机报告缺少可用 SDK，使用车机自己的 SDK 完成组装后再安装。

### 在 MGU Store 添加源

1. 打开 MGU Store 的「设置 → 添加来源」，输入 `JackieZ123430/mgu-carlife-plus`。
2. 频道选 **Releases**，刷新商店，安装「百度 CarLife（无线）」。
3. 回到 iDrive 的「应用程序 → 已安装的应用程序」，打开「百度 CarLife（无线）」。在手机打开 CarLife+ 后，选择识别到的设备。

商店目录和应用包见 [Releases](https://github.com/JackieZ123430/mgu-carlife-plus/releases)。来源配置见 [MGU Store 官方文档](https://github.com/robertnisipeanu/mgu-store#sources)。

### USB 安装与卸载

把 Release 中的 `jackiez_carlife_review@0.3.1.tgz` 放到 U 盘根目录的 `oap/`，从 MGU Store 的「USB」页安装。也可解压构建生成的 USB ZIP，保留其中的 `oap/` 目录。包 ID 沿用台架早期版本，用于原位升级。车机显示名为「百度 CarLife（无线）」。

车机应用可在 MGU Store 的已安装列表卸载。接收器接入的恢复见 [恢复原入口](docs/receiver.md#恢复原入口)。

## 从源码构建

应用包生成器读入 [idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) 的 `kit/`，使用其 OAP 平台接口清单和权限元数据。构建需要 Python 3。终端示例使用 Git Bash 或其他 POSIX shell。

```sh
git clone https://github.com/cauliflowermossgrape/idrive7-apps.git ../idrive7-apps
mkdir -p dist
python3 app/build.py --kit ../idrive7-apps/kit \
  --usb-zip dist/mgu-carlife-plus-0.3.1-usb.zip
```

原车音频和仪表桥可使用 Zig 生成 P18 的 Linux x86-64 库。接收器完整部署还依赖车机上的固件适配输入，见 [接收器依赖](docs/receiver.md#接收器依赖)。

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
| 安装时报 SDK 不可用 | 确认当前安装后端能使用目标车机自己的 OAP SDK |
| 应用显示无线连接不可用 | 检查 `carlife.service` 和接收服务套接字，见 [接收器检查](docs/receiver.md#安装后的检查) |
| 搜不到手机 | 在手机打开 CarLife+，检查 Wi‑Fi、蓝牙和原车配对状态 |

## 反馈与贡献

[报告问题或提出功能请求](https://github.com/JackieZ123430/mgu-carlife-plus/issues/new/choose) · [贡献指南](CONTRIBUTING.md) · [变更记录](CHANGELOG.md) · [安全问题反馈](SECURITY.md)

## 许可证与来源

本仓库目前未授予开源许可或商业售卖授权。

应用构建以 [idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) 的 OAP 平台元数据为输入，发布格式遵循 [MGU Store 的发布规范](https://github.com/robertnisipeanu/mgu-store/blob/main/docs/PUBLISHING.md)。BMW OAP SDK 和固件适配资源由匹配的车机环境提供。Release 的应用包未嵌入 SDK。
