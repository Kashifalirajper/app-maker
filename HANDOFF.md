# Handoff

Read this first when you continue the work on another PC, in Claude Code or by hand.

## What this is

App Maker is a Windows desktop app (JavaScript, Electron). It takes one existing Kotlin Android project and creates new branded release APKs from it. A person without technical knowledge fills in a form: app name, icon, splash screen and app screen. The code of the Kotlin app stays the same every time.

The real Kotlin project is on the office PC and has never been seen while building this. Everything was developed against two stand-ins: `sample-app` (modern project with the switchable screen) and `test/fixtures/classic` (older style, ImageView, PDF in assets, link in code).

## Start on the office PC

Needs Node.js 22 or newer, Git, and Android Studio with the Kotlin project already building.

```
git clone https://github.com/Kashifalirajper/app-maker.git C:\app-maker
cd C:\app-maker
npm install
npm start
```

Keep the folder path short, like `C:\app-maker`. In a deep folder, Git and the installer tool hit the Windows limit of 260 characters.

If `npm start` says Electron is missing, run `node node_modules/electron/install.js` once.

Then open this folder in Claude Code and ask for changes in plain words, for example:

- "Read HANDOFF.md, then connect App Maker to my Kotlin project at D:\Projects\MyApp and make one test APK."
- "Add a phone number field to the form that replaces SUPPORT_PHONE in the Kotlin code."
- "Change the green colour to blue."
- "Show the form in Urdu."

## Where to change what

| To change | Open |
|---|---|
| Colours, sizes, spacing | `src/ui/style.css` (colours are at the top) |
| Fields and texts in the form, progress steps | `src/ui/form.js` |
| Phone preview | `src/ui/preview.js` |
| Setup page | `src/ui/setup.js` |
| What must be filled in before creating, App ID suggestions | `src/check.js` |
| What is found in a Kotlin project | `src/core/scan.js` |
| How name, icon, splash and content are put into the project | `src/core/apply.js` |
| Gradle build, signing, final check, error messages | `src/core/build.js` |
| Finding the Android SDK and Java | `src/core/tools.js` |
| Windows, dialogs, saved settings | `src/main.js`, `src/store.js` |
| The switchable screen inside the Android app | `kit/AppMakerScreen.kt` (copy every change to `sample-app/app/src/main/java/com/appmaker/screen/`, a test compares them) |

## How one build works

1. `mirror` copies the Kotlin project to `%LOCALAPPDATA%\AppMaker\work`. The original is never edited.
2. `applyApp` changes the copy: app name, App ID, version, icon, splash, chosen pictures, files, links, texts and colours, and the switchable screen.
3. Gradle runs `assembleRelease` through the project's own wrapper, with the Java from Android Studio.
4. `apksigner` signs the APK with the key chosen in Setup.
5. `aapt2` reads the finished APK. If the name, App ID or version is not what was asked for, the build fails with a clear message.

## Rules

- This repository is public. Never commit the real Kotlin project, a signing key (`.jks`, `.keystore`, `.p12`), a password or `google-services.json`.
- Never edit the user's Kotlin project from code, except in `installKit`, which runs only when its button is pressed.
- Texts in the app are for people without technical knowledge. Keep them short and plain.
- Run `npm test` before every commit. After changes in `src/core`, also build one real APK.

## First things to do at the office

1. Choose the real Kotlin project in Setup and read any yellow notes there.
2. Check that the right splash picture was found.
3. Under "What can change", add what differs from app to app, or add the switchable screen.
4. Choose the signing key that the existing apps use.
5. Create one app, install it on a phone and compare it with one made in Android Studio.

## Limits

- Projects with more than one flavor dimension are not supported.
- It creates APK files. Google Play needs an AAB for new apps, which is not built yet.
- The switchable screen has no zoom for PDFs and no file upload in web pages.
- Apps that use Firebase share the settings of the original project.
- The installer is not signed with a paid certificate, so Windows shows a warning the first time.
- App data is not shared between PCs. Each PC has its own list of apps.

## Tested

On a Windows 11 PC with Android Studio, and on an Android 17 emulator.

- Reading and changing projects: `npm test`, 22 tests. They cover both stand-in projects, Firebase, flavors, a name written straight into the manifest, missing App ID or icon, and Windows line endings.
- Setup, form, preview and creating signed APKs from both stand-in projects, by clicking through the app: `test/e2e/run.js`. The version number goes up after a build.
- Adding the switchable screen to a project: `test/e2e/kit.js`.
- Opening the created apps with `test/e2e/on-android.sh`: image, web page, PDF, video, text, splash, the classic project, and the classic project with the switchable screen added.
- Signing with a new `.p12` key and with an old `.jks` key that has its own key password.
- A fresh clone from GitHub, `npm install`, and building the installer. The packaged app creates APKs.

## Not tested yet

- The real Kotlin project.
- Running the installer itself (`dist/App-Maker-Setup.exe`), and any PC other than the one it was built on.
- A real phone, and Android versions other than 17.
- Updating an app that is already on a phone. It needs the same App ID, the same signing key and a higher version number.
