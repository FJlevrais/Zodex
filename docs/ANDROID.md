# Zodex Android

The Android app has two modes. Synced chats are text only. **Live desktop** shows and controls the approved Zodex window. Projects, AI sessions, tools and file changes run on your Windows PC.

## Pair and sync

1. Use the current Windows build with **Workspace → Sync**. For a compatible older fork installation, close the app and run `py installer/upgrade-local.py --apply` from this checkout.
2. Install the signed APK from the `android-4` release (Android 9+ with current Android System WebView) or use **Menu → Check for updates**. Existing pairings work on their original network. To change networks, unpair the phone, then stop sharing. Choose **Internet · No phone VPN** for mobile data or another Wi-Fi, or select a private adapter for local access. Enter an account name if prompted and press **Create & share** or **Start sharing**.
3. Press **Pair Android** and scan the code with your phone camera or paste the link into the app. The private link is valid once for two minutes while the pairing screen stays open. Only use links from your own desktop. For each additional phone, generate a new code.
4. Use **New synced chat** or **Copy current chat**. Copies include user and assistant text only, not the original thread's future changes. Sync chats refresh while open. Replies use the desktop provider, including the prior messages in the synced chat. A conflicting send is rejected; review the latest messages before resending. Delete synced chats from the PC.

One local account belongs to your Windows Zodex profile. Its name is a display label, not a password. The PC stores shared messages as JSON in `%USERPROFILE%\.zodex\mobile`. The desktop key is protected by Windows DPAPI, device credentials by Android Keystore. The phone pins the desktop TLS certificate from the invitation. No provider key is sent to the phone. Every paired device can read all synced chats and request replies using your provider. Use **Remove** on desktop to revoke one device, or **Stop sharing** to turn off network access for all devices. Enabling sharing persists across restarts. If the network address changes, stop sharing, choose the new adapter, remove the old pairing and pair again.

Keep the PC awake with Zodex open. Internet mode needs Tailscale running on the PC with Funnel allowed and port 8443 available. No phone VPN is required. The public endpoint forwards raw TCP to a loopback-only listener. TLS terminates at Zodex on the PC, not at the relay. The hostname is public; chats require a paired device token. Stopping sharing closes the foreground forwarder. Private mode uses TCP 46327 on the selected adapter. Guest Wi-Fi may isolate clients.

## Live desktop

In **Workspace → Sync**, find your paired phone by its name and pairing time. Press **Allow live** and confirm on the PC. Keep the Zodex window visible. The phone sees the same window and its contents, including private conversations and any sensitive values you reveal. It can operate project tools, change settings and respond to in-app approvals. Only grant access to your own trusted phone. Native Windows dialogs, menus outside the window and other applications are not streamed.

After pairing, Android opens the desktop interface automatically. The phone lays out the PC's current elements, icons and styles in a restricted local WebView. Tap the sidebar toggle or swipe from the left edge, type directly into the composer, and tap the desktop send button. Android Back returns to Sync and updates. Choose **Open Zodex** to return. This requires the matching desktop update. For canvases, embedded previews, images or interactions that don't transfer to the mobile layout, use **Window viewer** instead.

In **Window viewer**, rotate to landscape or pinch to zoom. Tap to click, hold to right-click, double-tap for double-click. Swipe to scroll or select **Pan** to move around a zoomed view. Tap a field, select **Type**, then **Insert**. Press **Enter** separately to submit. Swipe the toolbar for more keys. A phone keyboard with voice typing can dictate into the text box. Live mode uses data while visible.

Returning to Chats pauses viewing. Choose **End access** in the phone toolbar, **Phone control on · Stop** on the PC, or **End live** in Sync to revoke control. Only one device can control a window at once. The grant expires after eight hours, PC lock or suspend, window closure, unpairing, stopping sharing or restarting Zodex. It is never persisted. Pairing alone does not grant live access.

## Updates and signing

The app checks public releases at launch at most once every six hours. **Menu → Check for updates** checks on demand. After you choose Update, Android may ask you to allow installs from Zodex. Return and tap Update again. The app verifies the GitHub digest, size, package name, version and signing identity before opening the Android installation prompt.

On Windows use JDK 21, Python 3, and Android SDK Platform 35 plus Build Tools 35.0.0. Set `ANDROID_HOME` to the SDK root. Run `py android/build.py` to build and verify. A new independent distribution must run `py android/build.py --init-signing` once. Keep the same signing key for all future updates. The key and Windows user-protected password file live outside the checkout at `%LOCALAPPDATA%\ZodexSigning`. Back up the signing identity securely before reinstalling Windows; copying the DPAPI file alone to another Windows profile does not recover its password. Never commit signing files.

Increase `versionCode` and `versionName` in the manifest. Sign and verify the APK, then publish `Zodex-Android-N.apk` as a GitHub release with tag `android-N`, where N is the new numeric version code. Mark Android-only releases as prereleases so the desktop stable updater continues to see only desktop packages. The Android app checks the last 30 releases, including this dedicated Android channel.

## QR encoder

`app/webview/assets/qrcode.mjs` comes from `qrcode-generator` 2.0.4. Copyright (c) 2009 Kazuhiko Arase.

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
