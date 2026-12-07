// SPDX-License-Identifier: Apache-2.0
package org.dokimos.exam;

import android.Manifest;
import android.app.Activity;
import android.app.admin.DevicePolicyManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.pm.PackageManager;
import android.graphics.Matrix;
import android.graphics.RectF;
import android.graphics.SurfaceTexture;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.TextureView;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.widget.FrameLayout;
import org.apache.cordova.CallbackContext;
import org.apache.cordova.CordovaPlugin;
import org.apache.cordova.PluginResult;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.InputStream;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;

public final class DokimosPlugin extends CordovaPlugin {
    private static final int CAMERA_REQUEST = 42871;
    private static final String EVENTS_KEY = "__native_events";
    private static final long EVENT_RETENTION_MS = 7L * 24 * 60 * 60 * 1000;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Object eventsLock = new Object();
    private volatile CallbackContext eventCallback;
    private CallbackContext permissionCallback;
    private CallbackContext startCallback;
    private CallbackContext resumeCallback;
    private EncryptedStore store;
    private FaceMonitor monitor;
    private TextureView preview;
    private ProctoringState state;
    private volatile String sessionId = "";
    private volatile long beganAt;
    private volatile long timestampAnchor;
    private volatile boolean active;
    private boolean proctoring;
    private boolean cameraReady;
    private boolean photoPaused;
    private boolean activityPaused;
    private boolean kiosk;
    private boolean previousSecure;
    private boolean previousKeepScreen;
    private int previousSystemUi;
    private boolean lastSplitScreen;
    private long lastStatus;
    private double maxRollDegrees = 30;
    private double maxNoseOffset = 0.4;
    private JSONObject previewRect;
    private volatile int generation;

    @Override protected void pluginInitialize() {
        try { store = new EncryptedStore(cordova.getActivity()); }
        catch (Exception ignored) { /* All storage-dependent operations fail explicitly. */ }
    }

    @Override public boolean execute(String action, JSONArray args, CallbackContext callback) throws JSONException {
        switch (action) {
            case "capabilities":
                callback.success(object("platform", "android", "faceDetection", modelAvailable() && FaceMonitor.hasFrontCamera(cordova.getActivity()),
                        "encryptedStorage", store != null, "secureScreen", true, "managedKiosk", kioskAllowed(),
                        "cameraPermission", cameraPermission(), "apiLevel", Build.VERSION.SDK_INT,
                        "gazeDetection", false, "identityVerification", false, "objectDetection", false));
                return true;
            case "requestCameraPermission":
                main.post(() -> requestPermission(callback));
                return true;
            case "start":
                JSONObject options = args.getJSONObject(0);
                main.post(() -> start(options, callback));
                return true;
            case "stop":
                main.post(() -> stop(callback::success));
                return true;
            case "setPreview":
                JSONObject rectangle = args.getJSONObject(0);
                main.post(() -> {
                    try { validateRect(rectangle); previewRect = rectangle; layoutPreview(); callback.success(); }
                    catch (Exception error) { fail(callback, "INVALID_PREVIEW", "Preview must fit within the WebView"); }
                });
                return true;
            case "pauseCamera":
                main.post(() -> {
                    if (!active || !proctoring) { fail(callback, "NO_ACTIVE_CAMERA", "No proctored examination is active"); return; }
                    photoPaused = true;
                    closeCamera(callback::success);
                    emit("camera_paused", object("reason", "answer_photo"), true);
                });
                return true;
            case "resumeCamera":
                main.post(() -> {
                    if (!active || !proctoring || activityPaused) {
                        fail(callback, "NO_ACTIVE_CAMERA", "Return to the active examination before resuming the camera"); return;
                    }
                    if (cameraReady && !photoPaused) { callback.success(); return; }
                    if (resumeCallback != null) { fail(callback, "CAMERA_STARTING", "Camera verification is already pending"); return; }
                    photoPaused = false;
                    resumeCallback = callback;
                    openPreview();
                });
                return true;
            case "subscribe":
                if (eventCallback != null) { eventCallback.sendPluginResult(new PluginResult(PluginResult.Status.NO_RESULT)); }
                eventCallback = callback;
                PluginResult listening = new PluginResult(PluginResult.Status.NO_RESULT);
                listening.setKeepCallback(true);
                callback.sendPluginResult(listening);
                return true;
            case "unsubscribe":
                if (eventCallback != null) { eventCallback.sendPluginResult(new PluginResult(PluginResult.Status.NO_RESULT)); }
                eventCallback = null;
                callback.success();
                return true;
            case "secureGet": case "secureSet": case "secureRemove": case "secureClearPrefix":
            case "pendingEvents": case "acknowledgeEvents":
                cordova.getThreadPool().execute(() -> storageAction(action, args, callback));
                return true;
            default: return false;
        }
    }

