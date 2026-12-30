# MGU CarLife+

[简体中文](README.md)

> **0.4.23 prerelease · Split view and remembered phone names**
>
> [Download the prerelease](https://github.com/JackieZ123430/mgu-carlife-plus/releases/tag/v0.4.23-rc.1) · [P18 test results](docs/validation.md) · [Stable 0.4.21](https://github.com/JackieZ123430/mgu-carlife-plus/releases/tag/v0.4.21)

## Connect your phone

1. Connect the phone and head unit to the same Wi-Fi network.
2. Open CarLife+ on the phone and enter its car connection function.
3. Open “百度 CarLife（无线）” on the head unit and select your phone.

If prompted to download the full client, install or update it through the phone's app store.

[Hotspots](docs/connection.md#使用热点) · [Automatic reconnection](docs/connection.md#上车自动连接) · [Switching between USB and wireless](docs/connection.md#断开和切换) (Chinese)

> **Provided free of charge, without commercial sales, paid activation or paid installation support from this project.** Source is GPL-3.0-only. This support policy does not restrict commercial distribution rights granted by the license.

Run wireless Baidu CarLife+ on a BMW iDrive 7 MGU P18. On the head unit, open **Apps → Installed apps → 百度 CarLife（无线）** and select the phone found by the receiver. The existing CarLife receiver handles projection, factory audio, and turn guidance on the instrument cluster.

## P18 screenshots

**P18 connection screen (0.4.23)**

The wide display shows nearby devices and controls on the left and a factory phone graphic on the right. Smaller screens, displays with unknown dimensions and iDrive 8 use the native list. After the first video frame, the receiver remembers the model reported by the phone.

![Wireless CarLife connection screen with search status, automatic connection and usage guide](docs/images/wireless-connection.png)

**CarLife after connecting.** Music projection verified with an earlier receiver baseline.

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

The [validation record (Chinese)](docs/validation.md) separates owner feedback from bench tests and installation checks.

| Feature | Verification |
| --- | --- |
| iDrive 7 | Bench firmware `P18_23w44.2-1-3`. One [G20 owner on 03/22](https://github.com/JackieZ123430/mgu-carlife-plus/issues/2#issuecomment-8134672475) confirmed automatic playback and reconnection after leaving and returning with the phone on 0.4.18 |
| iDrive 8 | Package, layout metadata, simulated installation and rollback checked. In-car projection remains unverified |
| Samsung S23 Ultra wireless projection | Verified on P18 through the 0.3.0 app, from device discovery and selection to projection |
| Startup and USB handoff | A [vivo user](https://github.com/JackieZ123430/mgu-carlife-plus/issues/1#issuecomment-8221707503) confirmed music playback after automatic reconnection and repeated switches between USB and wireless without either mode blocking the other |
| Factory audio | Track metadata, mute-to-pause, and resume after unmuting were verified with the receiver |
| Instrument cluster guidance | Turn arrows, distance updates, and clearing guidance after a route ends were verified with the receiver |
| Physical HUD and independent map display | Physical HUD verification is pending. An independent map display has yet to be implemented |

With the phone on the car's hotspot, CarLife can carry both video and music without switching to Bluetooth audio. For Bluetooth-assisted Wi-Fi Direct, confirm the initial pairing on both devices.

## Installation

### Prerequisites

- An ID7 or ID8 MGU with factory Baidu CarLife enabled, matching factory libraries and a compatible host interface. The installer checks the individual head unit.
- No pre-existing receiver is required. The Store catalog installs the receiver and MGU Python automatically. See [installation and rollback (Chinese)](docs/receiver.md).
- MGU Store with its installation backend and access to its standard component source. The receiver automatically extracts the needed SDK from matching packages on that same head unit; no manual SDK preparation is required.

### Install using MGU Store

**Park before updating.** Projection will stop and some head units may restart.

1. In MGU Store, open **Sources** and select `JackieZ123430/mgu-carlife-plus`. Add this source if it is missing.
2. To test 0.4.23, choose **Branch → `release/0.4.23`**. Refresh the catalog and check that both **百度 CarLife（无线）** and **CarLife 无线接收器** show **0.4.23** before installing or updating.
3. In iDrive, open **Apps → Installed apps → 百度 CarLife（无线）**. Open CarLife+ on the phone and select it from the device list.

Keep **Releases** selected for stable updates. The prerelease is also available through its own [HTTPS catalog](https://raw.githubusercontent.com/JackieZ123430/mgu-carlife-plus/v0.4.23-rc.1/catalog.json) and [USB archive](https://github.com/JackieZ123430/mgu-carlife-plus/releases/download/v0.4.23-rc.1/mgu-carlife-plus-0.4.23-usb.zip).

### Install or remove using USB

Extract `mgu-carlife-plus-<version>-usb.zip` at the USB root, preserving `mgu-repo/mgu-carlife-plus/`. The catalog includes both receiver and app packages. Standard Store dependencies must already be installed for offline use. Remove the app through the Store. Removing the receiver tool restores the prior service configuration.

## Build from source

The app builder uses the OAP interface manifest and permission metadata from the `kit/` directory in [idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps). Use Python 3 and Git Bash or another POSIX shell.

```sh
git clone https://github.com/cauliflowermossgrape/idrive7-apps.git ../idrive7-apps
mkdir -p dist
python3 app/build.py --kit ../idrive7-apps/kit \
  --usb-zip dist/carlife-app-only.zip
```

Build the complete Store release, including the receiver and USB catalog, with the following command.

```sh
python3 tools/build-release.py --kit ../idrive7-apps/kit --zig /path/to/zig --rc 1
```

Build the Linux x86-64 audio and cluster bridge with Zig. Full receiver deployment also needs the matching firmware inputs described in the [receiver guide (Chinese)](docs/receiver.md).

```sh
zig cc -target x86_64-linux-gnu.2.24 -O2 -s -shared -fPIC \
  -Wall -Wextra -Werror receiver/native/factory-bridge.c \
  -o dist/factory-bridge.so -ldl -lpthread
```

Run the offline regression checks:

```sh
node receiver/tests/session.test.js
node receiver/tests/auto-reconnect.test.js
python3 receiver/tests/store-install.py --stage receiver/prebuilt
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
| Wireless CarLife is unavailable in the app | Check that the app and receiver are installed and their versions match. See the [receiver checks (Chinese)](docs/receiver.md#检查) |
| No phone is found | Connect both devices to the same Wi-Fi network and open the car connection screen in CarLife+ |
| The phone appears but fails to connect after a restart | Rejoin the car's hotspot, select the phone again and let projection start |
| The app still reports USB in use after unplugging | Check both app and receiver versions in the Store. Include the order of connections and disconnections in your report |
| The song progresses silently | Check the front audio source. Select CarLife music directly if needed |

## Feedback and contributions

[Report a bug or request a feature](https://github.com/JackieZ123430/mgu-carlife-plus/issues/new/choose) · [Contribution guide (Chinese)](CONTRIBUTING.md) · [Changelog (Chinese)](CHANGELOG.md) · [Security reporting (Chinese)](SECURITY.md)

## [Contributors](https://github.com/JackieZ123430/mgu-carlife-plus/graphs/contributors)

Thanks to [@KayipCheung](https://github.com/KayipCheung) for contributing audio route retention across track changes, throttled route recovery and Wi-Fi fallback in [PR #3](https://github.com/JackieZ123430/mgu-carlife-plus/pull/3). These changes were adapted for 0.4.17.

## License and acknowledgments

Project-authored source is licensed under [GNU GPL v3.0 only](LICENSE). Third-party material retains its original terms; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). This project is not affiliated with or certified by BMW or Baidu.

The source includes the app, wireless receiver, reconnection, audio fixes and instrument turn-guidance bridge. It excludes proprietary BMW SDK/firmware libraries, customer data, signing private keys and licensing backends for other products.

The release catalog declares the receiver as a required app dependency, including matched interface configuration. On a supported head unit with MGU Store, no manual receiver deployment or configuration JSON copying is required. Firmware fingerprints are checked before activation.

The builder uses OAP metadata from [idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) and follows the [MGU Store publishing format](https://github.com/robertnisipeanu/mgu-store/blob/main/docs/PUBLISHING.md). The target head-unit environment supplies the BMW OAP SDK and firmware inputs. The release app package excludes the SDK.
