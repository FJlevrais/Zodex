# Zodex Android

Zodex Android opens directly in **New chat**. With PC builds enabled, new chats use the PC coding agent by default. **Text only** uses the PC provider without file or command access. Typing, navigation and model choices are independent of the desktop window.

Android automatically follows the active desktop palette, including light, dark and Liquid Glass themes. The phone remembers the most recent palette when disconnected. Changing themes leaves the current chat and draft intact.

## Pair and sync

1. Use the current Windows build with **Workspace → Sync**. For a compatible older fork installation, close the app and run `py installer/upgrade-local.py --apply` from this checkout.
2. Install the signed APK from the `android-12` release (Android 9+, up-to-date Android System WebView) or use **Settings → Check for updates**. Existing pairings work on their current network. For new setups choose **Internet · No phone VPN** for mobile data or another Wi-Fi, or select a private adapter for local access. Enter an account name if prompted and press **Create & share** or **Start sharing**.
3. Press **Pair Android** and scan the code with your phone camera or paste the link into the app. The private link is valid once for two minutes while the pairing screen stays open. Only use links from your own desktop. For each additional phone, generate a new code.
4. Open the Android sidebar or **Workspace → Sync** on the PC. Desktop conversations marked **PC** automatically include user prompts, assistant messages and supported embedded images from unarchived user sessions. Subagent sessions and private reasoning are excluded. Replies from Android or Sync appear in the shared timeline on both devices, not in the original desktop editor. Sync reads the desktop session without writing to its transcript. **Copy current chat** still creates a separate text snapshot.

## Chat activity and browser previews

