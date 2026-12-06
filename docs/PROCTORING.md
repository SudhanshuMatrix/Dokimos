# Dokimos proctoring

## What is implemented

The Android Cordova plugin uses the front camera through Camera2. It runs the
bundled MediaPipe BlazeFace short-range detector locally, at a maximum of five
sampled frames per second. Camera frames and keypoint coordinates are transient
memory objects; this implementation does not record or upload video, photographs,
face embeddings, or audio. A small native camera preview stays visible while
monitoring is active.

The plugin reports sustained face absence, multiple faces, basic head deviation,
and likely camera obstruction. It also reports Android activity pause/resume,
split-screen entry, camera permission failures, analysis failures, and explicit
camera handoff for answer photographs. These are review signals. The plugin has
no grading, disqualification, identity-matching, or punitive decision function.

| Observation | Default duration | Interpretation |
| --- | ---: | --- |
| No detected face | 5 seconds | A face is not currently detected, for any reason |
| Multiple detected faces | 1.5 seconds | More than one face-like region is detected |
| Head deviation | 5 seconds | Eye-line roll exceeds 30° or normalized lateral nose offset exceeds 0.4 |
| Likely obstruction | 3 seconds | The sampled luminance is unusually dark, bright or uniform |
| Repeated flag cooldown | 15 seconds | Suppresses repeated flags of the same type |

Durations and geometric thresholds (`maxRollDegrees`, `maxNoseOffset`) are configured when starting a monitoring session. Evidence must be
continuous: a camera observation gap over two seconds or a lifecycle pause resets
its duration counter. An obstruction does not simultaneously create an absence
flag. The detector confidence threshold is 0.6. Multiple faces, a long pause,
lighting, eyeglasses, camera angle, coverings, disabilities, skin tone, and device
quality can affect detections. Preflight checks and human review are mandatory.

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
2. Query capabilities and request camera permission. `start()` fails if the
   camera, permission, model, inference, or recovery storage is unavailable.
3. Preflight uses a session ID prefixed with `preflight:`. Read a successful
   `status` event and require one unobstructed face. Preflight events must not be
   submitted as evidence for a real attempt; acknowledge them locally after use.
4. For an examination, use `${siteId}:${serverSession.id}` as the native session ID.
   `start()` resolves only after a real inference, not after merely opening a
   permission dialog. Policy comes from the Moodle extension. The app supplies
   authenticated `serverTimeMs`, and native event timestamps advance from that
   anchor with Android monotonic time, so changing the device wall clock does not
   shift an event between upload retries.
5. `FLAG_SECURE` restricts screenshots and recordings of the app window. The
   plugin requests immersive full-screen mode, keeps the screen awake and clears
   the app-accessible clipboard on entry. The examination WebView handles
   copy/paste/cut restrictions. These do not prevent external photography,
   compromised operating systems, external displays in every configuration, or
   access to other apps on unmanaged devices.
6. `onPause` closes the camera and records an activity-pause event. `onResume`
   starts a fresh camera verification, and camera errors remain visible to the
   app. The native preview and camera are removed on stop/reset/destroy.
7. `pauseCamera()` / `resumeCamera()` allow the handwritten-answer capture flow to
   own the camera temporarily. Both transitions and lifecycle interruptions are
   tagged for review; the secure window flag stays enabled.
8. Optional kiosk mode requires institution management to allowlist Dokimos for
   Android lock task. If `DevicePolicyManager.isLockTaskPermitted()` is false,
   starting a kiosk-required session is rejected. There is no fallback claiming
   that an unmanaged device is locked down.

Permission rejection, camera error and storage error must pause entry or expose a
clear recovery route in the app. Do not convert these failures to passing device
checks or automatically fail the student.

## Review, retention and accessibility

Server policies and Moodle capabilities control examiner access to events. Review
records should contain the event, examiner decision, reason and timestamp. Show
uncertainty and allow student explanation or an appeal. An AI flag alone must not
change a grade or disqualify a student.

Configure retention in the Moodle plugin and run Moodle cron. Native pending
metadata is encrypted, acknowledged explicitly after server receipt, scoped to
site/session, and expires after seven days. The device queue is bounded to 5,000
events and reports an error if it cannot safely persist more. No frames are
included in that queue. See [PRIVACY.md](PRIVACY.md).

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