    private void storageAction(String action, JSONArray args, CallbackContext callback) {
        try {
            if (store == null) { throw new IllegalStateException("Encrypted storage unavailable"); }
            if (action.equals("pendingEvents")) {
                synchronized (eventsLock) {
                    JSONArray events = readEvents();
                    for (int i = 0; i < events.length(); i++) { events.getJSONObject(i).remove("_queuedAt"); }
                    callback.success(events);
                }
                return;
            }
            if (action.equals("acknowledgeEvents")) {
                JSONArray ids = args.getJSONArray(0);
                Set<String> acknowledged = new HashSet<>();
                for (int i = 0; i < ids.length(); i++) { acknowledged.add(ids.getString(i)); }
                synchronized (eventsLock) {
                    JSONArray previous = readEvents();
                    JSONArray retained = new JSONArray();
                    for (int i = 0; i < previous.length(); i++) {
                        JSONObject event = previous.getJSONObject(i);
                        if (!acknowledged.contains(event.getString("id"))) { retained.put(event); }
                    }
                    store.put(EVENTS_KEY, retained.toString());
                }
                callback.success();
                return;
            }
            String key = args.getString(0);
            if (key.startsWith("__native_")) { throw new IllegalArgumentException("Reserved storage key"); }
            if (action.equals("secureGet")) {
                String value = store.get(key);
                callback.sendPluginResult(value == null ? new PluginResult(PluginResult.Status.OK, (String) null)
                        : new PluginResult(PluginResult.Status.OK, value));
            } else if (action.equals("secureSet")) {
                store.put(key, args.getString(1));
                callback.success();
            } else if (action.equals("secureClearPrefix")) {
                store.clearPrefix(key);
                callback.success();
            } else {
                store.remove(key);
                callback.success();
            }
        } catch (Exception error) { fail(callback, "STORAGE_FAILED", "Encrypted data could not be read or written; do not discard unsynchronized answers"); }
    }

    private boolean modelAvailable() {
        try (InputStream stream = cordova.getActivity().getAssets().open("dokimos/blaze_face_short_range.tflite")) {
            return stream.available() > 1024;
        } catch (Exception ignored) { return false; }
    }

    private boolean cameraPermission() { return cordova.hasPermission(Manifest.permission.CAMERA); }
    private boolean kioskAllowed() {
        DevicePolicyManager manager = (DevicePolicyManager) cordova.getActivity().getSystemService(Context.DEVICE_POLICY_SERVICE);
        return manager != null && manager.isLockTaskPermitted(cordova.getActivity().getPackageName());
    }

    private void requestPermission(CallbackContext callback) {
        if (cameraPermission()) { callback.success(object("granted", true)); return; }
        if (permissionCallback != null) { fail(callback, "PERMISSION_PENDING", "A camera permission request is already pending"); return; }
        permissionCallback = callback;
        cordova.requestPermission(this, CAMERA_REQUEST, Manifest.permission.CAMERA);
    }

    @Override public void onRequestPermissionResult(int requestCode, String[] permissions, int[] results) {
        if (requestCode != CAMERA_REQUEST || permissionCallback == null) { return; }
        boolean granted = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
        permissionCallback.success(object("granted", granted));
        permissionCallback = null;
        if (!granted && active) { emit("permission_denied", object("permission", "camera"), true); }
    }

