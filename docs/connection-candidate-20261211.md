# Connection candidate 2026-12-11

This candidate adds a 30-second first-frame deadline to the worker transport, forwards connection progress and error codes to the UI, and distinguishes refused service, unreachable network, protocol mismatch and phone authentication refusal. A successful native video frame cancels the deadline. Disconnect and stale callbacks cannot tear down a later session.

This does not implement the missing complete official authentication exchange. The existing phone-information/video-initialization ordering is unchanged. No authentication-success result is fabricated. Historical SDK references are evidence about historical behavior, not certification against the current CarLife+ specification.

## Verification

- `node receiver/tests/first-frame-timeout.test.js`: PASS, including retry and stale callbacks.
- `node receiver/tests/session.test.js`: PASS, TCP/video/media/navigation/mute regression.
- `node receiver/tests/app-startup.test.js`: PASS.
- `python receiver/tests/store-install.py --stage D:/CodexScratch/CarLife-Connection-Candidate-20261211/dist/receiver-fixture`: PASS, isolated filesystem only.

Candidate packages are version 0.4.3-rc.1 and remain local. They are published as a prerelease and have not been installed on P18. Public 0.4.2 is unchanged. No Android device was present in `adb devices -l`; phone projection acceptance is outstanding.

## Acceptance procedure

On the P18 baseline, install the candidate through the application manager, open the installed-app entry, and connect the test Samsung. Record discovery, TCP negotiation, video request and first accepted native frame separately. Verify continued video, media metadata and original mute/unmute. For a phone that refuses or never starts video, verify the displayed cause, bounded wait and retry. Full official authentication and automatic Bluetooth/Wi-Fi establishment require their own implementation and acceptance; these tests do not establish either.
