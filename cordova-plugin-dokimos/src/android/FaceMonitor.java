// SPDX-License-Identifier: Apache-2.0
package org.dokimos.exam;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.ImageFormat;
import android.graphics.Matrix;
import android.graphics.SurfaceTexture;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.Image;
import android.media.ImageReader;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;
import android.util.Size;
import android.view.Surface;
import com.google.mediapipe.framework.image.BitmapImageBuilder;
import com.google.mediapipe.framework.image.MPImage;
import com.google.mediapipe.tasks.components.containers.Detection;
import com.google.mediapipe.tasks.components.containers.NormalizedKeypoint;
import com.google.mediapipe.tasks.core.BaseOptions;
import com.google.mediapipe.tasks.vision.core.RunningMode;
import com.google.mediapipe.tasks.vision.facedetector.FaceDetector;
import java.nio.ByteBuffer;
import java.util.Arrays;
import java.util.List;

/** Camera frames remain in memory; only derived observations leave this class. */
final class FaceMonitor {
    interface Listener {
        void onStarted(int rotation, int width, int height);
        void onObservation(int faces, double roll, double noseOffset, boolean obstructed, double luminance);
        void onError(String code, String message);
    }

    private final Activity activity;
    private final Listener listener;
    private final HandlerThread thread = new HandlerThread("DokimosFaceMonitor");
    private final Handler handler;
    private CameraDevice camera;
    private CameraCaptureSession session;
    private ImageReader reader;
    private Surface previewSurface;
    private FaceDetector detector;
    private volatile boolean closed;
    private long lastFrame;
    private int sensorOrientation;
    private boolean firstObservation;
    private boolean cameraOpening;
    private Runnable closeCallback;
    private boolean closeDelivered;

    FaceMonitor(Activity activity, Listener listener) {
        this.activity = activity;
        this.listener = listener;
        thread.start();
        handler = new Handler(thread.getLooper());
    }

    static boolean hasFrontCamera(Context context) {
        try {
            CameraManager manager = (CameraManager) context.getSystemService(Context.CAMERA_SERVICE);
            for (String id : manager.getCameraIdList()) {
                Integer facing = manager.getCameraCharacteristics(id).get(CameraCharacteristics.LENS_FACING);
                if (facing != null && facing == CameraCharacteristics.LENS_FACING_FRONT) { return true; }
            }
        } catch (Exception ignored) { /* Availability is reported, not assumed. */ }
        return false;
    }

    void start(SurfaceTexture texture) {
        handler.post(() -> {
            if (closed) { return; }
            try {
                BaseOptions base = BaseOptions.builder().setModelAssetPath("dokimos/blaze_face_short_range.tflite").build();
                detector = FaceDetector.createFromOptions(activity, FaceDetector.FaceDetectorOptions.builder()
                        .setBaseOptions(base).setRunningMode(RunningMode.IMAGE).setMinDetectionConfidence(0.6f).build());
                CameraManager manager = (CameraManager) activity.getSystemService(Context.CAMERA_SERVICE);
                String front = null;
                CameraCharacteristics characteristics = null;
                for (String id : manager.getCameraIdList()) {
                    CameraCharacteristics candidate = manager.getCameraCharacteristics(id);
                    Integer facing = candidate.get(CameraCharacteristics.LENS_FACING);
                    if (facing != null && facing == CameraCharacteristics.LENS_FACING_FRONT) {
                        front = id; characteristics = candidate; break;
                    }
                }
                if (front == null || characteristics == null) { throw new IllegalStateException("No front camera is available"); }
                Integer orientation = characteristics.get(CameraCharacteristics.SENSOR_ORIENTATION);
                sensorOrientation = orientation == null ? 0 : orientation;
                StreamConfigurationMap map = characteristics.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
                if (map == null) { throw new IllegalStateException("Camera stream configuration unavailable"); }
                Size size = chooseSize(map.getOutputSizes(ImageFormat.YUV_420_888), map.getOutputSizes(SurfaceTexture.class));
                reader = ImageReader.newInstance(size.getWidth(), size.getHeight(), ImageFormat.YUV_420_888, 2);
                reader.setOnImageAvailableListener(this::analyze, handler);
                texture.setDefaultBufferSize(size.getWidth(), size.getHeight());
                previewSurface = new Surface(texture);
                if (activity.checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                    throw new SecurityException("Camera permission was revoked");
                }
                cameraOpening = true;
                manager.openCamera(front, new CameraDevice.StateCallback() {
                    @Override public void onOpened(CameraDevice device) {
                        cameraOpening = false;
                        if (closed) { device.close(); return; }
                        camera = device;
                        configure(size);
                    }
                    @Override public void onClosed(CameraDevice device) { if (closed) { finishClosed(); } }
                    @Override public void onDisconnected(CameraDevice device) {
                        cameraOpening = false;
                        device.close(); fail("CAMERA_DISCONNECTED", "The front camera disconnected");
                    }
                    @Override public void onError(CameraDevice device, int error) {
                        cameraOpening = false;
                        device.close(); fail("CAMERA_UNAVAILABLE", "The front camera cannot be opened (" + error + ")");
                    }
                }, handler);
            } catch (SecurityException error) {
                cameraOpening = false;
                fail("PERMISSION_DENIED", "Camera permission is required for this examination");
            } catch (LinkageError error) {
                cameraOpening = false;
                fail("PROCTORING_UNAVAILABLE", "The bundled face detector is not compatible with this device");
            } catch (Exception error) {
                cameraOpening = false;
                fail("CAMERA_INITIALIZATION_FAILED", "Camera or bundled face detector could not initialize");
            }
        });
    }

