# Third-party notices

## MGU CarLife+

Starting with 0.4.24, the project's default license is AGPL-3.0-only.
See [LICENSE](LICENSE) for its full text. Earlier releases keep their original terms.
Source for each release is available from its tag in the
[project repository](https://github.com/JackieZ123430/mgu-carlife-plus/tags).

## Receiver code under GPL-3.0-only

Thanks to [KayipCheung](https://github.com/KayipCheung) for the audio routing and
Wi-Fi reconnection work in [PR #3](https://github.com/JackieZ123430/mgu-carlife-plus/pull/3).
The following receiver files, including the adaptations of that contribution,
remain under GPL-3.0-only.

- `receiver/native/factory-bridge.c` (compiled as `factory-bridge.so`)
- `receiver/src/carlife-auto-reconnect.js`
- `receiver/src/native-menu-runtime.js`

This also covers their copies in the prebuilt receiver and its install package.
The repository and receiver include [the GPLv3 text](LICENSES/GPL-3.0-only.txt).
The two licenses apply to their respective parts under section 13 of each license.
The AGPLv3 source offer for remote interaction extends to the combined work.

## idrive7-apps platform metadata

The app builder reads or uses a cached copy of the OAP interface manifest and permission metadata from cauliflowermossgrape/idrive7-apps (https://github.com/cauliflowermossgrape/idrive7-apps). Generated packages include this metadata. Its MIT notice is preserved below.

MIT License

Copyright (c) 2026 cauliflowermossgrape
Copyright (c) 2026 小白151 (GitHub: JackieZ123430), Chinese translation

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Target-system components

BMW OAP SDK, factory CarLife/Cinemo libraries, firmware, and mobile CarLife+ engines are external target-system components. Their source code and distribution rights are not granted by this project. They are not included in the source release or app package. Node.js, Python and build tools retain their respective upstream licences.
