# Dokimos proctoring

## What is implemented

The Android Cordova plugin uses the front camera through Camera2. It runs the
bundled MediaPipe BlazeFace short-range detector locally, at a maximum of five
sampled frames per second. Camera frames and keypoint coordinates are transient
memory objects. The proctoring monitor does not record or upload those frames,
face embeddings, or audio. Student-chosen answer photographs use a separate
Moodle upload flow and have different storage behavior. A small native camera
preview stays visible while monitoring is active.

The plugin reports sustained face absence, multiple faces, basic head deviation,
and likely camera obstruction. It also reports Android activity pause/resume,
split-screen entry, camera permission failures, analysis failures, and explicit
camera handoff for answer photographs. These are review signals. The plugin does
not grade, disqualify or identify a student. The protected examination runtime
also enforces the temporary lock and creator recovery process described below.

The standard Moodle policy and the native API's fallback values are different.
The mobile examination runtime supplies the current server policy explicitly:

| Observation | Standard examination setting | Native API fallback | Interpretation |
| --- | ---: | ---: | --- |
| No detected face | 10 seconds | 5 seconds | A face is not currently detected, for any reason |
| Multiple detected faces | 3 seconds | 1.5 seconds | More than one face-like region is detected |
| Head deviation | 10 seconds | 5 seconds | Eye-line roll exceeds 30° or normalized lateral nose offset exceeds 0.4 |
| Likely obstruction | 10 seconds, follows face-absence setting | 3 seconds | Sampled luminance is unusually dark, bright or uniform |
| Repeated flag cooldown | 10 seconds per event type | 15 seconds | Suppresses repeated observations of the same type |

Moodle policy controls absence, multiple-face and head-deviation durations from
1 to 300 seconds, plus the roll and offset limits. The current mobile integration
uses the absence duration for obstruction and a fixed 10-second cooldown; those
two values do not have separate administrator settings. Native callers can pass
`maxRollDegrees`, `maxNoseOffset`, the duration thresholds and `cooldownMs`.

Evidence must be continuous: a camera observation gap over two seconds or a
lifecycle pause resets its duration counter. An obstruction does not simultaneously
create an absence flag. The detector confidence threshold is 0.6. Multiple faces,
a long pause, lighting, eyeglasses, camera angle, coverings, disabilities, skin
tone and device quality can affect detections. Preflight checks and human review
are mandatory.

Head deviation is a simple geometric estimate based on the detector's approximate
eye and nose keypoints. Eye-line roll is measured in degrees. The lateral nose
offset is a relative proxy; it is **not calibrated yaw or pitch**, gaze tracking,
attention measurement, or proof of misconduct. Obstruction detection is a pixel
heuristic and may also flag dim lighting or a plain scene. Institutions should
test these policies with their students and provide accommodations.

## Optional capabilities not implemented

Gaze estimation, prohibited-object/phone detection, face recognition, liveness
checks, and registration-photograph matching are not implemented. Capabilities
report these as false. No screen scanning, microphone monitoring or remote
proctor feed is provided. Detection of an app pause cannot reliably identify
which other application was opened or distinguish every interruption cause.

## Lifecycle and security

1. Display the institution's policy and obtain the required consent before camera
   permission. Students denied access must have an accommodation/help path.
2. Query capabilities and request camera permission. A camera-required `start()`
   rejects unavailable permission, camera, model or inference. Capabilities report
   available native components; successful encrypted reads/writes are also needed
   before a device grant can be stored. Storage failures are surfaced explicitly,
   without a plaintext fallback.
3. Preflight uses a session ID prefixed with `preflight:` and requires one
   unobstructed face across at least 1.5 seconds of fresh observations. A gap over
   2.5 seconds or a lifecycle/error event invalidates a previous pass. Preflight
   events are not examination evidence and are acknowledged locally after use.
4. For an examination, use `${siteId}:${serverSession.id}` as the native session ID.
   `start()` resolves only after a real inference, not after merely opening a
   permission dialog. Policy comes from the Moodle extension. The app supplies
   authenticated `serverTimeMs`, and native event timestamps advance from that
   anchor with Android monotonic time, so changing the device wall clock does not
   shift an event between upload retries.
5. `FLAG_SECURE` restricts screenshots and recordings of the app window. The
   plugin requests immersive full-screen mode and keeps the screen awake. When
   the policy enables clipboard restrictions, it clears the app-accessible
   clipboard on entry. The examination WebView handles
   copy/paste/cut restrictions. These do not prevent external photography,
   compromised operating systems, external displays in every configuration, or
   access to other apps on unmanaged devices.
6. `onPause` closes the camera and records an activity-pause event. `onResume`
   starts a fresh camera verification, and camera errors remain visible to the
   app. The native preview and camera are removed on normal stop/reset/destroy.
   Abrupt process termination may prevent a final lifecycle event; it must not be
   interpreted as proof that monitoring continued through that gap.
7. `pauseCamera()` / `resumeCamera()` allow the handwritten-answer capture flow to
   own the camera temporarily. Both transitions and lifecycle interruptions are
   tagged for review; the secure window flag stays enabled.
8. The native API supports managed-device kiosk mode when institution management
   allowlists Dokimos for Android lock task. If
   `DevicePolicyManager.isLockTaskPermitted()` is false, a kiosk request is rejected.
   The current app runtime passes `kiosk: false`: an administrator policy/UI for
   enabling it is not implemented. Institutions must integrate and validate that
   native option before claiming a kiosk-required examination. Unmanaged devices
   are not locked down.

