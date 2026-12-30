<h1 align="center">
  <img src="docs/images/mgu-carlife.svg" width="100%" alt="MGU CarLife+ · Wireless Baidu CarLife+ for BMW iDrive 7">
</h1>

<p align="center">
  <strong>Wireless Baidu CarLife+ for BMW iDrive 7</strong><br>
  Auto-reconnect, turn arrows in the cluster<br>
  and a mute button that pauses your phone’s music.
</p>

<p align="center">
  <a href="#installation"><strong>Install</strong></a> ·
  <a href="#first-connection">Connect</a> ·
  <a href="#features-and-compatibility">Compatibility</a> ·
  <a href="README.md">简体中文</a>
</p>

<p align="center">
  <a href="docs/images/wireless-connection.png"><img src="docs/images/wireless-connection.png" width="372" alt="The 0.4.23 preview on a P18 display with nearby phones and automatic connection controls on the left and a phone graphic on the right"></a>
  <a href="docs/images/carlife-projection.png"><img src="docs/images/carlife-projection.png" width="372" alt="The CarLife music player projected wirelessly from a Samsung S23 Ultra onto the center display"></a>
  <br>
  <sub>P18 hardware · <a href="https://github.com/JackieZ123430/mgu-carlife-plus/releases/tag/v0.4.23-rc.1">0.4.23 split view</a> and music on an earlier build</sub>
</p>

> **Free and open source** · The author offers no commercial sales, paid activation or paid installation.

