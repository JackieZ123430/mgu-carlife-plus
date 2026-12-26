# 商店接收器安装

## 安装范围

支持 BMW MGU ID7、P18_23w44.2-1-3，原厂 CarLife 已启用，MGU Store 可正常使用。添加 JackieZ123430/mgu-carlife-plus 的 Releases 来源后，安装「百度 CarLife（无线）」；商店按 catalog.json 的 requires 自动安装 jackiez-carlife-receiver、MGU Python 及符合版本要求的部署工具。

接收器包含无线发现、连接、原生音视频及仪表桥、接口配置和激活/卸载脚本。它不依赖先前安装过小白增强或本项目旧接收器。首次蓝牙配对仍可能要求手机和中控确认系统提示。

## 安装失败定位

[03/22 G20 实车反馈](https://github.com/JackieZ123430/mgu-carlife-plus/issues/2) 中两个库的指纹前缀与 P18 一致，主程序不同。0.4.13 开始，若两个库完整匹配且主程序指纹不同，商店会显示 `unsupported executable`。重复安装同一版本无法消除该差异。

商店只显示接收器错误输出的最后一行。旧版的 `at startup (bootstrap_node.js:204:16)` 是通用调用栈，无法单独判定固件版本。

- `CL_FW` 表示原厂三个文件的组合与已验证版本不符。每项显示 SHA-256 的前 12 位、`missing` 或 `unreadable`。安装日志保留完整指纹。此阶段未写入接收器或重启服务。
- `CL_PAYLOAD`、`CL_PYTHON`、`CL_SDK` 分别指向安装包、Python 依赖和本车 SDK 提取阶段。
- `CL_STATE`、`CL_WRITE`、`CL_SERVICE`、`CL_RESTORE` 分别指向已有安装记录、写文件、服务重载或恢复阶段。

本地诊断脚本可单独在车机上运行 `node carlife-firmware.js`。它只读取原厂文件指纹、Node 版本、架构和依赖是否存在，不写文件，不发网络请求。提交兼容性报告时附完整系统版本和诊断输出即可，无需上传原厂文件或车辆识别码。

## 安装动作

1. 校验原车 /usr/bin/carlife、libCarLife.so、libCarLifeMedia.so 的匹配指纹。
2. 校验随包文件哈希，从车机本地 BMW 应用包提取 SDK；对已有隐私标记的匹配基线，另外核对 JS 内容指纹。SDK 只在本车生成，不上传或包含进公共安装包。
3. 保存被覆盖的旧接收器文件和服务覆盖配置。
4. 部署接收器，保留已有自动连接和配对设置；新安装写入默认 Wi-Fi Direct 配置。
5. 写入本项目的 carlife.service 覆盖配置并重载 CarLife 服务，安装应用后开放对应 UID 的本地套接字。

安装会打断当前 CarLife 会话。其他使用同一原厂 CarLife 播放器的实验投屏也会受影响。不要在投屏过程中安装或更新。

不会替换原厂可执行文件、库、BMW OAP SDK 或 text.db，不再需要 hmi.service 的 text.db 挂载。

## 卸载与恢复

在商店卸载应用；不再使用接收器时从商店卸载「CarLife 无线接收器」。接收器停用钩子恢复安装前的文件和 carlife.service 覆盖配置，并重载原服务。用户产生的连接设置保留。若其他工具在安装后修改了托管文件，卸载会在写入前报告冲突，避免覆盖其他改动。

## 检查

```sh
systemctl is-active carlife.service
ls -l /run/owner-carlife-app/control.sock
tail -n 20 /run/owner-carlife-wireless/menu.log
```

## 开发验证

```sh
python3 tools/build-release.py --kit ../idrive7-apps/kit --zig /path/to/zig
python3 receiver/tests/store-install.py --stage dist/receiver-fixture
node receiver/tests/session.test.js
```

隔离安装测试不等于实车投屏。实车记录须分别注明入口、手机连接、音频和仪表观察结果。
