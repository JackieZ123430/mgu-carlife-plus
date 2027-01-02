# 商店接收器安装

## 安装范围

安装包包含 ID7 和 ID8 两套界面。ID7 台架使用 `P18_23w44.2-1-3`。另有一台 [03/22 的 G20](https://github.com/JackieZ123430/mgu-carlife-plus/issues/2#issuecomment-8134672475) 确认能连接、回连及播放音乐。安装器按本车原厂接口判断兼容性，ID8 仍需实机验证。原厂 CarLife 须已启用，MGU Store 须可正常使用。

在 MGU Store 添加 `JackieZ123430/mgu-carlife-plus`，选择 Releases。进入「应用」安装灰色 CL「百度 CarLife（无线）」，商店会自动安装蓝绿色信号图标的「CarLife 无线接收器（后台组件）」及所需依赖。安装完成后，退出商店，在「应用程序 → 已安装的应用程序」里点 CL。

仅装接收器时不会出现 CL，保留接收器并补装应用即可。工具的图标显示取决于商店版本及来源渠道。按名称和「应用」分类即可找到主程序。[安装图例](../README.md#安装)

接收器包含无线发现、连接、原生音视频及仪表桥、接口配置和激活/卸载脚本。它不依赖先前安装过小白增强或本项目旧接收器。首次蓝牙配对仍可能要求手机和中控确认系统提示。

## 安装失败定位

[03/22 G20 实车反馈](https://github.com/JackieZ123430/mgu-carlife-plus/issues/2) 中两个库的指纹前缀与 P18 一致，主程序不同。0.4.13 开始，当原厂两份库的完整 SHA-256 匹配同一配置、主程序版本不同时，安装器会核对 x86-64 ELF 格式、CarLife 依赖和 10 个原厂接口。截图中的短指纹不足以确认兼容。

- 与 [MGU Store](https://github.com/robertnisipeanu/mgu-store/blob/23fb7c28fb5717b02326ab0ed5beb3bf633917ff/deploy/unit/mgu-deploy.js#L659-L702) 一样，ID7 使用 oap-mainapp，ID8 使用 oap-mainapp21。两者并存时按 HmiMain3D 或 Hmi8 进程选择。
- `CL_HMI` 表示无法确定界面。 `CL_PLATFORM` 表示系统架构、原厂组件或 CarLife 服务账户不匹配。
- 新主程序或 ID8 的启动检查还要求接收器、音频和仪表接口就绪。失败时显示 `CL_BRIDGE` 并尝试恢复安装前的接收器及服务配置。

商店只显示接收器错误输出的最后一行。旧版的 `at startup (bootstrap_node.js:204:16)` 是通用调用栈，无法单独判定固件版本。

- `CL_FW` 表示原厂库不匹配、主程序接口不兼容或原厂文件缺失。每项显示 SHA-256 的前 12 位、`missing` 或 `unreadable`。安装日志保留完整指纹。此阶段未写入接收器或重启服务。
- `CL_PAYLOAD`、`CL_PYTHON`、`CL_SDK` 分别指向安装包、Python 依赖和本车 SDK 提取阶段。
- `CL_STATE`、`CL_WRITE`、`CL_SERVICE`、`CL_RESTORE` 分别指向已有安装记录、写文件、服务重载或恢复阶段。

若 `CL_STATE` 后面是 `Managed receiver file was modified`，安装器发现旧版文件曾被手动修改，已在写入前停止。保留安装记录和手机配置，先备份改动。仅当旧版安装记录中的摘要与对应版本原件一致时，才还原报错列出的文件并重试。版本不明时请附上报错和原版本号反馈，勿删除安装记录。

本地诊断脚本可单独在车机上运行 `node carlife-firmware.js`。它只读取原厂文件指纹、Node 版本、架构和依赖是否存在，不写文件，不发网络请求。提交兼容性报告时附完整系统版本和诊断输出即可，无需上传原厂文件或车辆识别码。

## 安装动作

1. 校验原车 /usr/bin/carlife、libCarLife.so、libCarLifeMedia.so 的匹配指纹。
2. 校验随包文件哈希，从车机本地 BMW 应用包提取 SDK；对已有隐私标记的匹配基线，另外核对 JS 内容指纹。SDK 只在本车生成，不上传或包含进公共安装包。
3. 保存被覆盖的旧接收器文件和服务覆盖配置。
4. 部署接收器，保留已有自动连接和配对设置；新安装写入默认 Wi-Fi Direct 配置。
5. 写入本项目的 carlife.service 覆盖配置并重载 CarLife 服务，安装应用后开放对应 UID 的本地套接字。

请停车并结束投屏后再安装或更新。更新会中断当前 CarLife 会话和使用同一原厂播放器的其他投屏，部分车机可能重启。

不会替换原厂可执行文件、库、BMW OAP SDK 或 text.db，不再需要 hmi.service 的 text.db 挂载。

## 卸载与恢复

在商店卸载应用；不再使用接收器时从商店卸载「CarLife 无线接收器（后台组件）」。接收器停用钩子恢复安装前的文件和 carlife.service 覆盖配置，并重载原服务。用户产生的连接设置保留。若其他工具在安装后修改了托管文件，卸载会在写入前报告冲突，避免覆盖其他改动。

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