    private void start(JSONObject options, CallbackContext callback) {
        if (active || startCallback != null) { fail(callback, "SESSION_ACTIVE", "An examination session is already active"); return; }
        try {
            String requestedId = options.getString("sessionId");
            if (!requestedId.matches("[A-Za-z0-9._:-]{1,256}")) { throw new IllegalArgumentException("Invalid session identifier"); }
            if (store == null) { fail(callback, "STORAGE_UNAVAILABLE", "Encrypted recovery storage is unavailable"); return; }
            boolean wantsCamera = options.optBoolean("proctoring", true);
            if (wantsCamera && !cameraPermission()) { fail(callback, "PERMISSION_DENIED", "Camera permission is required"); return; }
            if (wantsCamera && (!modelAvailable() || !FaceMonitor.hasFrontCamera(cordova.getActivity()))) {
                fail(callback, "PROCTORING_UNAVAILABLE", "This device cannot provide the required front-camera verification"); return;
            }
            boolean wantsKiosk = options.optBoolean("kiosk", false);
            if (wantsKiosk && !kioskAllowed()) {
                fail(callback, "KIOSK_NOT_PERMITTED", "Kiosk mode requires an institution-managed device with Dokimos allowlisted"); return;
            }
            JSONObject thresholds = options.optJSONObject("thresholds");
            if (thresholds == null) { thresholds = new JSONObject(); }
            maxRollDegrees = thresholds.optDouble("maxRollDegrees", 30);
            maxNoseOffset = thresholds.optDouble("maxNoseOffset", 0.4);
            if (!Double.isFinite(maxRollDegrees) || maxRollDegrees < 5 || maxRollDegrees > 90
                    || !Double.isFinite(maxNoseOffset) || maxNoseOffset < 0.05 || maxNoseOffset > 2) {
                throw new IllegalArgumentException("Head geometry thresholds outside supported range");
            }
            state = new ProctoringState(thresholds.optLong("absenceMs", 5000), thresholds.optLong("multipleFacesMs", 1500),
                    thresholds.optLong("headDeviationMs", 5000), thresholds.optLong("obstructionMs", 3000), thresholds.optLong("cooldownMs", 15000));
            previewRect = options.optJSONObject("preview");
            if (previewRect != null) { validateRect(previewRect); }
            sessionId = requestedId;
            beganAt = SystemClock.elapsedRealtime();
            timestampAnchor = options.optLong("serverTimeMs", System.currentTimeMillis());
            if (options.has("serverTimeMs") && (timestampAnchor < 946684800000L || timestampAnchor > 4102444800000L)) {
                throw new IllegalArgumentException("Invalid server time anchor");
            }
            lastStatus = 0;
            proctoring = wantsCamera;
            photoPaused = false;
            activityPaused = false;
            active = true;
            startCallback = callback;
            applySecurity(options.optBoolean("secureScreen", true));
            kiosk = wantsKiosk;
            if (kiosk) { cordova.getActivity().startLockTask(); }
            if (options.optBoolean("blockClipboard", true)) { clearClipboard(); }
            lastSplitScreen = false;
            main.post(splitScreenCheck);
            if (proctoring) { openPreview(); }
            else { startCallback.success(object("active", true, "proctoring", false)); startCallback = null; }
        } catch (Exception error) {
            startCallback = null;
            stop();
            fail(callback, "SESSION_START_FAILED", "Invalid examination policy or native initialization failure");
        }
    }

    private void applySecurity(boolean secure) {
        Window window = cordova.getActivity().getWindow();
        previousSecure = (window.getAttributes().flags & WindowManager.LayoutParams.FLAG_SECURE) != 0;
        previousKeepScreen = (window.getAttributes().flags & WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) != 0;
        previousSystemUi = window.getDecorView().getSystemUiVisibility();
        if (secure) { window.addFlags(WindowManager.LayoutParams.FLAG_SECURE); }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 30 && window.getInsetsController() != null) {
            window.getInsetsController().hide(WindowInsets.Type.systemBars());
            window.getInsetsController().setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        } else {
            window.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
    }

    private void clearClipboard() {
        ClipboardManager manager = (ClipboardManager) cordova.getActivity().getSystemService(Context.CLIPBOARD_SERVICE);
        if (manager == null) { return; }
        if (Build.VERSION.SDK_INT >= 28) { manager.clearPrimaryClip(); }
        else { manager.setPrimaryClip(ClipData.newPlainText("", "")); }
    }

