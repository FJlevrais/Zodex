# Zodex Android

This companion supports text conversations with the model selected on your Windows PC. It does not run tools, edit files, send attachments or approve desktop operations.

## Pair and sync

1. Use the current Windows build with **Workspace → Sync**. For a compatible older fork installation, close the app and run `py installer/upgrade-local.py --apply` from this checkout.
2. Install the signed APK from the `android-2` release (Android 9+) or use **Menu → Check for updates**. In Sync, stop any existing sharing. Choose **Internet · No phone VPN** for mobile data or another Wi-Fi, or select a private adapter for local access. Enter an account name if prompted and press **Create & share** or **Start sharing**.
3. Press **Pair Android** and scan the code with your phone camera or paste the link into the app. The private link is valid once for two minutes while the pairing screen stays open. Only use links from your own desktop. For each additional phone, generate a new code.
4. Use **New synced chat** or **Copy current chat**. Copies include user and assistant text only, not the original thread's future changes. Sync chats refresh while open. Replies use the desktop provider, including the prior messages in the synced chat. A conflicting send is rejected; review the latest messages before resending. Delete synced chats from the PC.

One local account belongs to your Windows Zodex profile. Its name is a display label, not a password. The PC stores shared messages as JSON in `%USERPROFILE%\.zodex\mobile`. The desktop key is protected by Windows DPAPI, device credentials by Android Keystore. The phone pins the desktop TLS certificate from the invitation. No provider key is sent to the phone. Every paired device can read all synced chats and request replies using your provider. Use **Remove** on desktop to revoke one device, or **Stop sharing** to turn off network access for all devices. Enabling sharing persists across restarts. If the network address changes, stop sharing, choose the new adapter, remove the old pairing and pair again.

Keep the PC awake with Zodex open. Internet mode needs Tailscale running on the PC with Funnel allowed and port 8443 available. No phone VPN is required. The public endpoint forwards raw TCP to a loopback-only listener. TLS terminates at Zodex on the PC, not at the relay. The hostname is public; chats require a paired device token. Stopping sharing closes the foreground forwarder. Private mode uses TCP 46327 on the selected adapter. Guest Wi-Fi may isolate clients.

## Updates and signing

The app checks public releases at launch at most once every six hours. **Menu → Check for updates** checks on demand. After you choose Update, Android may ask you to allow installs from Zodex. Return and tap Update again. The app verifies the GitHub digest, size, package name, version and signing identity before opening the Android installation prompt.

On Windows use JDK 21, Python 3, and Android SDK Platform 35 plus Build Tools 35.0.0. Set `ANDROID_HOME` to the SDK root. Run `py android/build.py` to build and verify. A new independent distribution must run `py android/build.py --init-signing` once. Keep the same signing key for all future updates. The key and Windows user-protected password file live outside the checkout at `%LOCALAPPDATA%\ZodexSigning`. Back up the signing identity securely before reinstalling Windows; copying the DPAPI file alone to another Windows profile does not recover its password. Never commit signing files.

Increase `versionCode` and `versionName` in the manifest. Sign and verify the APK, then publish `Zodex-Android-N.apk` as a GitHub release with tag `android-N`, where N is the new numeric version code. Mark Android-only releases as prereleases so the desktop stable updater continues to see only desktop packages. The Android app checks the last 30 releases, including this dedicated Android channel.

## QR encoder

`app/webview/assets/qrcode.mjs` comes from `qrcode-generator` 2.0.4. Copyright (c) 2009 Kazuhiko Arase.

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
