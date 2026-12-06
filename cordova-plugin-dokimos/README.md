# Dokimos native Android plugin

A local Cordova plugin; no subscription, runtime cloud request, or Google Play
Services dependency is required for the face detector. Uses Android Camera2,
MediaPipe Tasks Vision and a bundled Apache-2.0 BlazeFace model. Requires Android
API 24 or newer and Cordova Android 14 or newer.

Read [API types](types/index.d.ts), [proctoring](../docs/PROCTORING.md),
[privacy](../docs/PRIVACY.md), and [model provenance](assets/NOTICE.md).

```js
const native = cordova.plugins.dokimos;
const permission = await native.requestCameraPermission();
if (!permission.granted) throw new Error('Camera permission required');
const unsubscribe = native.subscribe(event => {
    // Persist flags through the backend. Acknowledge only after successful receipt.
    // `status` is ephemeral and must not be treated as an accusation.
});
await native.start({
    sessionId: `${siteId}:${serverSession.id}`,
    serverTimeMs: serverSession.servertime * 1000,
    proctoring: true
});
// After submission or leaving the examination:
await native.stop();
await unsubscribe();
```

`start` resolves only after camera frames have been successfully processed by the
actual detector. The UI must separately check `status.details.faceCount === 1`
and `status.details.obstructed === false` before allowing a proctored attempt.
For a server-approved accommodation, `proctoring: false` enables examination
security without claiming a camera is running. Never let a student override a
server policy locally.

`pauseCamera()` explicitly releases the front camera for handwritten-answer
capture; `resumeCamera()` resolves only after new inference succeeds. Security
flags remain enabled. Both transitions create reviewable events.

`secureSet`, `secureGet`, `secureRemove`, and `secureClearPrefix` manage UTF-8 strings in atomic,
AES-256-GCM records under Android's no-backup files directory. Keys are protected
by the Android Keystore. Scope storage keys by site, authenticated user, and
attempt. No in-memory or cleartext fallback is provided when encryption fails.
Do not store image base64 exceeding the 8 MiB record limit. An encrypted key index
is persisted before a new payload; account cleanup removes payloads before updating
the index. This ordering makes interruption safe to retry without orphaning newly
written sensitive records. `secureClearPrefix("dokimos:" + siteId + ":")` erases one
account's drafts, grants and caches. Stop monitoring first, and separately acknowledge
that account's queued native events. The device identifier and other accounts remain.
The index is bounded to 20,000 keys. Never use an empty prefix; the plugin rejects it.

`pendingEvents()` returns encrypted, unacknowledged events from this device.
Filter by the authenticated site/session before sending. `acknowledgeEvents(ids)`
removes only explicit acknowledged IDs. The queue keeps at most 5,000 events and
retains unacknowledged events for up to seven days. Full storage generates a
`storage_error` event so the app can pause and ask for assistance, not silently
claim events were saved. Event IDs are UUIDs; the server should deduplicate them.
Event timestamps advance from the authenticated `serverTimeMs` anchor using the
Android monotonic clock. They remain client assertions; backend receipt and
examination deadlines are authoritative.

## Validation

```sh
npm test --prefix cordova-plugin-dokimos
```

The tests cover bridge failure propagation, explicit event acknowledgements and
sustained absence/multiple-face/head/obstruction thresholds, cooldown, observation
gaps, policy validation, encrypted-record indexing, cross-account erasure and interrupted cleanup retries. Camera, Keystore, permissions, screenshot blocking,
background/resume, kiosk and rotation additionally require Android device testing.
An APK compile is not evidence that these device behaviors have passed.
