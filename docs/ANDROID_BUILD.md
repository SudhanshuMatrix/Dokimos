# Building Dokimos for Android

Dokimos keeps the upstream **Ionic + Angular + Cordova** build. It does not use Capacitor. The installed `cordova-android` package and `config.xml` determine the Android toolchain; `scripts/dokimos/toolchain.mjs` prints those values and the GitHub workflow consumes them.

## Pinned toolchain

| Component | Version / setting | Source |
| --- | --- | --- |
| Node.js | 24.22.3 in Android CI; package requires `>=24.16 <25` | `package.json`, workflow |
| Cordova CLI | 13.0.0 | `package-lock.json` |
| Cordova Android | 15.0.0 | `package-lock.json` |
| Java JDK | 17 | Cordova platform requirements |
| Gradle | 8.14.2 | Installed Cordova defaults |
| Android Gradle Plugin | 8.10.1 | Installed Cordova defaults |
| Android compile / target SDK | 36 | `config.xml` |
| Android minimum SDK | 24 | `config.xml` |
| Android Build Tools | 36.0.0 | `config.xml` |

The upstream development branch specified target SDK 37 while shipping Cordova Android 15. Dokimos uses SDK 36, the supported target of that pinned platform. A future SDK upgrade should update Cordova and run the device matrix together. See [Apache Cordova's Android requirements](https://cordova.apache.org/docs/en/latest/guide/platforms/android/).

Install the JDK, Node.js, Gradle, the `zip` / `unzip` utilities, and [Android SDK command-line tools](https://developer.android.com/studio). Set `JAVA_HOME` to JDK 17 and `ANDROID_HOME` to the SDK directory. Add the JDK, Gradle, Android `platform-tools` and `cmdline-tools/latest/bin` directories to your `PATH`.

```bash
sdkmanager 'platform-tools' 'platforms;android-36' 'build-tools;36.0.0'
sdkmanager --licenses
node --version
java -version
gradle --version
```

On networks using a proxy, configure Gradle's documented JVM proxy properties and the organization's trusted CA certificate. Never disable TLS certificate verification or commit proxy credentials.

## Reproducible local debug build

Run from the repository root:

```bash
npm ci --no-audit
npm ci --no-audit --prefix cordova-plugin-moodleapp
node scripts/dokimos/toolchain.mjs
npm run translations
npm exec --offline -- gulp
npm run lint -- --quiet
npm run lint --prefix cordova-plugin-moodleapp
npm exec --offline -- tsc --noEmit -p tsconfig.app.json
npm run test:ci
npm test --prefix cordova-plugin-dokimos
node --test scripts/dokimos/build-tools.test.mjs
npm run build:prod
npm run prod --prefix cordova-plugin-moodleapp
npm exec --offline -- es-check --config=.escheckrc
node scripts/dokimos/prepare-android.mjs
npm exec --offline -- cordova build android --debug -- --packageType=apk
node scripts/dokimos/verify-apk-assets.mjs
node scripts/dokimos/artifacts.mjs
```

`npm ci` must use the committed lockfiles. Do not replace it with unpinned dependency updates to fix build errors. The prepare helper invokes the installed Cordova CLI and adds `android@15.0.0` from the installed package. It checks an already generated platform's version and refuses a mismatched platform. A clean clone needs no generated `platforms/` directory committed to Git.

Cordova copies local native plugins when installing them; editing a Java file under `cordova-plugin-dokimos/` does not reliably refresh an already installed copy. After changing native plugin sources, recreate the generated `platforms/android` and `plugins` directories from a clean checkout, then run the preparation/build steps again. Keep source changes in the plugin directories, never only in generated Android files. Avoid removing/reinstalling plugins while a web build or TypeScript test is running, because Cordova can temporarily change local `node_modules` links.

The source repository does not include non-English translation packs. `npm run translations` retrieves the pinned official Moodle pack revision before tests and asset generation. The main web build runs the upstream Gulp asset-generation hook. The separate native bridge build generates `cordova-plugin-moodleapp/www/index.js`. Cordova then copies the web assets and installs the plugins declared by this repository.

Run lint, Jest and web builds sequentially: Gulp generates shared environment files, and concurrent compilers can exhaust memory. On machines with limited RAM, set `NG_BUILD_MAX_WORKERS=2` before the web build. Android CI already applies this Angular worker limit.

Outputs:

| File | Purpose |
| --- | --- |
| `platforms/android/app/build/outputs/apk/debug/app-debug.apk` | Cordova's original debug output |
| `dist/android/Dokimos-debug.apk` | Named debug artifact |
| `dist/android/Dokimos-release.apk` | Signed release, when configured |
| `dist/android/Dokimos-release.aab` | Optional signed Play Store bundle |
| `dist/android/SHA256SUMS.txt` | Checksums of the actual artifacts present |

The debug key is for development. Android cannot update an existing installation signed with a different certificate; use the same release key for subsequent production versions. Uninstalling an existing app deletes its local data, including unsynchronized answers, so perform development installation tests on a separate emulator or test device.

The APK verification step opens the actual built archive and compares the bundled face model, attribution notice, Apache license, model card and native JavaScript bridge with their source files. It also requires the model ZIP entry to be stored uncompressed, as MediaPipe opens an asset file descriptor. A successful Java compilation alone does not prove that the model was packaged at the asset path used by MediaPipe. CI applies this gate to debug and signed release APKs.

Firebase push registration is disabled by default. Core examination functionality has no Firebase project or `google-services.json` requirement. The upstream push TypeScript types remain installed to preserve compatibility with upstream code.

## Release signing

Create and safely back up an Android release keystore outside the repository. Configure these four repository Actions secrets:

| Secret | Value |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Base64 encoding of the keystore bytes |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password |
| `ANDROID_KEY_ALIAS` | Signing key alias |
| `ANDROID_KEY_PASSWORD` | Signing key password |

For local release builds, provide the same names in the process environment through a password manager or a secure prompt, then run:

```bash
node scripts/dokimos/sign-release.mjs
node scripts/dokimos/verify-apk-assets.mjs dist/android/Dokimos-release.apk
node scripts/dokimos/artifacts.mjs
```

Set `DOKIMOS_BUILD_AAB=false` to omit the App Bundle. The signing helper writes a mode-0600 temporary Cordova build configuration, passes its path to Cordova, and removes the configuration, keystore and generated signing properties when it finishes or the build fails. Passwords are not placed on command arguments, printed, or passed in the child build's environment. Build only trusted code with signing credentials; dependency and Gradle plugins execute during builds.

## GitHub Actions

`.github/workflows/android-build.yml` runs on:

- Pushes to `main` and `master`.
- Pull requests, including forks, without signing secrets.
- Manual dispatch, with a switch for App Bundle generation.
- Tags beginning with `v`.

It uses Ubuntu 24.04, SHA-pinned actions, npm and Gradle caches, both lockfiles, lint, TypeScript checks, Jest, native policy tests, a production web build, Cordova preparation and a debug APK. On non-PR runs, all four signing secrets enable signed release artifacts; no secrets produce debug only, and a partially configured secret set fails with a clear message.

This pipeline replaces the upstream `testing.yml`, whose fixed Moodle translation-index and dependency-count gates are specific to the upstream product. The inherited full-LMS Behat acceptance workflow remains available for manual compatibility investigations; it is not a Dokimos PR gate. Its expected navigation and fixtures must be adapted before treating it as Dokimos acceptance coverage.

The next job installs and launches the debug APK on API 24 / Nexus 5 and API 36 / Pixel Tablet emulators. It checks launcher resolution, Android launch status, process survival and rotation, then preserves a screenshot, logcat and the installed WebView provider details. These are native launch smoke tests; process survival does not prove that the Angular interface rendered successfully. A stock API 24 image can contain an older WebView than the app supports. These jobs do not replace WebView UI, camera, permission, accessibility, offline interruption, Moodle integration or examination integrity tests on real devices.

After both emulator jobs pass, version-tag pushes create a GitHub Release containing the actual APKs/bundle and checksums. If signing is absent, the release explicitly describes itself as a development build. The release step verifies the tag exists and fails if a release for that tag already exists; it does not overwrite previously published downloads.

## Install and launch

With a dedicated test device or emulator connected:

```bash
adb devices
bash scripts/dokimos/android-smoke.sh dist/android/Dokimos-debug.apk
```

The smoke script uses application ID `org.dokimos.exam`. The upstream `.browserslistrc` targets Android WebView / Chromium 93 and later; the Android OS API level alone does not establish browser compatibility. Use a current supported WebView on test and deployment devices and review the rendered UI, not only the Android launch status. Camera proctoring needs an actual front camera or a configured emulator camera. An emulator with no camera is not evidence that face detection works on a student's hardware.

Before distributing a build, exercise the documented device checklist in `docs/PROCTORING.md`, verify the deployed Moodle plugin and REST service, and review `docs/IMPLEMENTATION_STATUS.md` for the features and validation actually completed in this version.
