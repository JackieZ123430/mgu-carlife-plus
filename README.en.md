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
  <a href="#screenshots">Screenshots</a> ·
  <a href="README.md">简体中文</a>
</p>

<p align="center">
  <a href="docs/images/wireless-connection.png"><img src="docs/images/wireless-connection.png" width="372" alt="CarLife+ 0.4.23 on a P18 display with nearby phones and automatic connection controls on the left and a phone graphic on the right"></a>
  <a href="docs/images/carlife-projection.png"><img src="docs/images/carlife-projection.png" width="372" alt="The CarLife music player projected wirelessly from a Samsung S23 Ultra onto the center display"></a>
  <br>
  <sub>P18 · <a href="https://github.com/JackieZ123430/mgu-carlife-plus/releases/tag/v0.4.23">0.4.23 split view</a> and wireless music on an earlier build</sub>
</p>

> **Free and open source** · [AGPLv3](LICENSE) · The author offers no commercial sales, paid activation or paid installation.

**[0.4.25 stable](https://github.com/JackieZ123430/mgu-carlife-plus/releases/tag/v0.4.25)** · [USB bundle](https://github.com/JackieZ123430/mgu-carlife-plus/releases/download/v0.4.25/mgu-carlife-plus-0.4.25-usb.zip) · [Owner reports](#features-and-compatibility)

## Installation

**In MGU Store, choose the gray CL icon under Apps.** The Store installs the receiver automatically. Installing only the receiver leaves you without a launcher.

| Icon | Store listing | Action |
| :---: | --- | --- |
| <img src="carlife.png" width="52" alt="Gray CL"> | **百度 CarLife（无线）** | **Install** |
| <img src="carlife-receiver.png" width="52" alt="Teal wireless signal"> | CarLife 无线接收器（后台组件） | Automatic |

Park before installing. Your BMW MGU needs factory Baidu CarLife enabled and a working [MGU Store](https://github.com/robertnisipeanu/mgu-store#sources). Installation and updates interrupt projection and may restart the head unit.

1. Open **MGU Store → Sources → Add source** and enter the line below. If you already have this source, open it.

   ```text
   JackieZ123430/mgu-carlife-plus
   ```

2. Select **Releases**, refresh the Store and choose **Apps → 百度 CarLife（无线）→ Install**. Choose **Update** for an existing installation.
3. Under **Installed**, check that both the app and the receiver show **0.4.25**. If the Store shows **Restart pending**, follow its prompt to restart the head unit.

### Open the app in iDrive

Leave the Store and go to **Apps → Installed apps → 百度 CarLife（无线）**. Select the gray **CL** icon to open the nearby devices screen (附近设备). The icon appears even without a connected phone.

<a href="docs/images/installed-apps.png"><img src="docs/images/installed-apps.png" width="760" alt="The gray CL icon selected in the P18 Installed apps grid"></a>

**Missing CL?** If the Store lists only the receiver (CarLife 无线接收器) under Installed, leave it in place and install the app in step 2. This release adds a launcher only under Installed apps. [Both installed but still missing CL](#troubleshooting)

<details>
<summary>USB installation, HTTPS catalogs and removal</summary>

- **USB** — Extract the [0.4.25 bundle](https://github.com/JackieZ123430/mgu-carlife-plus/releases/download/v0.4.25/mgu-carlife-plus-0.4.25-usb.zip) at the root of a USB drive. Keep the `mgu-repo/mgu-carlife-plus/` directory intact. Install the standard Store dependencies before going offline.
- **HTTPS** — To use an HTTPS source, copy the [stable catalog link](https://raw.githubusercontent.com/JackieZ123430/mgu-carlife-plus/main/catalog.json) into the Store. One source is enough.
- **Removal** — Uninstall the app in the Store, then remove the receiver. The receiver tries to restore the original service configuration and keeps your connection settings. [Removal and recovery](docs/receiver.md#卸载与恢复)

</details>

## First connection

On your Android phone, use the Baidu CarLife+ app with the car connection screen (连接车机).

1. **Join Wi-Fi.** Connect the phone to the car’s hotspot. Stay connected if Android reports no internet access. Both devices can also join the same Wi-Fi network.
2. **On your phone**, open Baidu CarLife+, finish first-time setup and keep the car connection screen (连接车机) open. If prompted for the full app, install or update it from your phone’s app store.
3. **In iDrive**, open **Apps → Installed apps → 百度 CarLife（无线）**. Select your phone and wait for CarLife to appear on the center display. The first entry may be called “CarLife 手机”.

**[Automatic reconnection](docs/connection.md#上车自动连接)** is already enabled when the button reads “关闭上车自动连接”. Leave it enabled. The car tries to reconnect when the phone rejoins the same network and CarLife+ is ready for a wireless session.

[Phone names](docs/connection.md#列表里的手机名称) · [Using either hotspot](docs/connection.md#使用热点) · [Disconnecting and switching to USB](docs/connection.md#断开和切换)

## Screenshots

[The launcher](#open-the-app-in-idrive) is under Installed apps. Supported wide iDrive 7 displays show two columns. Narrow or unrecognized screens and iDrive 8 use a native list. Select a P18 screenshot to enlarge it.

<p align="center">
  <a href="docs/images/wireless-list.png"><img src="docs/images/wireless-list.png" width="372" alt="Single-column search with the automatic connection control"></a>
  <a href="docs/images/wireless-split.png"><img src="docs/images/wireless-split.png" width="372" alt="Wide display with nearby devices on the left and a phone illustration on the right"></a>
  <br>
  <sub>Finding devices · Native list and wide split view</sub>
</p>

<p align="center">
  <a href="docs/images/phone-discovery.png"><img src="docs/images/phone-discovery.png" width="372" alt="The first discovery shows CarLife 手机 in the phone list"></a>
  <a href="docs/images/connected-drive-device.png"><img src="docs/images/connected-drive-device.png" width="372" alt="Nearby devices shows the saved Samsung model on a later visit"></a>
  <br>
  <sub>Selecting a phone · First discovery and a remembered model</sub>
</p>

<p align="center">
  <a href="docs/images/wireless-guide.png"><img src="docs/images/wireless-guide.png" width="372" alt="In-car instructions for connecting to the car hotspot or shared Wi-Fi"></a>
  <a href="docs/images/wireless-controls.png"><img src="docs/images/wireless-controls.png" width="372" alt="In-car instructions for canceling, returning to projection and disconnecting"></a>
  <br>
  <sub>In-car guide · Joining Wi-Fi, returning to projection and disconnecting</sub>
</p>

<details>
<summary>Earlier interface · ConnectedDrive menu</summary>

This archived screenshot shows an earlier build. The current release adds its gray CL icon under [Installed apps](#open-the-app-in-idrive) only.

<a href="docs/images/connected-drive-menu.png"><img src="docs/images/connected-drive-menu.png" width="760" alt="Archived ConnectedDrive menu with wired and wireless CarLife entries"></a>

</details>

## Features and compatibility

| Feature | What to expect |
| --- | --- |
| Music | See the title, artist, album and artwork in the factory media interface. Mute to pause the phone and unmute to resume. |
| Navigation | The instrument cluster shows a turn arrow and remaining distance, then clears both when guidance ends. A physical HUD remains untested. A separate map display is unsupported. |
| USB handoff | Choose 断开连接 in the wireless app, plug in the data cable and use the original Baidu CarLife entry. |
| [Saved names](docs/connection.md#列表里的手机名称) | CarLife+ remembers the make and model reported by the phone after the first video frame. Duplicate names get numbers. A new randomized Wi-Fi address may require selecting the phone again. |

**Owner reports** — A [G20 owner](https://github.com/JackieZ123430/mgu-carlife-plus/issues/2#issuecomment-8134672475) running 03/22 software and version 0.4.18 confirmed automatic reconnection after leaving the car with the phone and returning. A [vivo owner](https://github.com/JackieZ123430/mgu-carlife-plus/issues/1#issuecomment-8221707503) confirmed repeated switches between USB and wireless and audible music after reconnection.

**Test coverage** — On P18 hardware with 0.4.24, we verified that removing the app hides the icon and reinstalling it restores the launcher and split view. Version 0.4.25 keeps the same in-car UI, projection, audio and reconnection code. An earlier release projected from a Samsung S23 Ultra. Saved phone names passed replay tests. First connection, model recall after reconnecting and iDrive 8 hardware remain unverified for this release.

[Test notes](docs/validation.md) · [Firmware requirements](docs/receiver.md#安装范围) (Chinese)

## Troubleshooting

<details>
<summary>Both components are installed but there is no CL icon in iDrive</summary>

In MGU Store → Installed, check both Apps and Head-unit tools. Confirm the app and receiver have finished installing, show matching versions and have no outstanding restart or error. Older receivers lack the 后台组件 suffix.

If CL is still missing, [report the issue](https://github.com/JackieZ123430/mgu-carlife-plus/issues/new?template=bug.yml) with the head unit software version and photos of the Store’s Installed tab and iDrive’s Installed apps grid. Include the final line of any error. Hide the VIN, location and device addresses.

</details>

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
python3 tools/build-release.py --kit ../idrive7-apps/kit --zig /path/to/zig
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

Starting with 0.4.24, the project uses [AGPL-3.0-only](LICENSE) by default. The three receiver files incorporating [PR #3](https://github.com/JackieZ123430/mgu-carlife-plus/pull/3) remain under [GPL-3.0-only](LICENSES/GPL-3.0-only.txt). See the [file list and MIT notice](THIRD_PARTY_NOTICES.md). Earlier releases retain their original licenses.

[Download the 0.4.25 source](https://github.com/JackieZ123430/mgu-carlife-plus/archive/refs/tags/v0.4.25.zip) · [Build from source](#build-from-source)

The author offers no paid services. This policy leaves the rights granted by the licenses intact. This independent project has no affiliation with or endorsement from BMW or Baidu.

The build uses platform metadata from [idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) and follows the [MGU Store publishing guide](https://github.com/robertnisipeanu/mgu-store/blob/main/docs/PUBLISHING.md). Compatible head units supply the original SDK and firmware libraries locally. Release packages exclude those files. The repository also excludes owner data, private signing keys and licensing services for other products.
