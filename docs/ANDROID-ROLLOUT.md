# Android Sync rollout

## Capacity model

Size for **one Windows profile**, not a fleet on one server. Each desktop runs its own HTTPS listener, reads local history and saves each shared conversation as JSON. Paired phones share that PC's resources. The listener allows 24 connections, but the desktop admits only three simultaneous text replies, one pending reply per chat and one PC build at a time. Connections are not a supported-device count.

`android/chat.html` refreshes the list every 4.5 seconds when visible, skips busy or overlapping polls and fetches a changed open chat. Four foreground phones therefore generate about 0.89 scheduled lists/s per PC, plus changes and user actions. Even 10,000 such desktops would spread about 8,900 scheduled lists/s across 10,000 listeners. That arithmetic says nothing about shared provider quotas, relay capacity or APK distribution.

## Reproduce locally

From the repository root on Windows with Node 26 and Windows PowerShell (certificate creation and DPAPI):

```powershell
node tests/mobile-soak.cjs          # 14 cycles, about one minute
node tests/mobile-soak.cjs 800      # one hour
node tests/mobile-soak.cjs 6400     # eight hours
```

The standalone script creates a temporary profile, binds only `127.0.0.1` on a dynamically selected port and uses four independent HTTPS agents with fresh pairings. It checks the desktop certificate fingerprint. The provider is an in-process 900 ms timer returning about 2 KB of synthetic text. No account setup, network service, API key, build worker or tunnel is needed. Normal exit and assertion failures remove the fixture. A forced process kill may leave a `zodex-soak-*` directory in the system temp folder.

After seeding 100 copied chats, four phones send at once to separate new conversations. Three must succeed and one must get 429. A stale revision must get 409. Then one phone per cycle sends to a shared thread while the other three refresh; the sender refreshes after its reply. This deliberately busy pattern gives each phone a turn every 18 s. A new thread starts every 40 cycles to bound transcript size. Every fetched transcript is compared with expected roles and text. After a listener restart all four pairings must recover the final thread, and every written thread is checked from disk through the desktop API.

## Measured baseline

One default run on Windows 10.0.26300, Intel Core i5-11600KF, Node v26.8.1 passed. The burst and 14 cycles took 63.93 s, excluding setup and restart. Across the entire run, 116 requests returned 114 successes, one expected 409 and one expected 429. The simulated provider handled 17 calls with peak concurrency three. No poll deadlines were missed. All four phones reconnected and transcript checks passed.

Successful HTTPS calls, including pairing and post-restart reads, timed through JSON parsing (milliseconds, nearest-rank percentiles):

| Operation | Samples | p50 | p95 | Max |
| --- | ---: | ---: | ---: | ---: |
| Pair | 4 | 6.6 | 16.8 | 16.8 |
| List | 60 | 2.8 | 11.8 | 12.0 |
| Chat | 33 | 2.1 | 3.4 | 3.7 |
| Send | 17 | 912.1 | 930.4 | 930.4 |

This is a short loopback baseline. With fewer than 20 samples, p95 equals the maximum. The hour and overnight runs remain release checks.

## Release gates

1. Run `node --test tests/mobile.test.cjs` and the short benchmark on the candidate desktop. Require zero unexpected responses, mismatched messages, missed poll deadlines or failed reconnects. Expect exactly one intentional 409 and one 429. Reject any extra provider calls. On comparable hardware use p95 list/chat below 250 ms each and p95 send below 1,500 ms including the simulated delay as provisional loopback budgets. Check the JSON manually for latency; correctness and deadline failures exit nonzero.
2. Before widening rollout, repeat for an hour and run overnight for listener, storage or history changes. Record process private bytes, handles, CPU and disk space every minute with Windows Performance Monitor. Investigate sustained growth after warm-up against the growing fixture size. Block on hangs, resource exhaustion, failed cleanup or budget regressions.
3. Verify the signed candidate on Android 9 and a current Android version with disposable profiles. Exercise fresh pairing, upgrade with an existing pairing, resume after sleep or Wi-Fi loss, desktop restart, removal, build review/stop, attachments and large native histories. Confirm another phone cannot read private builds. Test relay mode separately before enabling it for a cohort. Loopback does not measure WebView rendering, battery use, physical networks, relay behavior, native session scans or real model latency.

## Staging and monitoring

Build with `py -B android/build.py --tag android-13` and run `py -B tests/android-packaged.py android/build/Zodex-Android-13.apk` with Python Playwright and Chromium. This checks the bundled chat UI against a simulated native bridge. It does not exercise Android services. Use `android-13-rc` for opt-in testing: the updater only accepts exact numeric `android-N` tags. If any signed bytes change after distribution, increment the version code before publishing a replacement. Once the gates pass, publish the identical APK under the numeric tag, verify its public SHA-256 and then update the `android-update.json` asset of the `android-channel` prerelease. This small file is a fallback for REST rate limits; keep it aligned with the public numeric release, never the test tag.

Start with internal testers, then a small opt-in cohort for at least 24 hours before general distribution. Keep the previous compatible desktop and signed Android build available; verify the recovery path before expanding. For manual releases, stage by invitation rather than assuming a percentage rollout service.

Collect opt-in, aggregate counts by build and connection mode: pairing successes/attempts, reconnects within two foreground polls after reachability returns, stale conflicts (409), busy responses (429), timeouts, 5xx, crashes and ANRs. Track list/chat p95 separately from provider time. Use tester reports and local diagnostics; this benchmark installs no telemetry. Never collect invite URLs, device tokens, chat bodies, file paths or provider keys.

Pause expansion for any confirmed lost/duplicated turn, cross-device private data exposure or failed revocation. Also pause if unexpected 5xx/timeouts exceed 1% over 100+ sync requests or two testers reproduce a reconnect failure. For smaller samples review each failure. Stop distribution, disable sharing on affected PCs if needed, restore a compatible desktop or issue a higher-version signed Android fix, and repeat the gates before resuming.
