<h1 align="center">
  <img src="docs/images/mgu-carlife.svg" width="100%" alt="MGU CarLife+ · 宝马 iDrive 7 无线百度 CarLife+">
</h1>

<p align="center">
  <strong>宝马 iDrive 7 无线连接百度 CarLife+</strong><br>
  上车自动回连，中控看地图，仪表看转向。<br>
  按下原车静音键，手机音乐同步暂停。
</p>

<p align="center">
  <a href="#安装"><strong>快速安装</strong></a> ·
  <a href="#第一次连接">连接手机</a> ·
  <a href="#实机界面">实机界面</a> ·
  <a href="README.en.md">English</a>
</p>

<p align="center">
  <a href="docs/images/wireless-connection.png"><img src="docs/images/wireless-connection.png" width="372" alt="0.4.23 在 P18 上的双栏连接页，左侧显示附近设备与自动连接，右侧是手机插图"></a>
  <a href="docs/images/carlife-projection.png"><img src="docs/images/carlife-projection.png" width="372" alt="三星 S23 Ultra 无线连接后，宝马中控显示 CarLife 音乐播放页"></a>
  <br>
  <sub>P18 实机 · <a href="https://github.com/JackieZ123430/mgu-carlife-plus/releases/tag/v0.4.23">0.4.23 双栏连接页</a>与早期版本音乐投屏</sub>
</p>

> **免费开源** · [AGPLv3](LICENSE) · 作者不参与任何形式的商业售卖，也不提供付费激活或安装服务。

