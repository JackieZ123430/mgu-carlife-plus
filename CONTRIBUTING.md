# 参与贡献

## 反馈问题

用 [Issue 模板](https://github.com/JackieZ123430/mgu-carlife-plus/issues/new/choose) 提交故障或功能请求。连接或显示问题请记录实际用到的固件与手机型号，附上最短复现步骤。

## 贡献许可

本项目从 0.4.24 起默认采用 [AGPL-3.0-only](LICENSE)。[许可声明](THIRD_PARTY_NOTICES.md)中列明的三个接收器文件沿用 GPL-3.0-only。提交改动时请遵循对应文件的许可，并保留作者署名。引入第三方内容请注明来源和许可。

## 提交改动

从 `main` 创建分支。界面改动位于 `app/`，无线接收、音频和仪表转向引导相关改动位于 `receiver/`。在 Pull Request 里写清改动和验证结果。涉及车机更新时，请说明适用固件和安装影响。

```sh
node receiver/tests/session.test.js
```

应用打包、原生桥构建和音频回归命令见 [README](README.md#从源码构建)。实车测试请注明设备、版本和观察结果。