    private static Size chooseSize(Size[] imageSizes, Size[] previewSizes) {
        if (imageSizes == null || previewSizes == null) { throw new IllegalStateException("Camera does not provide supported images"); }
        Size selected = null;
        long score = Long.MAX_VALUE;
        List<Size> preview = Arrays.asList(previewSizes);
        for (Size size : imageSizes) {
            if (!preview.contains(size)) { continue; }
            long distance = Math.abs((long) size.getWidth() * size.getHeight() - 640L * 480L);
            if (distance < score) { selected = size; score = distance; }
        }
        if (selected == null) { throw new IllegalStateException("Camera has no shared preview and analysis resolution"); }
        return selected;
    }

    private void configure(Size size) {
        try {
            camera.createCaptureSession(Arrays.asList(previewSurface, reader.getSurface()), new CameraCaptureSession.StateCallback() {
                @Override public void onConfigured(CameraCaptureSession configured) {
                    if (closed || camera == null) { configured.close(); return; }
                    session = configured;
                    try {
                        CaptureRequest.Builder capture = camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
                        capture.addTarget(previewSurface);
                        capture.addTarget(reader.getSurface());
                        capture.set(CaptureRequest.CONTROL_MODE, CaptureRequest.CONTROL_MODE_AUTO);
                        configured.setRepeatingRequest(capture.build(), null, handler);
                        // A configured camera is not sufficient: first successful inference confirms readiness.
                        handler.postDelayed(() -> {
                            if (!closed && !firstObservation) {
                                fail("CAMERA_NO_FRAMES", "The camera did not produce frames for verification");
                            }
                        }, 10000);
                    } catch (Exception error) { fail("CAMERA_STREAM_FAILED", "The front camera stream could not start"); }
                }
                @Override public void onConfigureFailed(CameraCaptureSession configured) {
                    fail("CAMERA_STREAM_FAILED", "The front camera stream configuration failed");
                }
            }, handler);
        } catch (Exception error) { fail("CAMERA_STREAM_FAILED", "The front camera stream could not be configured"); }
    }

    private int rotation() {
        int display = activity.getWindowManager().getDefaultDisplay().getRotation();
        int degrees = display == Surface.ROTATION_90 ? 90 : display == Surface.ROTATION_180 ? 180 : display == Surface.ROTATION_270 ? 270 : 0;
        return (sensorOrientation + degrees) % 360;
    }