    private final Runnable splitScreenCheck = new Runnable() {
        @Override public void run() {
            if (!active) { return; }
            boolean split = cordova.getActivity().isInMultiWindowMode();
            if (split && !lastSplitScreen) { emit("split_screen", object("detected", true), true); }
            lastSplitScreen = split;
            main.postDelayed(this, 1000);
        }
    };

    private void validateRect(JSONObject rect) throws JSONException {
        for (String key : new String[] {"x", "y", "width", "height"}) {
            double value = rect.getDouble(key);
            if (Double.isNaN(value) || Double.isInfinite(value) || value < 0 || value > 10000) {
                throw new IllegalArgumentException("Invalid preview rectangle");
            }
        }
        if (rect.getDouble("width") < 32 || rect.getDouble("height") < 32) { throw new IllegalArgumentException("Preview is too small"); }
    }

    private void openPreview() {
        if (!active || !proctoring || photoPaused || activityPaused || monitor != null) { return; }
        if (!cameraPermission()) { cameraFailure("PERMISSION_DENIED", "Camera permission was revoked"); return; }
        if (preview == null) {
            preview = new TextureView(cordova.getActivity());
            preview.setContentDescription("Live front camera preview. Video stays on this device.");
            preview.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            FrameLayout container = (FrameLayout) cordova.getActivity().findViewById(android.R.id.content);
            container.addView(preview);
            layoutPreview();
        }
        final int run = ++generation;
        TextureView current = preview;
        if (current.isAvailable()) { startMonitor(current.getSurfaceTexture(), run); }
        else {
            current.setSurfaceTextureListener(new TextureView.SurfaceTextureListener() {
                @Override public void onSurfaceTextureAvailable(SurfaceTexture surface, int width, int height) {
                    if (run == generation) { startMonitor(surface, run); }
                }
                @Override public void onSurfaceTextureSizeChanged(SurfaceTexture surface, int width, int height) { }
                @Override public boolean onSurfaceTextureDestroyed(SurfaceTexture surface) {
                    if (monitor != null) { monitor.close(); monitor = null; }
                    if (state != null) { state.pause(); }
                    return true;
                }
                @Override public void onSurfaceTextureUpdated(SurfaceTexture surface) { }
            });
        }
        main.postDelayed(() -> {
            if (active && run == generation && !cameraReady) {
                cameraFailure("CAMERA_TIMEOUT", "Camera verification timed out");
            }
        }, 15000);
    }

    private void layoutPreview() {
        if (preview == null) { return; }
        float density = cordova.getActivity().getResources().getDisplayMetrics().density;
        FrameLayout.LayoutParams params;
        if (previewRect == null) {
            params = new FrameLayout.LayoutParams((int) (100 * density), (int) (132 * density), Gravity.END | Gravity.BOTTOM);
            params.setMargins((int) (16 * density), (int) (16 * density), (int) (16 * density), (int) (96 * density));
        } else {
            View browser = webView.getView();
            int[] location = new int[2];
            int[] parentLocation = new int[2];
            browser.getLocationOnScreen(location);
            ((View) preview.getParent()).getLocationOnScreen(parentLocation);
            int maxWidth = Math.max(32, browser.getWidth());
            int maxHeight = Math.max(32, browser.getHeight());
            int width = Math.min(maxWidth, (int) (previewRect.optDouble("width") * density));
            int height = Math.min(maxHeight, (int) (previewRect.optDouble("height") * density));
            params = new FrameLayout.LayoutParams(width, height, Gravity.TOP | Gravity.LEFT);
            params.leftMargin = location[0] - parentLocation[0] + Math.min(maxWidth - width, (int) (previewRect.optDouble("x") * density));
            params.topMargin = location[1] - parentLocation[1] + Math.min(maxHeight - height, (int) (previewRect.optDouble("y") * density));
        }
        preview.setLayoutParams(params);
        preview.setElevation(8 * density);
    }

