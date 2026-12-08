# MGU CarLife+

[简体中文](README.md)

> **This project does not authorize any form of commercial sale.** This includes selling or reselling installation packages, charging for distribution, and selling the software as part of a bundle.

Run wireless Baidu CarLife+ on a BMW iDrive 7 MGU P18. On the head unit, open **Apps → Installed apps → 百度 CarLife（无线）** and select the phone found by the receiver. The existing CarLife receiver handles projection, factory audio, and turn guidance on the instrument cluster.

## P18 screenshots

**Wireless CarLife connection screen.** The P18 lists the Samsung phone it found.

![Wireless CarLife device selection on P18, with automatic connection and BMW Bluetooth pairing controls](docs/images/wireless-connection.png)

**CarLife after connecting.** The center display shows the projected CarLife music screen.

![CarLife music screen projected from a Samsung S23 Ultra onto the P18 center display](docs/images/carlife-projection.png)

## Contents

- [Features and compatibility](#features-and-compatibility)
- [Installation](#installation)
- [Build from source](#build-from-source)
- [Repository layout](#repository-layout)
- [Troubleshooting](#troubleshooting)
- [Feedback and contributions](#feedback-and-contributions)
- [License and acknowledgments](#license-and-acknowledgments)

## Features and compatibility

| Feature | Verification |
| --- | --- |
| Head unit | BMW MGU iDrive 7, P18, firmware `P18_23w44.2-1-3` |
| Version 0.3.0 head-unit app | Installed on P18 and visible under Installed apps. The app account can read status from the running receiver |
| Samsung S23 Ultra wireless projection | Verified on P18 through the 0.3.0 app, from device discovery and selection to projection |
| Reconnect on startup | Verified with the receiver and a previously paired phone. Some Wi‑Fi Direct attempts timed out while waiting for the phone address |
| Factory audio | Track metadata, mute-to-pause, and resume after unmuting were verified with the receiver |
| Instrument cluster guidance | Turn arrows, distance updates, and clearing guidance after a route ends were verified with the receiver |
| Physical HUD and independent map display | Physical HUD verification is pending. An independent map display has yet to be implemented |

Pair the phone with the factory BMW Bluetooth interface for the first connection. CarLife uses the wireless projection link to carry projection data.

## Installation

### Prerequisites

- A P18 head unit with the firmware listed above and factory Baidu CarLife enabled.
- The P18 wireless receiver and the 0.3.0 integration already deployed. The OAP app connects to the receiver over a local Unix socket. See the [receiver setup and rollback guide (Chinese)](docs/receiver.md).
- MGU Store and its installation backend. The application uses the BMW OAP SDK from the head unit. If the installer cannot locate an SDK, prepare the application with the SDK from the target head unit before installing it.

### Install using MGU Store

1. In MGU Store, open **Settings → Add source** and enter `JackieZ123430/mgu-carlife-plus`.
2. Select **Releases**, refresh the catalog, and install **百度 CarLife（无线）**.
3. In iDrive, open **Apps → Installed apps → 百度 CarLife（无线）**. Open CarLife+ on the phone and select it from the device list.

The catalog and application are on the [Releases page](https://github.com/JackieZ123430/mgu-carlife-plus/releases). See [MGU Store source setup](https://github.com/robertnisipeanu/mgu-store#sources).

### Install or remove using USB

Put `jackiez_carlife_review@0.3.1.tgz` from the release into the `oap/` folder at the root of a USB drive. Alternatively, extract the USB ZIP produced by the build, keeping its `oap/` directory. Install it from the USB tab in MGU Store. The package keeps its existing app ID for in-place updates. The head unit displays **百度 CarLife（无线）**.

Remove the OAP app from the installed list in MGU Store. Receiver rollback is a separate operation described in the [receiver guide (Chinese)](docs/receiver.md#恢复原入口).

## Build from source

The app builder uses the OAP interface manifest and permission metadata from the `kit/` directory in [idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps). Use Python 3 and Git Bash or another POSIX shell.

```sh
git clone https://github.com/cauliflowermossgrape/idrive7-apps.git ../idrive7-apps
mkdir -p dist
python3 app/build.py --kit ../idrive7-apps/kit \
  --usb-zip dist/mgu-carlife-plus-0.3.1-usb.zip
```

Build the Linux x86-64 audio and cluster bridge with Zig. Full receiver deployment also needs the matching firmware inputs described in the [receiver guide (Chinese)](docs/receiver.md#接收器依赖).

```sh
zig cc -target x86_64-linux-gnu.2.24 -O2 -s -shared -fPIC \
  -Wall -Wextra -Werror receiver/native/factory-bridge.c \
  -o dist/factory-bridge.so -ldl -lpthread
```

Run the offline regression checks:

```sh
node receiver/tests/session.test.js
python3 receiver/tests/verify-factory-audio.py --zig /path/to/zig
```

## Repository layout

| Path | Purpose |
| --- | --- |
| [`app/`](app/) | OAP entry point, RHMI interface, receiver client, and package builder |
| [`receiver/src/`](receiver/src/) | Phone discovery, Bluetooth pairing, Wi‑Fi Direct, session handling, reconnect logic, and local receiver service |
| [`receiver/native/`](receiver/native/) | Native bridge to factory media and instrument cluster guidance |
| [`receiver/platform/`](receiver/platform/) | Service configuration and checksums for the tested firmware inputs |
| [`receiver/tests/`](receiver/tests/) | Session, mute, and factory audio regression checks |

## Troubleshooting

| Symptom | Check |
| --- | --- |
| The app is missing from the Store | Check the source name and Releases channel, then refresh the catalog |
| The installer cannot find the SDK | Confirm the installation backend can use the SDK from the target head unit |
| Wireless CarLife is unavailable in the app | Check `carlife.service` and the local socket. See the [receiver checks (Chinese)](docs/receiver.md#安装后的检查) |
| No phone is found | Open CarLife+ on the phone and check Wi‑Fi, Bluetooth, and factory pairing |

## Feedback and contributions

[Report a bug or request a feature](https://github.com/JackieZ123430/mgu-carlife-plus/issues/new/choose) · [Contribution guide (Chinese)](CONTRIBUTING.md) · [Changelog (Chinese)](CHANGELOG.md) · [Security reporting (Chinese)](SECURITY.md)

## License and acknowledgments

The repository currently grants neither an open-source license nor permission for commercial sale.

The builder uses OAP metadata from [idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) and follows the [MGU Store publishing format](https://github.com/robertnisipeanu/mgu-store/blob/main/docs/PUBLISHING.md). The target head-unit environment supplies the BMW OAP SDK and firmware inputs. The release app package excludes the SDK.
