# P18 接收器接入

0.3.0 应用包面向已经安装无线接收器的 P18。MGU Store 安装 OAP 应用。接收器升级使用现有的车机维护入口。

## 接收器依赖

- 固件 `P18_23w44.2-1-3`，原厂 CarLife 已启用。
- 已安装的接收器运行目录 `/var/opt/owner-carlife-native-menu/`，以及车机上的 MGU Python。
- 匹配的 `native-menu-config.json` 和 `carlife-audio-command.json`。[输入校验记录](../receiver/platform/p18-build-inputs.json) 列出原厂文件和适配输入的校验值。
- OAP 管理器已登记 `jackiez_carlife_review` 0.3.0。

本仓库提供接收器源码和应用包。全新车机还需要已匹配的接收器基线及其固件输入。台架更新前的旧运行脚本 SHA‑256 如下。

```text
3a4b834ce3e59e0a89328b99dc3cc3a3d117bc15d22d3ea3cc35279780287aad
```

## 更新已有接收器

1. 核对目标固件、接收器基线和 OAP 应用版本，在投屏空闲且车机维护事务结束时更新。
2. 保存原有的 `native-menu-runtime.js`，确认运行目录尚无 `app-socket.js`。
3. 从 [`receiver/src/`](../receiver/src/) 暂存新的 `native-menu-runtime.js` 和 `app-socket.js`，使用车机的 `/usr/bin/node --check` 检查两份文件。核对传输后的 SHA‑256，再原子替换到接收器目录，保持 `root:root` 和 `0644`。
4. 重载 `carlife.service`。新版接收器启动时注销原来注册的无线入口。OAP 应用入口由管理器注册到「已安装的应用程序」。

## 安装后的检查

```sh
systemctl is-active carlife.service
ls -ld /run/owner-carlife-app
ls -l /run/owner-carlife-app/control.sock
tail -n 20 /run/owner-carlife-wireless/menu.log
```

接收服务从 OAP 登记中读出应用 UID，并把套接字的访问范围限制到该应用组。验证时检查应用权限可以读取 `status`，其他应用 UID 被拒绝。打开车机应用后，列表显示接收器实际发现的设备。

## 恢复原入口

退出当前 CarLife 会话，原子恢复更新前保存的 `native-menu-runtime.js`，移除这次添加的 `app-socket.js`，再重载 `carlife.service`。用 MGU Store 的已安装列表卸载 0.3.0 应用。检查接收器日志与原来的无线入口。