    private void startMonitor(SurfaceTexture surface, int run) {
        if (!active || photoPaused || activityPaused || run != generation || monitor != null) { return; }
        final String monitoredSession = sessionId;
        final long monitoringBegan = beganAt;
        final long monitoringTimestamp = timestampAnchor;
        final ProctoringState monitoringState = state;
        final double rollLimit = maxRollDegrees;
        final double offsetLimit = maxNoseOffset;
        monitor = new FaceMonitor(cordova.getActivity(), new FaceMonitor.Listener() {
            @Override public void onStarted(int rotation, int width, int height) {
                main.post(() -> {
                    if (!active || run != generation) { return; }
                    cameraReady = true;
                    // Center-crop the camera buffer, rotate upright, mirror only the displayed preview.
                    if (preview != null && preview.getWidth() > 0 && preview.getHeight() > 0) {
                        Matrix matrix = new Matrix();
                        RectF view = new RectF(0, 0, preview.getWidth(), preview.getHeight());
                        RectF buffer = new RectF(0, 0, rotation % 180 == 0 ? width : height, rotation % 180 == 0 ? height : width);
                        buffer.offset(view.centerX() - buffer.centerX(), view.centerY() - buffer.centerY());
                        matrix.setRectToRect(view, buffer, Matrix.ScaleToFit.FILL);
                        float scale = Math.max(view.width() / buffer.width(), view.height() / buffer.height());
                        matrix.postScale(scale, scale, view.centerX(), view.centerY());
                        matrix.postRotate(rotation, view.centerX(), view.centerY());
                        matrix.postScale(-1, 1, view.centerX(), view.centerY());
                        preview.setTransform(matrix);
                    }
                    if (startCallback != null) { startCallback.success(object("active", true, "proctoring", true)); startCallback = null; }
                    if (resumeCallback != null) { resumeCallback.success(); resumeCallback = null; }
                    emit("camera_resumed", object("ready", true), true);
                });
            }
            @Override public void onObservation(int faces, double roll, double noseOffset, boolean obstructed, double luminance) {
                if (!active || run != generation) { return; }
                long now = SystemClock.elapsedRealtime();
                JSONObject details = object("faceCount", faces, "rollDegrees", roll, "noseOffset", noseOffset,
                        "obstructed", obstructed, "luminance", luminance);
                for (String flag : monitoringState.observe(now, faces, Math.abs(roll) > rollLimit || noseOffset > offsetLimit, obstructed)) {
                    JSONObject flagDetails = object("faceCount", faces, "rollDegrees", roll, "noseOffset", noseOffset,
                            "obstructed", obstructed, "luminance", luminance, "durationMs", monitoringState.durationMs(flag, now));
                    emit(flag, flagDetails, true, monitoredSession, monitoringBegan, monitoringTimestamp);
                }
                if (now - lastStatus >= 1000) { lastStatus = now; emit("status", details, false, monitoredSession, monitoringBegan, monitoringTimestamp); }
            }
            @Override public void onError(String code, String message) {
                main.post(() -> { if (run == generation) { cameraFailure(code, message); } });
            }
        });
        monitor.start(surface);
    }

    private void cameraFailure(String code, String message) {
        emit(code.equals("PERMISSION_DENIED") ? "permission_denied" : "camera_error", object("code", code, "message", message), true);
        closeCamera();
        if (startCallback != null) {
            CallbackContext pending = startCallback;
            startCallback = null;
            stop();
            fail(pending, code, message);
        }
        if (resumeCallback != null) { fail(resumeCallback, code, message); resumeCallback = null; }
    }

    private void closeCamera() { closeCamera(null); }

    private void closeCamera(Runnable completion) {
        cameraReady = false;
        generation++;
        if (monitor != null) {
            FaceMonitor previous = monitor;
            monitor = null;
            previous.close(completion);
        } else if (completion != null) { completion.run(); }
        if (state != null) { state.pause(); }
        if (preview != null) {
            preview.setSurfaceTextureListener(null);
            ViewGroup parent = (ViewGroup) preview.getParent();
            if (parent != null) { parent.removeView(preview); }
            preview = null;
        }
    }

    private void stop() { stop(null); }