Permission rejection, camera error and storage error must pause entry or expose a
clear recovery route in the app. The examination runtime disables editing during
protection loss and keeps the deadline running. Fresh inference can restore a
camera interruption; storage errors require an explicit retry. Three qualifying
face events in an unlock cycle trigger a temporary answering lock. Neither a
lock nor a device failure automatically changes the examination grade.

An application cannot transmit a final submission while it is offline, terminated,
or powered off. Moodle remains responsible for the effective deadline and overdue
attempt processing through cron. Reopening a protected attempt requires online
session validation; recovered local drafts are not proof of timely server receipt.

## Protected-attempt locks and creator recovery

A protected attempt locks after **300 seconds away from foreground monitoring**,
or when the server has not received foreground monitoring contact for 300 seconds.
This includes a prolonged closed or disconnected app: reopening it does not erase
the missing-contact interval. Three new qualifying face events in the current
unlock cycle also lock the attempt. These are sustained detector events, not three
individual video frames. Events received while backgrounded do not count as face
anomalies. The face-event count resets after a successful unlock.

The policy's `warningsbeforeflag` setting controls only the advisory review
highlight for examiners. Its editable 1–100 range does not change the fixed
three-event or 300-second attempt-lock limits shown in the policy form.

A lock preserves saved answers and local recovery drafts. It does **not** pause
Moodle's original time limit, extend the examination window, or reverse a final
submission. Moodle can still end or auto-submit an overdue attempt. The lock does
not itself change grades, disqualify the participant, or establish misconduct.
An examiner must consider accessibility, device faults and connectivity before
deciding what happened.

The examiner review page lists lock reasons and face-event counts. Only the
examination's recorded creator teacher, while still authorized to manage that
quiz and access the participant, can generate a recovery code. Other reviewers
can assess events but cannot unlock the participant. New quizzes record their
creator automatically. Older quizzes without a creator record need a **site
administrator's explicit assignment** to the verified, active teacher; teachers
cannot claim legacy examinations themselves.

On **Manage unlock**, the creator generates a code for the displayed student and
Moodle attempt. The code is displayed once in that POST response, expires after
ten minutes, and can be consumed only once. A replacement invalidates the previous
unused code. The creator can enter it on the same teacher page to unlock that
attempt directly, or share it privately with that student for entry in the app.
Codes cannot unlock another student or attempt and cannot reopen a finished or
expired Moodle attempt. Do not put them in URLs, review notes, screenshots or logs.

## Browser camera monitoring

The browser bridge uses local camera inference and encrypted IndexedDB storage
when those capabilities are available. It needs a secure browser context
(`https://` or localhost), camera permission and successful preflight. Camera
processing remains local; browser storage keys have browser-profile protections,
not Android Keystore protections. Closing or clearing that profile can remove
unsynchronized work.

Browsers cannot enforce Android `FLAG_SECURE` or prevent operating-system
screenshots. The policy checkbox **Require screenshot-blocking secure window
(Android only)** must be off for a browser examination; leaving it on blocks
browser entry. Disabling this requirement does not disable camera checks or the
lock thresholds. Browser camera, focus and lifecycle behavior still need testing
in the institution's supported browsers before a real examination.

## Review, retention and accessibility

Server policies and Moodle capabilities control examiner access to events. Review
records should contain the event, examiner decision, reason and timestamp. Show
uncertainty and allow student explanation or an appeal. An AI flag alone must not
change a grade or disqualify a student.

Configure retention in the Moodle plugin and run Moodle cron. Native pending
metadata is encrypted, acknowledged explicitly after server receipt, scoped to
site/session, and filtered for seven-day retention whenever the queue is accessed.
That local filter uses the device's wall clock and is not an Android background
purge job; unused devices can retain encrypted records until the next queue access.
Server-side retention is a separate Moodle cron task. The device queue is bounded
to 5,000 events and reports an error if it cannot safely persist more. No frames
are included in that queue. See [PRIVACY.md](PRIVACY.md).

Support server-approved camera exemptions, additional time, alternate assessment
formats, and movement/visual accommodations. A camera exemption uses native
`proctoring: false`; it does not simulate successful face monitoring.

## Model, runtime and verification

- Pinned runtime: `com.google.mediapipe:tasks-vision:1.0.0`.
- Bundled model: BlazeFace short-range float16 version 1, 229,746 bytes.
- SHA-256: `b4578f35940bf5a1a655214a1cce5cab13eba73c1297cd78e1a04c2380b0152f`.
- [Official detector documentation](https://ai.google.dev/edge/mediapipe/solutions/vision/face_detector).
- [Original model card](https://storage.googleapis.com/mediapipe-assets/MediaPipe%20BlazeFace%20Model%20Card%20(Short%20Range).pdf), retained in the source tree.
- [Source and license provenance](../cordova-plugin-dokimos/assets/NOTICE.md).
- [Android FLAG_SECURE](https://developer.android.com/reference/android/view/WindowManager.LayoutParams#FLAG_SECURE).
- [Android lock task mode](https://developer.android.com/work/dpc/dedicated-devices/lock-task-mode).

Automated Java tests exercise the event state machine and observation-gap
handling; Node tests exercise the Cordova bridge and failures. Camera quality,
preview rotation, actual secure-window behavior, Android permissions, Keystore
recovery, and kiosk behavior require physical-device verification. Test API 24,
29, 33 and 36; portrait and landscape; phone and tablet; bright/dim lighting;
permission refusal/revocation; background/resume; multi-window; storage exhaustion;
and photo capture. Keep supported device results in the release report. An APK
build alone does not validate proctoring effectiveness.