Android 1.11 introduces an opt-in [release candidate](https://github.com/FJlevrais/Zodex/releases/tag/android-13-rc). Update the PC too for compact background polling and duplicate-send protection. If a reply is lost, retry the same message in the same session. The PC stores the last 32 request receipts per chat across restarts. After restarting the phone app, check the conversation before resending. See [rollout and capacity checks](ANDROID-ROLLOUT.md).

Tap **Tools used** in a conversation, then a tool row to see its input, output and status. Shell commands include the working folder, exit code and duration when reported. Build chats show running tools and retain recent results across follow-ups. Older phone tasks may only have tool names. Desktop history includes supported recorded calls. Commands and output are shortened, common credential patterns are masked, and only recent activity is retained. Tool details in desktop history are visible to paired phones; Build details are restricted to the initiating phone.

On the PC, **Mobile chats** in the sidebar shows the three most recent phone builds and synced text chats. Click a title to see the messages and project folder, or the heading for the full list. The list updates without switching your desktop tab. Phone-only archiving does not remove the chat from the PC. Replies to existing native desktop conversations remain under **Workspace → Sync**.

- Use **••• → Archive chat** in the sidebar. Open **Archived chats** and choose **••• → Restore chat** to bring it back. The archive is specific to that pairing and does not change desktop tabs or delete messages.
- Above the composer, tap **context** for the latest token count and remaining space. Providers that only report usage show tokens without a percentage. Tap **agents** to see reported subagent status and the latest response excerpt. Child sessions stay out of the main chat list.
- **Images** shows supported embedded screenshots, AI image views, generated images and shared image files. Tap to zoom or save. Desktop history keeps the latest 200 distinct supported images per chat. Build tasks can share image data returned by tools; file paths alone are never downloaded.
- In desktop **Workspace → Sync**, select **Share browser tabs** for a paired phone. Android **Browser tabs** shows read-only previews of HTTP(S) pages in the built-in Zodex browser, including their visible contents. Refresh manually or turn on three-second auto-refresh while viewing. **Stop browser sharing** revokes access. External browsers and other PC windows are excluded.

## Preview a website on Android

With [Android 1.12 RC](https://github.com/FJlevrais/Zodex/releases/tag/android-14-rc) and the matching PC update, ask “Open https://example.com on my phone” or “Show me the project preview” in a Build chat. The AI can request one opening when its reply arrives in the current chat. Tap the reply's action to reopen it. Regular website links in replies are tappable too. Use **Open website** in the sidebar to type an address manually. **PC browser tabs** remains a read-only view of the PC.

External links and redirects open a separate in-app web view without the PC connection or chat bridge. Back returns to the project after browsing, and × returns to chat. HTTP links are upgraded to HTTPS. HTTP-only sites and app-specific links are unsupported. Extensionless project routes try a matching HTML page, a directory index and finally the root index for client-side routing.

Open a Build chat and tap **Preview site** above the composer. The built-in browser renders the project's actual HTML, CSS, JavaScript, images and fonts from the PC. Use Back, Forward, pinch zoom, Refresh and Close. No PC browser tab or separate browser-sharing grant is needed. The PC must still be online and the project grant active.

The preview serves static files up to 8 MiB each. It looks for `index.html` in `dist`, `build`, `out`, the phone-created project root or `public`. Existing manually chosen projects only expose output directories. External resources, backend servers and development servers are not forwarded. For framework projects ask the agent to produce a static build with local assets.

## Files

On Android choose **+ → Share file**, or on the PC open a synced chat and click **Share file**. Tap the shared file count on Android or use **Save** on the PC to download. Uploads are copies, not live folder mirrors. They are shared immediately, independently of sending a prompt, and are not automatically sent to the AI. Each upload can be up to 2 MiB, with 40 uploads per chat and 256 MiB overall. Remove uploads from Sync on the PC. Embedded desktop PNG, JPEG and WebP images are available when stored in the transcript within the size limit. Paths mentioned in messages are not opened.

One local account belongs to your Windows Zodex profile. Its name is a display label, not a password. The PC stores shared messages as JSON in `%USERPROFILE%\.zodex\mobile`. The desktop key is protected by Windows DPAPI, device credentials by Android Keystore. The phone pins the desktop TLS certificate from the invitation. No provider key is sent to the phone. Every paired device can read all synced chats and request replies using your provider. Use **Remove** on desktop to revoke one device, or **Stop sharing** to turn off network access for all devices. Enabling sharing persists across restarts. If the network address changes, stop sharing, choose the new adapter, remove the old pairing and pair again.

Keep the PC awake with Zodex open. Internet mode needs Tailscale running on the PC with Funnel allowed and port 8443 available. No phone VPN is required. The public endpoint forwards raw TCP to a loopback-only listener. TLS terminates at Zodex on the PC, not at the relay. The hostname is public; chats require a paired device token. Stopping sharing closes the foreground forwarder. Private mode uses TCP 46327 on the selected adapter. Guest Wi-Fi may isolate clients.

## PC tasks

On your PC, open **Workspace → Sync → Enable PC builds** beside the paired phone. Confirm once. On Android, **New chat** now defaults to **Build**. Each chat gets its own folder under **Documents → Zodex → Mobile** on first send. Follow-ups edit that same project. Open the chat in desktop Sync and click **Open folder** to see the files. Deleting a chat does not delete the project. To work in an existing folder instead, use **Choose project** on the PC. Each task belongs to the initiating device and is visible in desktop Sync.

In an older text chat, tap **Text only → Continue in Build on PC** to start a separate build with up to 12 recent messages. This copies text context, not the original desktop project or attachments.

The bundled app server uses the desktop configuration, workspace-write sandbox, and on-request user approval policy. A task can edit files and run commands. One task runs at a time for up to 15 minutes; recent conversation history accompanies follow-ups. You can leave the chat and check back. Tap the square to stop, or use **Revoke tasks** on the PC. Stopping does not undo edits. Changing projects requires a new task chat. Project permission persists until revoked or unpaired. Stopping sharing cancels active tasks.

Allow Android notifications for alerts during a phone task. Tap **Review request** in Zodex to inspect a command, file change, permission or question. Only the initiating phone can answer, once per request. Additional permission grants are limited to the current turn. The phone checks for requests while a task is running; offline or restricted background activity can delay alerts. Windows UAC, other applications, external sign-ins and separate desktop conversations are outside this approval channel.

## Updates and signing

The app checks public releases at launch at most once every six hours. **Menu → Check for updates** checks on demand. After you choose Update, Android may ask you to allow installs from Zodex. Return and tap Update again. The app verifies the GitHub digest, size, package name, version and signing identity before opening the Android installation prompt.

On Windows use JDK 21, Python 3, and Android SDK Platform 35 plus Build Tools 35.0.0. Set `ANDROID_HOME` to the SDK root. Run `py android/build.py` to build and verify. A new independent distribution must run `py android/build.py --init-signing` once. Keep the same signing key for all future updates. The key and Windows user-protected password file live outside the checkout at `%LOCALAPPDATA%\ZodexSigning`. Back up the signing identity securely before reinstalling Windows; copying the DPAPI file alone to another Windows profile does not recover its password. Never commit signing files.

Increase `versionCode` and `versionName` in the manifest. Sign and verify the APK, then publish `Zodex-Android-N.apk` as a GitHub release with tag `android-N`, where N is the new numeric version code. Mark Android-only releases as prereleases so the desktop stable updater continues to see only desktop packages. The Android app checks the last 30 releases, including this dedicated Android channel.

## QR encoder

`app/webview/assets/qrcode.mjs` comes from `qrcode-generator` 2.0.4. Copyright (c) 2009 Kazuhiko Arase.

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
