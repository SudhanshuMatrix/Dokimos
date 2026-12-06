# Bundled model attribution

`blaze_face_short_range.tflite` is the unmodified Google MediaPipe BlazeFace short-range,
float16, model version 1. Copyright Google / MediaPipe authors. Distributed under the
Apache License 2.0, reproduced in `../LICENSE`. The accompanying Google model card
explicitly identifies this license and describes intended uses and limitations.

- Source: https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite
- Model card: https://storage.googleapis.com/mediapipe-assets/MediaPipe%20BlazeFace%20Model%20Card%20(Short%20Range).pdf
- SHA-256: `b4578f35940bf5a1a655214a1cce5cab13eba73c1297cd78e1a04c2380b0152f`
- Retrieved: 2026-12-06
- Runtime: `com.google.mediapipe:tasks-vision:1.0.0` (Apache-2.0 and its transitive notices).
- Runtime source: https://github.com/google-ai-edge/mediapipe

The model is included with the APK. Examination-time inference does not download a
model or send frames to a third party. Code that adapts output into Dokimos events is
new Dokimos code. No change is made to model weights.

Before upgrading MediaPipe, inspect the release's dependencies and notices and test
native ABI and 16 KiB page compatibility on supported Android versions.
