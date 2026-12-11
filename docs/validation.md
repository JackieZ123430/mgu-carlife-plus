# 验证记录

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