**This branch contains the [0.4.23 preview](https://github.com/JackieZ123430/mgu-carlife-plus/releases/tag/v0.4.23-rc.1).** [P18 test notes](docs/validation.md) · [Stable branch](https://github.com/JackieZ123430/mgu-carlife-plus/tree/main)

## Installation

**What you need**

- A BMW MGU head unit with factory Baidu CarLife enabled. Owners have tested iDrive 7 in their cars. In-car testing on iDrive 8 is still pending.
- A working [MGU Store](https://github.com/robertnisipeanu/mgu-store#sources) installation on the head unit.
- An Android phone that can open the car connection screen (连接车机) in Baidu CarLife+.

Park before installing or updating. The process interrupts projection and may restart the head unit.

Open **MGU Store → Sources → Add source** and enter the line below. For an existing source, open **Channel**.

```text
JackieZ123430/mgu-carlife-plus
```

- **For daily use** choose **Releases** to install [stable 0.4.21](https://github.com/JackieZ123430/mgu-carlife-plus/releases/tag/v0.4.21). It fixes silent playback at startup and a reconnection issue with the car’s hotspot.
- **To try split view and saved phone names** choose **Branch** → `release/0.4.23` for the [0.4.23 preview](https://github.com/JackieZ123430/mgu-carlife-plus/releases/tag/v0.4.23-rc.1). Wide iDrive 7 screens get two columns. Narrow screens and iDrive 8 use the native list.

Refresh the Store and install **百度 CarLife（无线）**. The Store installs the wireless receiver and its dependencies. Check that the app and **CarLife 无线接收器** show the same version.

<details>
<summary>USB installation, HTTPS catalogs and removal</summary>

- **USB** — Extract the [stable bundle](https://github.com/JackieZ123430/mgu-carlife-plus/releases/download/v0.4.21/mgu-carlife-plus-0.4.21-usb.zip) or the [preview bundle](https://github.com/JackieZ123430/mgu-carlife-plus/releases/download/v0.4.23-rc.1/mgu-carlife-plus-0.4.23-usb.zip) at the root of a USB drive. Keep the `mgu-repo/mgu-carlife-plus/` directory intact. Install the standard Store dependencies before going offline.
- **HTTPS** — As an alternative to the GitHub source, copy the link to the [stable catalog](https://raw.githubusercontent.com/JackieZ123430/mgu-carlife-plus/main/catalog.json) or the [preview catalog](https://raw.githubusercontent.com/JackieZ123430/mgu-carlife-plus/v0.4.23-rc.1/catalog.json) into the Store.
- **Removal** — Uninstall the app in the Store, then remove the receiver. The receiver tries to restore the original service configuration and keeps your connection settings. [Removal and recovery](docs/receiver.md#卸载与恢复)

</details>

## First connection

1. **Join Wi-Fi.** Connect the phone to the car’s hotspot. Stay connected if Android reports no internet access. Both devices can also join the same Wi-Fi network.
2. **On your phone**, open Baidu CarLife+, finish first-time setup and keep the car connection screen (连接车机) open. If prompted for the full app, install or update it from your phone’s app store.
3. **In iDrive**, open **Apps → Installed apps → 百度 CarLife（无线）**. Select your phone and wait for CarLife to appear on the center display. The first entry may be called “CarLife 手机”.

**[Automatic reconnection](docs/connection.md#上车自动连接)** is already enabled when the button reads “关闭上车自动连接”. Leave it enabled. The car tries to reconnect when the phone rejoins the same network and CarLife+ is ready for a wireless session.

[Stable connection screen](https://github.com/JackieZ123430/mgu-carlife-plus/blob/v0.4.21/docs/images/wireless-connection.png) · [Using either hotspot](docs/connection.md#使用热点) · [Disconnecting and switching to USB](docs/connection.md#断开和切换)

## Features and compatibility

| Feature | What to expect |
| --- | --- |
| Music | See the title, artist, album and artwork in the factory media interface. Mute to pause the phone and unmute to resume. |
| Navigation | The instrument cluster shows a turn arrow and remaining distance, then clears both when guidance ends. A physical HUD remains untested. A separate map display is unsupported. |
| USB handoff | Choose 断开连接 in the wireless app, plug in the data cable and use the original Baidu CarLife entry. |
| [Saved names](docs/connection.md#列表里的手机名称) | The 0.4.23 preview remembers the make and model reported by the phone after the first video frame. Duplicate names get numbers. A new randomized Wi-Fi address may require selecting the phone again. |

**Owner reports** — A [G20 owner](https://github.com/JackieZ123430/mgu-carlife-plus/issues/2#issuecomment-8134672475) running 03/22 software and version 0.4.18 confirmed automatic reconnection after leaving the car with the phone and returning. A [vivo owner](https://github.com/JackieZ123430/mgu-carlife-plus/issues/1#issuecomment-8221707503) confirmed repeated switches between USB and wireless and audible music after reconnection.

**Test coverage** — A Samsung S23 Ultra projected wirelessly on a P18 bench running `P18_23w44.2-1-3` with an earlier build. For 0.4.23, the split view and menu controls ran on P18 hardware. Name recall passed a replay test. Live projection and name recall with a real phone still need verification on this build. iDrive 8 checks cover layout configuration, simulated installation and rollback. The installer checks the factory interfaces on each head unit.

[Stable test notes](https://github.com/JackieZ123430/mgu-carlife-plus/blob/v0.4.21/docs/validation.md) · [0.4.23 test notes](https://github.com/JackieZ123430/mgu-carlife-plus/blob/v0.4.23-rc.1/docs/validation.md) · [Firmware requirements](docs/receiver.md#安装范围) (Chinese)

## Troubleshooting

<details>
<summary>The phone is missing or the car keeps waiting for video</summary>

Connect the phone to the car’s hotspot or put both devices on the same Wi-Fi. Some phones are hard to discover when the car joins the phone’s hotspot. Open the connection screen in CarLife+ on the phone. The system settings screen alone may leave discovery inactive.

If the car finds the phone but cannot connect after a restart, rejoin the car’s hotspot and select the phone again. Bluetooth-assisted Wi-Fi Direct requires confirming the first pairing on both devices. [Connection guide](docs/connection.md)

</details>

<details>
<summary>The track is playing but there is no sound</summary>

Open the factory media menu and check that 百度 CarLife 音乐 is selected. When the phone joins the car’s hotspot, CarLife can carry the music directly. If playback stays silent, note the selected source and whether the volume overlay shows music or speech.

</details>

<details>
<summary>The app is missing, installation fails or wireless CarLife is unavailable</summary>

Check the source and channel, then refresh. Check the standard Store component source, installation backend and the versions of the app and receiver. The installer extracts the required SDK locally from the head unit. Include the last full error line and firmware version in any report. [Installation errors](docs/receiver.md#安装失败定位) · [Receiver checks](docs/receiver.md#检查)

</details>

## Feedback and contributions

**Does it work in your car?** [Share your setup and results](https://github.com/JackieZ123430/mgu-carlife-plus/issues/new?title=%5BCompatibility%5D%20Model%20%2F%20iDrive%20%2F%20phone&body=Car%20and%20iDrive%20version%0A%0APhone%20and%20CarLife%2B%20version%0A%0AApp%20and%20receiver%20versions%0A%0AWi-Fi%20setup%0A%0AProjection%2C%20audio%20and%20automatic%20reconnection%0A%0APlease%20remove%20VIN%2C%20locations%20and%20device%20addresses%20from%20screenshots.) so other drivers can find cars like theirs. Reports from different iDrive 7 model years and iDrive 8 are especially helpful. Star the project if it has been useful to you.

Include your car model, head unit software, phone, app and receiver versions, and which device hosted the hotspot. Hide VINs, locations and device addresses in screenshots.

[Report a bug](https://github.com/JackieZ123430/mgu-carlife-plus/issues/new?template=bug.yml) · [Request a feature](https://github.com/JackieZ123430/mgu-carlife-plus/issues/new?template=feature.yml) · [Contributing guide](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [Security](SECURITY.md)

## Build from source

<details>
<summary>Tools, packaging, offline tests and repository layout</summary>

Use Python 3, Node.js, Zig and a POSIX shell. The app builder reads OAP metadata from the [idrive7-apps kit](https://github.com/cauliflowermossgrape/idrive7-apps).

```sh
git clone https://github.com/cauliflowermossgrape/idrive7-apps.git ../idrive7-apps
mkdir -p dist
python3 tools/build-release.py --kit ../idrive7-apps/kit --zig /path/to/zig --rc 1
python3 tools/check-store-build.py --release-dir dist
```

The full build writes the app, receiver, Store catalog and USB archive to `dist/`. To build only the app or native bridge, use the commands below.

```sh
python3 app/build.py --kit ../idrive7-apps/kit --usb-zip dist/carlife-app-only.zip
zig cc -target x86_64-linux-gnu.2.24 -O2 -s -shared -fPIC \
  -Wall -Wextra -Werror receiver/native/factory-bridge.c \
  -o dist/factory-bridge.so -ldl -lpthread
```

**Offline tests**

```sh
node receiver/tests/session.test.js
node receiver/tests/auto-reconnect.test.js
node receiver/tests/adaptive-panel.test.js
node receiver/tests/phone-list.test.js
python3 receiver/tests/store-install.py --stage receiver/prebuilt
python3 receiver/tests/verify-factory-audio.py --zig /path/to/zig
```

### Repository layout

| Path | Purpose |
| --- | --- |
| [app/](app/) | iDrive entry, connection page, receiver client and Store builder |
| [receiver/src/](receiver/src/) | Discovery, pairing, Wi-Fi Direct, sessions and reconnection |
| [receiver/native/](receiver/native/) | Factory audio and cluster guidance |
| [receiver/platform/](receiver/platform/) | P18 configuration and firmware checksums |
| [receiver/tests/](receiver/tests/) | Session, audio and installation tests |

</details>

## [Contributors](https://github.com/JackieZ123430/mgu-carlife-plus/graphs/contributors)

Thanks to [@KayipCheung](https://github.com/KayipCheung) for [PR #3](https://github.com/JackieZ123430/mgu-carlife-plus/pull/3). Version 0.4.17 incorporates the work on keeping audio open across track changes, limiting retries and reconnecting over Wi-Fi. Thanks to everyone who has shared in-car results.

## License and acknowledgments

Original code is licensed under [GPL-3.0-only](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for other components. The author’s support policy leaves the GPL’s commercial distribution rights intact. This independent project has no affiliation with or endorsement from BMW or Baidu.

The build uses platform metadata from [idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) and follows the [MGU Store publishing guide](https://github.com/robertnisipeanu/mgu-store/blob/main/docs/PUBLISHING.md). Compatible head units supply the original SDK and firmware libraries locally. Release packages exclude those files. The repository also excludes owner data, private signing keys and licensing services for other products.