**[0.4.25 正式版](https://github.com/JackieZ123430/mgu-carlife-plus/releases/tag/v0.4.25)** · [U 盘完整包](https://github.com/JackieZ123430/mgu-carlife-plus/releases/download/v0.4.25/mgu-carlife-plus-0.4.25-usb.zip) · [车主实测](#功能与兼容性)

## 安装

**在 MGU Store 的「应用」里安装灰色 CL。** 商店会自动装好接收器，单装接收器不会出现车机入口。

| 图标 | 商店项目 | 操作 |
| :---: | --- | --- |
| <img src="carlife.png" width="52" alt="灰色 CL"> | **百度 CarLife（无线）** | **安装** |
| <img src="carlife-receiver.png" width="52" alt="蓝绿色无线信号"> | CarLife 无线接收器（后台组件） | 自动安装 |

请停车后操作。车机需已启用原厂百度 CarLife，并装好 [MGU Store](https://github.com/robertnisipeanu/mgu-store#sources)。安装或更新会中断投屏，部分车机会重启。

1. 打开 **MGU Store → 来源 → 添加来源**，输入下面这一行。已经添加过的直接打开该来源。

   ```text
   JackieZ123430/mgu-carlife-plus
   ```

2. 选择 **发布版本（Releases）**，刷新商店。在 **应用** 里找到 **百度 CarLife（无线）**，点「安装」或「更新」。
3. 在商店的「已安装」中确认应用和接收器都显示 **0.4.25**。若显示「等待重启」，按提示重启车机。

### 在车机上打开

退出商店，进入 **应用程序 → 已安装的应用程序 → 百度 CarLife（无线）**。点灰色 **CL**，看到「附近设备」就已打开。手机还没连接时也能看到入口。

<a href="docs/images/installed-apps.png"><img src="docs/images/installed-apps.png" width="760" alt="P18 已安装的应用程序列表中，灰色 CL 图标被橙色边框选中"></a>

**找不到 CL？** 若商店里只有「CarLife 无线接收器」，保留它，按第 2 步补装应用即可。当前版本只在「已安装的应用程序」里添加入口。[两项都装好仍没图标](#故障排查)

<details>
<summary>U 盘安装、HTTPS 来源与卸载</summary>

- **U 盘**　下载 [0.4.25 完整包](https://github.com/JackieZ123430/mgu-carlife-plus/releases/download/v0.4.25/mgu-carlife-plus-0.4.25-usb.zip)，解压到 U 盘根目录，保留 `mgu-repo/mgu-carlife-plus/`。离线安装前请先装好商店标准依赖。
- **HTTPS 来源**　复制[正式版目录](https://raw.githubusercontent.com/JackieZ123430/mgu-carlife-plus/main/catalog.json)的链接到商店。与上面的 GitHub 来源任选一种即可。
- **卸载**　先在商店卸载应用，再卸载「CarLife 无线接收器（后台组件）」。接收器会尝试恢复原车服务配置并保留连接设置。[卸载与恢复](docs/receiver.md#卸载与恢复)

</details>

## 第一次连接

1. **连 Wi-Fi**　手机连接车机热点，提示无法上网时保持连接。也可以让手机和车机连上同一个 Wi-Fi。
2. **打开手机端**　在安卓手机上启动百度 CarLife+，完成首次授权，进入「连接车机」页面并保持前台。若提示下载完整版，请到手机应用商店安装或更新。
3. **在车机选手机**　打开「应用程序 → 已安装的应用程序 → 百度 CarLife（无线）」。点选手机，等中控显示 CarLife 画面。第一次可能显示为「CarLife 手机」。

**[上车自动连接](docs/connection.md#上车自动连接)**　看到「关闭上车自动连接」就表示已经开启，不用再按。手机重新连回同一网络、CarLife+ 无线连接功能运行后，车机会尝试回连。

[手机名称](docs/connection.md#列表里的手机名称) · [两种热点接法](docs/connection.md#使用热点) · [断开与有线切换](docs/connection.md#断开和切换)

## 实机界面

[当前入口](#在车机上打开)在「已安装的应用程序」。支持的 iDrive 7 宽屏显示双栏，窄屏、尺寸未知的屏幕和 iDrive 8 使用原生列表。以下为 P18 实机截图，点图可放大。

<p align="center">
  <a href="docs/images/wireless-list.png"><img src="docs/images/wireless-list.png" width="372" alt="单栏设备列表显示正在搜索设备和上车自动连接开关"></a>
  <a href="docs/images/wireless-split.png"><img src="docs/images/wireless-split.png" width="372" alt="宽屏双栏左侧搜索附近设备，右侧显示手机插图"></a>
  <br>
  <sub>搜索设备 · 单栏列表与宽屏双栏</sub>
</p>

<p align="center">
  <a href="docs/images/phone-discovery.png"><img src="docs/images/phone-discovery.png" width="372" alt="首次发现设备时列表显示 CarLife 手机"></a>
  <a href="docs/images/connected-drive-device.png"><img src="docs/images/connected-drive-device.png" width="372" alt="再次发现手机时，附近设备显示记住的三星型号"></a>
  <br>
  <sub>选择手机 · 首次连接可见「CarLife 手机」，再次发现时显示机型</sub>
</p>

<p align="center">
  <a href="docs/images/wireless-guide.png"><img src="docs/images/wireless-guide.png" width="372" alt="车内使用说明介绍如何连接车机热点或共用 Wi-Fi"></a>
  <a href="docs/images/wireless-controls.png"><img src="docs/images/wireless-controls.png" width="372" alt="车内使用说明介绍如何取消连接、返回投屏和断开连接"></a>
  <br>
  <sub>车内使用说明 · 连接 Wi-Fi、返回投屏和断开连接</sub>
</p>

<details>
<summary>历史界面 · 早期互联驾驶菜单</summary>

这张图记录了早期菜单。当前版本的灰色 CL 入口只在[已安装的应用程序](#在车机上打开)里显示。

<a href="docs/images/connected-drive-menu.png"><img src="docs/images/connected-drive-menu.png" width="760" alt="早期互联驾驶菜单中的有线和无线 CarLife 入口"></a>

</details>

## 功能与兼容性

| 在车上 | 实际效果 |
| --- | --- |
| 听音乐 | 在原车媒体界面查看歌名、歌手、专辑和封面。按原车静音键暂停手机播放，解除静音后续播 |
| 开导航 | 仪表显示转向箭头和剩余距离，结束导航后自动清除。实体 HUD 尚未实测，暂不支持独立第二屏地图 |
| 换回有线 | 在无线应用里点「断开连接」，接上数据线，使用原车百度 CarLife 入口 |
| [识别手机](docs/connection.md#列表里的手机名称) | 首次出画后记住手机上报的品牌和型号，同名手机加序号。更换随机 Wi-Fi 地址后可能需要重新选择 |

**车主实测**　[G20 车主](https://github.com/JackieZ123430/mgu-carlife-plus/issues/2#issuecomment-8134672475)（03/22 系统，0.4.18）带着手机离车再返回，确认车机能自动回连。[vivo 用户](https://github.com/JackieZ123430/mgu-carlife-plus/issues/1#issuecomment-8221707503)反复切换有线和无线后仍能正常连接，回连后音乐也能出声。

**验证范围**　P18 台架在 0.4.24 上验证过入口消失、补装应用和打开双栏页面。0.4.25 沿用相同的车机界面、投屏、音频和回连代码。早期版本用三星 S23 Ultra 验证过投屏。手机名称记忆通过模拟回放，当前版本的新手机首次连接、断开后识别机型及 iDrive 8 实屏仍待实测。

[验证记录](docs/validation.md) · [固件兼容范围](docs/receiver.md#安装范围)

## 故障排查

<details>
<summary>应用和接收器都已安装，车机里仍然没有 CL 图标</summary>

在 MGU Store 的「已安装」里分别看「应用」和「主机工具」。确认两项都已完成安装、版本一致，并检查有没有「等待重启」或安装错误。旧版接收器名称中没有「后台组件」字样。

仍无入口时，请在[故障反馈](https://github.com/JackieZ123430/mgu-carlife-plus/issues/new?template=bug.yml)附上车机软件版本、商店「已安装」和车机「已安装的应用程序」两处的照片。有报错时请附最后一行。请遮住车架号、位置和设备地址。

</details>

<details>
<summary>搜不到手机，或者选中后一直在等画面</summary>

先用手机连车机热点，或让两端连同一个 Wi-Fi。**车机连手机热点**时，部分手机不会出现在列表里。手机端请打开 CarLife+ 的连接功能，只停在系统设置里可能搜不到。

重启车机后能搜到却连不上时，让手机重新加入车机热点，再从列表选一次。使用蓝牙引导直连时，首次配对需要在两端确认。[连接说明](docs/connection.md)

</details>

<details>
<summary>音乐进度在走，车里没有声音</summary>

打开原车媒体菜单，检查当前音源是否为「百度 CarLife 音乐」。手机连接车机热点时，音乐可以直接走 CarLife 通道。仍然无声时，请记录当前音源，以及调节音量时显示的是音乐还是语音。

</details>

<details>
<summary>商店找不到应用，安装失败，或提示无线连接不可用</summary>

核对来源拼写和更新渠道，刷新列表。检查商店的标准组件来源、安装后端以及应用和接收器版本。安装器会从车机本地提取所需 SDK。报错时请保留最后一行完整错误和车机固件版本。[安装错误对照](docs/receiver.md#安装失败定位) · [接收器检查](docs/receiver.md#检查)

</details>

## 反馈与贡献

**你的车也连上了吗？** [分享车型和实测结果](https://github.com/JackieZ123430/mgu-carlife-plus/issues/new?title=%5B%E9%80%82%E9%85%8D%E5%8F%8D%E9%A6%88%5D%20%E8%BD%A6%E5%9E%8B%20%2F%20%E8%BD%A6%E6%9C%BA%20%2F%20%E6%89%8B%E6%9C%BA&body=%E8%BD%A6%E5%9E%8B%E4%B8%8E%E8%BD%A6%E6%9C%BA%E8%BD%AF%E4%BB%B6%E7%89%88%E6%9C%AC%0A%0A%E6%89%8B%E6%9C%BA%E5%9E%8B%E5%8F%B7%E4%B8%8E%20CarLife%2B%20%E7%89%88%E6%9C%AC%0A%0A%E5%BA%94%E7%94%A8%E4%B8%8E%E6%8E%A5%E6%94%B6%E5%99%A8%E7%89%88%E6%9C%AC%0A%0A%E8%BF%9E%E6%8E%A5%E6%96%B9%E5%BC%8F%EF%BC%88%E6%89%8B%E6%9C%BA%E8%BF%9E%E8%BD%A6%E6%9C%BA%E7%83%AD%E7%82%B9%E3%80%81%E8%BD%A6%E6%9C%BA%E8%BF%9E%E6%89%8B%E6%9C%BA%E7%83%AD%E7%82%B9%E3%80%81%E5%85%B1%E5%90%8C%20Wi-Fi%20%E6%88%96%E7%9B%B4%E8%BF%9E%EF%BC%89%0A%0A%E5%AE%9E%E6%B5%8B%E7%BB%93%E6%9E%9C%EF%BC%88%E5%87%BA%E7%94%BB%E3%80%81%E5%A3%B0%E9%9F%B3%E3%80%81%E5%9B%9E%E8%BF%9E%E3%80%81%E4%BB%AA%E8%A1%A8%E8%BD%AC%E5%90%91%EF%BC%89%0A%0A%E6%88%AA%E5%9B%BE%E8%AF%B7%E9%81%AE%E4%BD%8F%E8%BD%A6%E6%9E%B6%E5%8F%B7%E3%80%81%E5%AE%9A%E4%BD%8D%E5%92%8C%E8%AE%BE%E5%A4%87%E5%9C%B0%E5%9D%80%E3%80%82)，让其他车主能查到相同配置。尤其欢迎不同年份的 ID7 和 ID8 反馈。喜欢这个项目，欢迎点个 Star。

请写明车型、车机软件版本、手机型号、应用与接收器版本和连接方式。使用热点时，请注明哪一端开的热点。截图请遮住车架号、位置和设备地址。

[报告故障](https://github.com/JackieZ123430/mgu-carlife-plus/issues/new?template=bug.yml) · [提出功能需求](https://github.com/JackieZ123430/mgu-carlife-plus/issues/new?template=feature.yml) · [贡献指南](CONTRIBUTING.md) · [变更记录](CHANGELOG.md) · [安全反馈](SECURITY.md)

## 从源码构建

<details>
<summary>开发环境、打包、回归测试与项目结构</summary>

准备 Python 3、Node.js、Zig 和 POSIX 终端。应用构建使用 [idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) 的 OAP 接口清单及权限元数据。

```sh
git clone https://github.com/cauliflowermossgrape/idrive7-apps.git ../idrive7-apps
mkdir -p dist
python3 tools/build-release.py --kit ../idrive7-apps/kit --zig /path/to/zig
python3 tools/check-store-build.py --release-dir dist
```

完整构建会把应用、接收器、商店目录和 U 盘包写入 `dist/`。单独构建应用或原生桥时，使用对应命令。

```sh
python3 app/build.py --kit ../idrive7-apps/kit --usb-zip dist/carlife-app-only.zip
zig cc -target x86_64-linux-gnu.2.24 -O2 -s -shared -fPIC \
  -Wall -Wextra -Werror receiver/native/factory-bridge.c \
  -o dist/factory-bridge.so -ldl -lpthread
```

**离线回归**

```sh
node receiver/tests/session.test.js
node receiver/tests/auto-reconnect.test.js
node receiver/tests/adaptive-panel.test.js
node receiver/tests/phone-list.test.js
python3 receiver/tests/store-install.py --stage receiver/prebuilt
python3 receiver/tests/verify-factory-audio.py --zig /path/to/zig
```

### 项目结构

| 路径 | 用途 |
| --- | --- |
| [app/](app/) | 车机入口、连接页面、接收器客户端和商店打包 |
| [receiver/src/](receiver/src/) | 手机发现、配对、Wi-Fi Direct、会话和回连 |
| [receiver/native/](receiver/native/) | 原车音频和仪表转向引导 |
| [receiver/platform/](receiver/platform/) | P18 服务配置和固件校验值 |
| [receiver/tests/](receiver/tests/) | 会话、音频和安装测试 |

</details>

## [Contributors](https://github.com/JackieZ123430/mgu-carlife-plus/graphs/contributors)

感谢 [@KayipCheung](https://github.com/KayipCheung) 在 [PR #3](https://github.com/JackieZ123430/mgu-carlife-plus/pull/3) 中贡献切歌时保留原车音频通道、受限重连和 Wi-Fi 回连方案，已在 0.4.17 合入。感谢持续提供实车记录的车友。

## 许可证与来源

从 0.4.24 起，项目默认采用 [AGPL-3.0-only](LICENSE)。涉及 [PR #3](https://github.com/JackieZ123430/mgu-carlife-plus/pull/3) 的三个接收器文件沿用 [GPL-3.0-only](LICENSES/GPL-3.0-only.txt)。具体文件和 MIT 声明见[许可说明](THIRD_PARTY_NOTICES.md)。此前发布的版本保留原许可。

[下载 0.4.25 对应源码](https://github.com/JackieZ123430/mgu-carlife-plus/archive/refs/tags/v0.4.25.zip) · [从源码构建](#从源码构建)

作者不提供付费服务。各项许可授予的权利不受此服务政策影响。本项目独立开发，与 BMW、百度及其关联公司无隶属或认证关系。

构建使用 [idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) 的平台元数据，遵循 [MGU Store 发布规范](https://github.com/robertnisipeanu/mgu-store/blob/main/docs/PUBLISHING.md)。原厂 SDK 和固件库由适配的车机提供，发行包不包含这些文件。仓库不包含车主数据、签名私钥或其他产品的授权后台。
