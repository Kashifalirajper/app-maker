# App Maker

A Windows app that creates signed release APKs from your Kotlin project. People fill in a form with the app name, icon, splash screen and app screen. They never open Android Studio.

## Office PC: set up once

The PC needs Android Studio installed, and your Kotlin project must already build there.

1. Run `App-Maker-Setup.exe`. Windows may say "Windows protected your PC", because the installer has no paid certificate. Choose **More info**, then **Run anyway**.
2. In **Setup**, choose your Kotlin project folder (the one with `settings.gradle` in it).
3. Under **What can change**, do one or both of these:
   - Add the pictures, PDFs, videos, links, text and colours in your project that change from app to app, and give each a simple name.
   - Press **Add switchable screen to my project**, then paste the one line it shows into your activity. The form can then switch the screen between image, web page, PDF, video and text.
4. Choose your signing key (`.jks` or `.keystore`), or create a new one. Keep a copy of the key and its password somewhere safe.

## Create an app

1. Press **New app**.
2. Type the name and choose the icon, splash picture and screen content. The phone on the right shows the result.
3. Press **Create APK**. The first one takes a few minutes.
4. Press **Show the APK file**, copy it to a phone and open it there.

To update an app later, pick it in the list, change it and press **Create update**. The version number goes up by itself.

## Good to know

- Your Kotlin project is copied before every build. Creating apps never changes it. Only **Add switchable screen to my project** adds files to it.
- Every app gets its own App ID, so different apps can be on the same phone.
- If you change the code in Android Studio, new apps use the new code. Nothing needs to be exported.
- Apps, pictures and settings are in `%APPDATA%\App Maker`. Finished APKs are in `Documents\App Maker` unless you change the folder in Setup.

## For developers

```
npm install
npm start          # run from source
npm test           # tests for reading and changing projects
npm run dist       # build dist/App-Maker-Setup.exe
node test/e2e/run.js sample <work folder> <art folder>   # click through the app and build a real APK
node test/e2e/kit.js <work folder>                       # add the switchable screen to a project
bash test/e2e/on-android.sh <apk> <app id> <picture.png> # open an APK on a running emulator
```

`src/core` reads the project, applies the changes, builds and signs. `src/ui` is the interface. `kit/AppMakerScreen.kt` is the switchable screen, and `sample-app` is the sample project that uses it.
