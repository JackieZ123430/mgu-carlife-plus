# 验证记录

## 车主实测

| 反馈日期 | 车辆或手机 | 车主确认的结果 |
| --- | --- | --- |
| 2026-12-30 | vivo 智能车载 | [更新后多次切换有线和无线，未再出现占用。上车自动连接后音乐正常出声](https://github.com/JackieZ123430/mgu-carlife-plus/issues/1#issuecomment-8221707503) |
| 2026-12-28 | G20，ID7，03/22 | [0.4.18 上车自动播放，带手机离车后再返回也能自动回连](https://github.com/JackieZ123430/mgu-carlife-plus/issues/2#issuecomment-8134672475) |

第一位车主在 [0.4.21 发布后](https://github.com/JackieZ123430/mgu-carlife-plus/issues/1#issuecomment-8182293079)反馈了复测结果，未注明两个组件的具体版本或热点方向。第二位车主还[确认了安装和无线连接](https://github.com/JackieZ123430/mgu-carlife-plus/issues/2#issuecomment-8086853913)。以上结果仅覆盖各自的车辆和手机组合。ID8 目前只有安装与界面配置测试记录。

## 0.4.25 · 商店图标与安装入口（2027-01-02）

- 商店清单检查覆盖两种图标、文件摘要、应用与接收器的依赖方向、源代码渠道的名称和简介、U 盘文件以及安装后的 CL 入口。源码渠道如未显示工具图标，仍可按「后台组件」识别接收器。
- 21 项本机测试通过，包含 ID7 和 ID8 的隔离安装、从 0.4.24 升级和卸载测试。自动连接、Wi-Fi Direct 和手机名称设置保持不变。
- 与 0.4.24 正式包逐文件比较。应用包仅三个清单中的版本号变化，接收器包仅 component.json 中的版本、名称和简介变化。23 个运行文件、车机图标和布局均相同。
- 实机对照使用 0.4.24，未在 ID8 实屏验证。

## 0.4.24 · 许可与安装包（2026-12-30）

- 与 0.4.23 正式包逐项比对。应用脚本、ID7 和 ID8 布局及全部 23 个接收器运行文件完全一致。安装脚本仅变更 SPDX 许可注释。
- 应用包与接收器包都包含 AGPLv3 和第三方声明。接收器另附原 GPLv3 全文。检查了商店源码构建产物与正式包的一致性。
- 21 项本机检查通过。在隔离环境中分别模拟 ID7、ID8 从 0.4.23 升级至 0.4.24 后卸载，自动连接、Wi-Fi Direct 和手机名称设置均保留。
- 2027-01-02 在 P18 上从 0.4.23 升级至 0.4.24，CL 入口正常。仅保留接收器时入口消失，补装前台应用后可从「已安装的应用程序」再次打开双栏连接页。安装使用 MGU Store 的部署工具，未通过商店界面操作。

## 0.4.23 · 双栏连接页和手机名称（2026-12-30）

在 `P18_23w44.2-1-3` 上更新应用和接收器，保留原有的自动连接、无线配置和两条手机名称记录。车机端核对了 27 个接收器文件和 12 项应用资源。

| 验证方式 | 结果 |
| --- | --- |
| P18 中控实屏，1920 × 720 | 从「已安装的应用程序」打开 CL，左侧有提示、附近设备、搜索状态和两个可用按钮，右侧显示原车手机图。逐页打开三页说明，返回连接页后从同一入口再次打开，[双栏正常显示](images/wireless-connection.png) |
| P18 已装程序，隔离回放 | 读取原有两条名称记录。分别模拟单台手机和两台同时出现，按钮名称均与记录匹配，搜索文字隐藏，使用说明保留。没有修改真实发现列表或名称文件 |
| P18 上的模拟界面测试 | 在车机 Node 8.16.2 上运行 12 个界面场景和 48 组手机列表用例。覆盖分辨率变化、原车插图不可用、长名称、重名、列表缩短和过期选择 |
| 安装与回归 | 正式发布前本机 21 项检查通过，包括原车音频、USB 切换、热点、模拟安装和三组 Node 8 界面回归。ID7、ID8 在沙箱中从 0.4.21 升级，随后卸载。自动连接、Wi-Fi Direct 和手机名称设置保持不变 |
| 正式版与 RC1 | 应用、接收器、图标和 U 盘包逐字节一致。在线目录中两个包的下载地址已切换到正式标签。此前已安装 RC1 的车主无需重装 |

本次没有在线测试手机。新手机首次出画、断开后再次被发现的流程用协议回放验证。ID8 和其他尺寸的屏幕尚无本版实屏记录。

## 0.4.21 · 冷启动音乐与车机热点（2026-12-29）

测试使用 P18 的 Linux 内核、Node 8.16.2 和项目接收器。车机和模拟手机各自在独立网络命名空间中运行。中控菜单、手机投屏消息和原车播放器接口由测试程序模拟，没有重载车机服务。

| 场景 | 观察结果 |
| --- | --- |
| 手机持续发出发现广播，未响应地址解析 | 旧版首条 TCP 连接超时，0/7。新版在同样条件下完成 7/7，初次没有记录和已存在未解析记录两种情况都通过 |
| 手机正常响应或与选择记录不符 | 正常连接 7/7。发现地址冲突时在连接前停止，没有覆盖已有记录 |
| 原车已选 CarLife 音乐，未连接蓝牙音频 | 复现原厂状态 4、接收器未接管、0/6350 转发。修复后前排音源核对通过，手动连接和自动回连都恢复转发，没有切换音源 |
| 自动回连并连续播放 215.6 秒，中途模拟一次切歌 | 10,382 个模拟 PCM 数据包中转发 10,381 个。首包在确认音源前丢弃，切歌后丢弃计数未增加，控制指令拒绝数为 0 |
| 有线切换与安装 | P18 通过 20 轮模拟切换、应用和接收器安装检查。ID7 / ID8 沙箱通过升级、回滚及设置保留测试 |

本次台架测试覆盖协议连接、身份确认和数据转发。车内出声的反馈单独记在上表，热点地址解析故障的实车复测仍待补充。

## 0.4.12 预发布

- [#1](https://github.com/JackieZ123430/mgu-carlife-plus/issues/1) 在默认直连配置下复现了手选成功却没记住热点手机的问题。Node 8.17 和 Node 24 的回归覆盖首帧确认、换 IP、设备身份冲突、手动断开、车辆休眠和接收器持续运行两种回连情况，以及其他投屏占用时的处理。手机广播、邻居表和 HMI 使用模拟输入。[车主随后确认 vivo 可以自动回连](https://github.com/JackieZ123430/mgu-carlife-plus/issues/1#issuecomment-7982129897)。
- [#2](https://github.com/JackieZ123430/mgu-carlife-plus/issues/2) 在 Node 8.17 中，旧安装器遇到原厂文件不匹配或缺少 Python，错误末行均为 `at startup (bootstrap_node.js:204:16)`。新版分别显示 `CL_FW` 和 `CL_PYTHON`。03/22 车机的后续兼容性检测见[安装范围](receiver.md#安装范围)。
- 隔离文件系统中验证 0.4.11 升级到 0.4.12、卸载恢复和保留设置。该测试使用本地 SDK 替身，未重启实车服务。商店源码构建和发行包一致性由 `tools/check-store-build.py` 检查。

## 0.4.11 预发布（2026-12-12）

- 已复现 0.4.10 提交的 main／Tags 来源构建失败：MGU Store 从 app/package.json 读取 0.4.2，构建器却输出 jackiez_carlife_review@0.4.10.tgz，与商店预期文件名不符。
- 应用清单与接收器统一为 0.4.11。构建器直接读取应用清单版本，发布前校验根目录清单和依赖版本。
- tools/check-store-build.py 按商店的脚本应用清单优先级读取版本，并运行实际分支构建：只生成预期的一个 tgz，包内版本正确，与发行附件字节一致；错误版本请求在写产物前拒绝。
- 此检查加入 GitHub CI；修复不改变 0.4.10 的连接及音视频逻辑，热点设备发现仍属于已知限制。

English: This fixes the source-install version mismatch (manifest 0.4.2 versus build output 0.4.10). Store manifest and artifact contract checks now run in CI. Existing hotspot discovery limitations are unchanged.

## 0.4.10 预发布（2026-12-11）

- 恢复首个公开版布局，保留使用说明、连接中取消和连接后断开；搜索页不显示取消。相同布局已随 0.4.9 安装到 P18，并读回确认与首个公开版布局一致。
- 接收器按实际 wlan_bridge 地址、掩码和选定手机配置短时出站规则，不写死车辆网段。包内与车机实际安装的热点修复文件 SHA-256 一致。
- 普通版 CarLife+ 8.9.7 定向连接诊断：普通 Wi-Fi 原接收器收到 61 帧，Protobuf 修正版收到 59 帧；手机连接车机热点收到 56 帧；车机连接手机热点收到 58 帧，均为 0 丢帧。
- 上述热点数据通过实际手机地址的隔离诊断取得，不能当作应用设备列表连接验收；本轮未复验扬声器、音乐和实体仪表。
- 修正车机信息字段 24 的 Protobuf 标签编码。手机原有的三次解析异常在修正版诊断中消失，真实 TCP 握手回归新增完整消息字节断言。
- 两种热点下设备发现仍不稳定，网络切换会短暂保留旧条目。普通权限诊断广播能到达车机；CarLife 广播没有稳定到达的内部条件仍未确定，未声明发现问题已修好。
- 较早使用三星定制版 8.6.6 的首帧超时结果不能代表当前普通版 8.9.7；0.4.7 下文无画面的样本属于前者。
- 0.4.10 包含本次诊断使用的协议编码修正；整个 0.4.10 包尚未通过新一轮真实应用管理器安装和完整用户连接流程验收，发布为预发布版。
- 发布前离线核验覆盖 SDK 启动、首帧超时、连接取消、动态热点规则、音乐及导航协议，以及隔离安装、升级、设置保留和恢复。

English: These hotspot video counts come from address-directed bench diagnostics, not acceptance of the complete device-list connection flow. Discovery remains unreliable. The full 0.4.10 package is a prerelease.

## 0.4.2（2026-12-11）

- 修复独立 SDK 原厂原生模块搜索路径、Joynr 默认初始化和异步入口接口调用。
- P18 经原车应用管理器更新到 0.4.2；用户实际点击后确认「现在可以打开了」。
- 仓库根目录增加 main 分支来源清单、HTTPS 目录和应用元数据；分支离线构建的应用与发行应用内容一致。
- 同步/异步 SDK 启动回归、隔离安装/恢复及无线会话回归通过。
- 本轮入口打开验收通过，未把它等同于新一轮手机投屏、音频与仪表全部复验。

## 0.4.0（2026-12-11）

- 本机：无线会话回归通过；原生音频调度回归通过。
- 隔离文件系统：全新安装、重复安装、用户设置保留、旧版本恢复、文件冲突拒绝和固件指纹拒绝通过。
- P18_23w44.2-1-3：通过真实 MGU Store 部署后端的 check 和 install，接收器及应用均安装成功。
- SDK 由安装钩子从本车包自动生成；接收器服务 active；应用 UID 访问真实接收器 status 返回 ok=true。
- 0.4.0 安装后的本轮状态为搜索手机，未取得新一轮手机出画和实体仪表验收。因此不把安装成功等同于本版本完整实车功能通过。

## 历史接收器基线

三星无线投屏、歌曲信息、静音暂停/解除静音续播、实体仪表转向箭头、距离变化与结束清除有此前台架观察。台架没有实体 HUD；独立地图第二屏未实现。自动连接有成功和 Wi-Fi Direct 超时记录，未覆盖所有首次连接组合。

## 0.4.7 hotspot transport and UI

- Phone joined the P18 hotspot and obtained a DHCP address. Root could connect to the phone control port while the worker UID timed out.
- A dynamically scoped egress lease changed the worker-UID control connection from TIMEOUT to OPEN. The helper exited successfully and owned rule count returned from one to zero.
- A subsequent run of the actual transport worker reported all seven TCP channels ready, then the phone reset the connection. This verifies the network-stage fix, not successful projection. No video frames were accepted in that sample.
- Phone-hotspot testing through the supported uplink API obtained an IPv4 address in approximately four seconds. That sample did not produce a discovered CarLife device; this separate discovery issue is not claimed fixed.
- The working single-column UI is retained. Search has no standalone Cancel button; connecting/connected sessions expose Cancel connection. A three-line guide is shown below the controls.
- Offline regressions cover dynamic hotspot subnets, self/off-link rejection, lease teardown, cancellation before worker startup, existing LAN/P2P paths, app startup, audio/navigation, first-frame deadlines and isolated installation/removal.
- Supported firmware baseline remains P18_23w44.2-1-3 with factory CarLife enabled. No claim of all MGU firmware or all phones.