    private void stop(Runnable completion) {
        boolean wasActive = active;
        active = false;
        closeCamera(completion == null ? null : () -> main.post(completion));
        main.removeCallbacks(splitScreenCheck);
        if (kiosk) { try { cordova.getActivity().stopLockTask(); } catch (Exception ignored) { } kiosk = false; }
        if (wasActive) {
            Window window = cordova.getActivity().getWindow();
            if (!previousSecure) { window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE); }
            if (!previousKeepScreen) { window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); }
            if (Build.VERSION.SDK_INT >= 30 && window.getInsetsController() != null) { window.getInsetsController().show(WindowInsets.Type.systemBars()); }
            window.getDecorView().setSystemUiVisibility(previousSystemUi);
        }
        if (startCallback != null) { fail(startCallback, "SESSION_CANCELLED", "Examination verification was cancelled"); startCallback = null; }
        if (resumeCallback != null) { fail(resumeCallback, "SESSION_CANCELLED", "Camera verification was cancelled"); resumeCallback = null; }
        photoPaused = false;
        sessionId = "";
    }

    @Override public void onPause(boolean multitasking) {
        activityPaused = true;
        if (!active) { return; }
        emit("app_backgrounded", object("reason", photoPaused ? "answer_photo" : "activity_pause"), true);
        closeCamera();
    }

    @Override public void onResume(boolean multitasking) {
        activityPaused = false;
        if (!active) { return; }
        emit("app_resumed", object("reason", photoPaused ? "answer_photo" : "activity_resume"), true);
        if (proctoring && !photoPaused) { openPreview(); }
    }

    @Override public void onReset() { main.post(this::stop); }
    @Override public void onDestroy() { main.post(this::stop); }

    private JSONArray readEvents() throws Exception {
        String saved = store.get(EVENTS_KEY);
        JSONArray original = saved == null ? new JSONArray() : new JSONArray(saved);
        JSONArray retained = new JSONArray();
        long oldest = System.currentTimeMillis() - EVENT_RETENTION_MS;
        for (int i = 0; i < original.length(); i++) {
            JSONObject event = original.getJSONObject(i);
            if (event.optLong("_queuedAt", event.optLong("timestamp")) >= oldest) { retained.put(event); }
        }
        if (retained.length() != original.length()) { store.put(EVENTS_KEY, retained.toString()); }
        return retained;
    }

    private void emit(String type, JSONObject details, boolean persist) {
        emit(type, details, persist, sessionId, beganAt, timestampAnchor);
    }

    private void emit(String type, JSONObject details, boolean persist, String eventSession, long eventBegan, long eventTimestamp) {
        JSONObject event = object("id", UUID.randomUUID().toString(), "sessionId", eventSession, "type", type,
                "timestamp", eventTimestamp + Math.max(0, SystemClock.elapsedRealtime() - eventBegan),
                "elapsedMs", Math.max(0, SystemClock.elapsedRealtime() - eventBegan), "details", details);
        if (persist) {
            try {
                synchronized (eventsLock) {
                    if (store == null) { throw new IllegalStateException("Encrypted storage unavailable"); }
                    JSONArray events = readEvents();
                    if (events.length() >= 5000) { throw new IllegalStateException("Pending event queue is full"); }
                    event.put("_queuedAt", System.currentTimeMillis());
                    events.put(event);
                    store.put(EVENTS_KEY, events.toString());
                }
            } catch (Exception error) {
                event = object("id", UUID.randomUUID().toString(), "sessionId", eventSession, "type", "storage_error",
                        "timestamp", eventTimestamp + Math.max(0, SystemClock.elapsedRealtime() - eventBegan),
                "elapsedMs", Math.max(0, SystemClock.elapsedRealtime() - eventBegan),
                        "details", object("code", "EVENT_STORAGE_FAILED", "message", "Monitoring events could not be saved; synchronize or contact the examiner"));
            }
        }
        event.remove("_queuedAt");
        CallbackContext subscriber = eventCallback;
        if (subscriber != null) {
            PluginResult result = new PluginResult(PluginResult.Status.OK, event);
            result.setKeepCallback(true);
            subscriber.sendPluginResult(result);
        }
    }

    private static JSONObject object(Object... values) {
        JSONObject result = new JSONObject();
        try { for (int i = 0; i < values.length; i += 2) { result.put((String) values[i], values[i + 1]); } }
        catch (JSONException error) { throw new IllegalArgumentException("Invalid native event", error); }
        return result;
    }

    private static void fail(CallbackContext callback, String code, String message) { callback.error(object("code", code, "message", message)); }
}