    private void analyze(ImageReader source) {
        if (closed) { return; }
        Bitmap raw = null;
        Bitmap upright = null;
        MPImage input = null;
        try (Image image = source.acquireLatestImage()) {
            if (image == null) { return; }
            long now = SystemClock.elapsedRealtime();
            if (now - lastFrame < 200) { return; }
            lastFrame = now;
            int sample = Math.max(1, Math.max(image.getWidth(), image.getHeight()) / 320);
            int width = image.getWidth() / sample;
            int height = image.getHeight() / sample;
            Image.Plane[] planes = image.getPlanes();
            ByteBuffer yPlane = planes[0].getBuffer();
            ByteBuffer uPlane = planes[1].getBuffer();
            ByteBuffer vPlane = planes[2].getBuffer();
            int[] pixels = new int[width * height];
            double sum = 0;
            double squares = 0;
            for (int y = 0; y < height; y++) {
                for (int x = 0; x < width; x++) {
                    int sx = x * sample;
                    int sy = y * sample;
                    int luma = yPlane.get(sy * planes[0].getRowStride() + sx * planes[0].getPixelStride()) & 255;
                    int u = (uPlane.get((sy / 2) * planes[1].getRowStride() + (sx / 2) * planes[1].getPixelStride()) & 255) - 128;
                    int v = (vPlane.get((sy / 2) * planes[2].getRowStride() + (sx / 2) * planes[2].getPixelStride()) & 255) - 128;
                    int yy = Math.max(0, luma - 16);
                    int red = clamp((298 * yy + 409 * v + 128) >> 8);
                    int green = clamp((298 * yy - 100 * u - 208 * v + 128) >> 8);
                    int blue = clamp((298 * yy + 516 * u + 128) >> 8);
                    pixels[y * width + x] = 0xff000000 | (red << 16) | (green << 8) | blue;
                    sum += luma;
                    squares += luma * luma;
                }
            }
            double mean = sum / pixels.length;
            double variance = squares / pixels.length - mean * mean;
            boolean obstructed = (mean < 20 && variance < 50) || (mean > 245 && variance < 20) || variance < 4;
            raw = Bitmap.createBitmap(pixels, width, height, Bitmap.Config.ARGB_8888);
            int rotation = rotation();
            Matrix transform = new Matrix();
            transform.postRotate(rotation);
            upright = Bitmap.createBitmap(raw, 0, 0, width, height, transform, false);
            input = new BitmapImageBuilder(upright).build();
            List<Detection> faces = detector.detect(input).detections();
            double roll = 0;
            double noseOffset = 0;
            if (faces.size() == 1 && faces.get(0).keypoints().isPresent()) {
                List<NormalizedKeypoint> points = faces.get(0).keypoints().get();
                if (points.size() >= 3) {
                    // BlazeFace: right eye, left eye, nose, mouth, right ear, left ear.
                    double dx = (points.get(1).x() - points.get(0).x()) * upright.getWidth();
                    double dy = (points.get(1).y() - points.get(0).y()) * upright.getHeight();
                    double length = Math.hypot(dx, dy);
                    if (length > 1) {
                        roll = Math.toDegrees(Math.atan2(dy, dx));
                        if (roll > 90) { roll -= 180; } else if (roll < -90) { roll += 180; }
                        double nx = (points.get(2).x() - (points.get(0).x() + points.get(1).x()) / 2) * upright.getWidth();
                        double ny = (points.get(2).y() - (points.get(0).y() + points.get(1).y()) / 2) * upright.getHeight();
                        noseOffset = Math.abs(nx * dx + ny * dy) / (length * length);
                    }
                }
            }
            if (!firstObservation) {
                firstObservation = true;
                listener.onStarted(rotation, image.getWidth(), image.getHeight());
            }
            listener.onObservation(faces.size(), roll, noseOffset, obstructed, mean);
        } catch (LinkageError error) {
            fail("PROCTORING_UNAVAILABLE", "The bundled face detector is not compatible with this device");
        } catch (Exception error) {
            fail("CAMERA_ANALYSIS_FAILED", "Camera analysis failed; the examination requires device verification again");
        } finally {
            if (input != null) { input.close(); }
            if (upright != null && upright != raw) { upright.recycle(); }
            if (raw != null) { raw.recycle(); }
        }
    }

    private static int clamp(int value) { return Math.max(0, Math.min(255, value)); }

    private void fail(String code, String message) {
        if (closed) { return; }
        listener.onError(code, message);
        close();
    }

    void close() { close(null); }

    /** A photo capture may request completion only after Camera2 confirms hardware release. */
    synchronized void close(Runnable completion) {
        if (closed) {
            if (completion != null && closeDelivered) { activity.runOnUiThread(completion); }
            else if (completion != null) { closeCallback = completion; }
            return;
        }
        closed = true;
        closeCallback = completion;
        handler.post(() -> {
            boolean waitingForCamera = camera != null || cameraOpening;
            if (session != null) { session.close(); session = null; }
            if (camera != null) { camera.close(); camera = null; }
            if (reader != null) { reader.close(); reader = null; }
            if (previewSurface != null) { previewSurface.release(); previewSurface = null; }
            if (detector != null) { detector.close(); detector = null; }
            if (!waitingForCamera) { finishClosed(); }
        });
    }

    private synchronized void finishClosed() {
        if (closeDelivered) { return; }
        closeDelivered = true;
        if (closeCallback != null) { activity.runOnUiThread(closeCallback); closeCallback = null; }
        thread.quitSafely();
    }
}
