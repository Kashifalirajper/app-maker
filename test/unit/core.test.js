'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { mirror, walk, imageSize } = require('../../src/core/files');
const { scanProject } = require('../../src/core/scan');
const { applyApp } = require('../../src/core/apply');
const { pickJdk } = require('../../src/core/tools');
const T = require('../../src/core/text');
const { checkApp, suggestAppId, nextVersionName } = require('../../src/check');

const ROOT = path.join(__dirname, '..', '..');
const CLASSIC = path.join(ROOT, 'test', 'fixtures', 'classic');
const SAMPLE = path.join(ROOT, 'sample-app');
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'app-maker-test-'));

function makeApp(change = {}) {
  const appDir = temp();
  fs.writeFileSync(path.join(appDir, 'icon.png'), PIXEL);
  fs.writeFileSync(path.join(appDir, 'new.pdf'), '%PDF-1.4 new');
  return {
    appDir,
    app: {
      id: 'x', name: "Tom & Jerry's 50% <Shop>", appId: 'com.newbrand.shop', versionName: '1.0', versionCode: 12,
      icon: { file: 'icon.png', background: '#112233', scale: 100 }, splash: { file: null, background: null }, slots: {},
      screen: { type: 'text', title: 'Hi', body: 'There' }, ...change,
    },
  };
}
const renders = [];
const renderImage = async (file, options) => { renders.push({ file: path.basename(file), ...options }); return PIXEL; };

async function apply(source, project, change) {
  const root = path.join(temp(), 'work');
  await mirror(source, root);
  const { app, appDir } = makeApp(change);
  const scan = await scanProject(source);
  await applyApp({ root, project: { slots: [], splash: scan.splash, ...project }, app, appDir, renderImage });
  return { root, read: (f) => fs.readFileSync(path.join(root, f), 'utf8'), exists: (f) => fs.existsSync(path.join(root, f)) };
}

test('comments are never searched, but addresses inside strings are kept', () => {
  assert.equal(T.maskCode('val a = "https://x.y" // "https://no"').trimEnd(), 'val a = "https://x.y"');
  assert.ok(!T.maskXml('<a/><!-- <b/> --><c/>').includes('<b/>'));
});

test('text is escaped for Android resources, Kotlin and Java', () => {
  assert.equal(T.escapeResource(`Tom & "Jerry's" <x>`), `Tom &amp; \\"Jerry\\'s\\" &lt;x&gt;`);
  assert.equal(T.escapeResource('@home'), '\\@home');
  assert.equal(T.escapeLiteral('a$b"c', 'X.kt'), 'a\\$b\\"c');
  assert.equal(T.escapeLiteral('a$b', 'X.java'), 'a$b');
});

test('the classic project is understood', async () => {
  const scan = await scanProject(CLASSIC);
  assert.equal(scan.appName, 'Old Brand');
  assert.equal(scan.appId, 'com.oldbrand.viewer');
  assert.equal(scan.versionCode, '7');
  assert.deepEqual(scan.splash, { mode: 'drawable', type: 'drawable', name: 'logo', theme: 'AppTheme.Splash' });
  assert.equal(scan.kit, 'missing');
  assert.equal(scan.compileSdk, 36);
  assert.equal((await scanProject(SAMPLE)).compileSdk, 36);
  const labels = scan.candidates.map((c) => `${c.type}:${c.label}`);
  assert.deepEqual(labels.sort(), ['color:splash_bg', 'image:logo', 'image:main_image', 'link:WEB_URL', 'link:help_url', 'pdf:document.pdf', 'text:GREETING'].sort());
  assert.ok(!JSON.stringify(scan.candidates).includes('commented'));
});

test('a folder that is not an Android project gives a clear message', async () => {
  await assert.rejects(scanProject(temp()), /settings\.gradle/);
  await assert.rejects(scanProject(path.join(temp(), 'nope')), /could not be opened/);
});

test('every place that holds the old brand is changed in the classic project', async () => {
  const scan = await scanProject(CLASSIC);
  const slots = scan.candidates.filter((c) => c.label !== 'logo');
  const id = (label) => slots.find((s) => s.label === label).id;
  const { read, exists, root } = await apply(CLASSIC, { slots }, {
    slots: {
      [id('main_image')]: { file: 'icon.png' }, [id('document.pdf')]: { file: 'new.pdf' },
      [id('help_url')]: { text: 'https://new.example.com/help?a=1&b=2' }, [id('WEB_URL')]: { text: 'https://new.example.com/$start' },
      [id('GREETING')]: { text: 'Hello "you"' }, [id('splash_bg')]: { text: '#00AA11' },
    },
  });
  const gradle = read('viewer/build.gradle');
  assert.match(gradle, /^ {8}applicationId = "com\.newbrand\.shop"$/m);
  assert.match(gradle, /^ {8}versionCode = 12$/m);
  assert.match(gradle, /^ {8}versionName = "1\.0"$/m);
  assert.match(gradle, /\/\/ applicationId "com\.commented\.out"/);
  assert.match(gradle, /namespace 'com\.oldbrand\.viewer'/);
  const strings = read('viewer/src/main/res/values/strings.xml');
  const name = "Tom &amp; Jerry\\'s 50% &lt;Shop&gt;";
  assert.ok(strings.includes(`<string name="app_name" formatted="false">${name}</string>`));
  assert.ok(strings.includes(`name="main_title" translatable="false" formatted="false">${name}</string>`));
  assert.ok(strings.includes('>Commented</string>'));
  assert.ok(read('viewer/src/main/res/values/themes.xml').includes('<color name="splash_bg">#00AA11</color>'));
  assert.ok(strings.includes('https://new.example.com/help?a=1&amp;b=2'));
  assert.ok(read('viewer/src/main/res/values-ur/strings.xml').includes(name));
  const code = read('viewer/src/main/java/com/oldbrand/viewer/MainActivity.kt');
  assert.ok(code.includes('const val WEB_URL = "https://new.example.com/\\$start"'));
  assert.ok(code.includes('GREETING = "Hello \\"you\\""'));
  assert.equal(read('viewer/src/main/assets/docs/document.pdf'), '%PDF-1.4 new');
  assert.ok(!exists('viewer/src/main/res/drawable/main_image.jpg'));
  assert.ok(exists('viewer/src/main/res/drawable-xxxhdpi/main_image.webp'));
  assert.ok(exists('viewer/src/main/res/drawable-xxxhdpi/logo.webp'));
  const themes = read('viewer/src/main/res/values/themes.xml');
  assert.equal(themes.split('windowSplashScreenAnimatedIcon">@drawable/app_maker_splash<').length, 2);
  assert.match(themes, /<style name="AppTheme\.Splash">\s*<item name="android:windowSplashScreenAnimatedIcon">/);
  assert.ok(exists('viewer/src/main/res/drawable-xxxhdpi/app_maker_splash.webp'));
  const files = await walk(root);
  assert.equal(files.filter((f) => /\/ic_launcher\./.test(f)).length, 6);
  assert.equal(files.filter((f) => /ic_launcher_foreground/.test(f)).length, 1);
  assert.match(read('viewer/src/main/AndroidManifest.xml'), /android:label="Other"/);
});

test('the splash logo keeps its old size and other pictures keep only their longest side', async () => {
  renders.length = 0;
  const scan = await scanProject(CLASSIC);
  const picture = scan.candidates.find((c) => c.label === 'main_image');
  await apply(CLASSIC, { slots: [picture] }, { slots: { [picture.id]: { file: 'icon.png' } } });
  const resized = renders.filter((r) => r.maxWidth).map((r) => [r.maxWidth, r.maxHeight]);
  assert.deepEqual(resized, [[480, 480], [3200, 3200]]);
});

test('the sample gets its splash colours, screen content and internet permission', async () => {
  const { read, exists } = await apply(SAMPLE, {}, {
    screen: { type: 'web', url: 'https://example.com/?a=1&b=2' }, splash: { file: null, background: '#ABCDEF' },
  });
  const theme = read('app/src/main/res/values-v31/themes.xml');
  assert.match(theme, /AnimatedIcon">@drawable\/app_maker_splash</);
  assert.match(theme, /SplashScreenBackground">@color\/app_maker_splash_background</);
  assert.match(read('app/src/main/res/values/app_maker_colors.xml'), /splash_background">#ABCDEF</);
  assert.deepEqual(JSON.parse(read('app/src/main/assets/app_maker/content.json')), { type: 'web', background: '#FFFFFF', url: 'https://example.com/?a=1&b=2' });
  assert.match(read('app/src/main/AndroidManifest.xml'), /uses-permission android:name="android\.permission\.INTERNET"/);
  assert.ok(exists('app/src/main/res/drawable-xxxhdpi/app_maker_splash.webp'));
});

test('a second app starts from the original project, not from the first app', async () => {
  const work = path.join(temp(), 'work');
  await mirror(CLASSIC, work);
  const file = path.join(work, 'viewer/src/main/res/values/strings.xml');
  const original = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, 'changed');
  fs.writeFileSync(path.join(work, 'viewer/left-over.txt'), 'x');
  fs.mkdirSync(path.join(work, 'viewer/build'), { recursive: true });
  fs.writeFileSync(path.join(work, 'viewer/build/cache.txt'), 'keep');
  await mirror(CLASSIC, work);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  assert.ok(!fs.existsSync(path.join(work, 'viewer/left-over.txt')));
  assert.ok(fs.existsSync(path.join(work, 'viewer/build/cache.txt')));
});

test('a target that left the project is reported', async () => {
  const slots = [{ id: 'a', label: 'Gone', type: 'text', target: { kind: 'string', name: 'gone' } }];
  await assert.rejects(apply(CLASSIC, { slots }, { slots: { a: { text: 'x' } } }), /no longer in the Kotlin project/);
});

test('Java is matched to the Gradle version', () => {
  const jdks = [{ dir: 'a', version: 21 }, { dir: 'b', version: 17 }, { dir: 'c', version: 11 }];
  assert.equal(pickJdk(jdks, '8.14.3').version, 21);
  assert.equal(pickJdk(jdks, '8.2').version, 17);
  assert.equal(pickJdk(jdks, '7.4').version, 17);
  assert.equal(pickJdk(jdks, '6.9').version, 11);
  assert.equal(pickJdk([{ dir: 'c', version: 11 }], '9.0'), null);
});

test('App IDs are suggested from the name and never repeat', () => {
  assert.equal(suggestAppId('Blue Bay!', 'com.oldbrand.viewer', []), 'com.oldbrand.bluebay');
  assert.equal(suggestAppId('Blue Bay', 'com.oldbrand.viewer', ['com.oldbrand.bluebay']), 'com.oldbrand.bluebay2');
  assert.equal(suggestAppId('نیا', 'com.oldbrand.viewer', []), 'com.oldbrand.app');
  assert.equal(suggestAppId('24 Shop', 'com.oldbrand.viewer', []), 'com.oldbrand.app24shop');
  assert.equal(suggestAppId('Viewer', 'com.oldbrand.viewer', []), 'com.oldbrand.viewer2');
});

test('the next version goes up', () => {
  assert.equal(nextVersionName('1.0'), '1.1');
  assert.equal(nextVersionName('2.9'), '2.10');
  assert.equal(nextVersionName('beta'), 'beta');
});

test('the form lists what is missing', () => {
  const { app } = makeApp({ name: ' ', icon: { file: null }, screen: { type: 'web', url: 'http://x.com' } });
  const fields = checkApp(app, { kitUsed: true, slots: [], otherApps: [{ id: 'y', name: 'Twin', appId: app.appId }] }).map((m) => m.field);
  assert.deepEqual(fields, ['name', 'icon', 'screen', 'details']);
});

test('picture sizes are read from PNG and JPEG files', () => {
  assert.deepEqual(imageSize(path.join(CLASSIC, 'viewer/src/main/res/drawable-xhdpi/logo.png')), { width: 240, height: 240 });
  assert.deepEqual(imageSize(path.join(CLASSIC, 'viewer/src/main/res/drawable/main_image.jpg')), { width: 900, height: 600 });
});

test('the sample uses the same switchable screen that Setup adds to a project', () => {
  const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  assert.equal(read('sample-app/app/src/main/java/com/appmaker/screen/AppMakerScreen.kt'), read('kit/AppMakerScreen.kt'));
});

/** The classic project with some files changed, for project styles that the stand-ins do not have. */
async function variant(changes) {
  const root = path.join(temp(), 'project');
  await mirror(CLASSIC, root);
  for (const [file, change] of Object.entries(changes)) {
    const target = path.join(root, file);
    const next = typeof change === 'function' ? change(fs.readFileSync(target, 'utf8')) : change;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, next);
  }
  return root;
}
const MANIFEST = 'viewer/src/main/AndroidManifest.xml';
const GRADLE = 'viewer/build.gradle';

test('a name written straight into the manifest is replaced', async () => {
  const root = await variant({ [MANIFEST]: (s) => s.replace('android:label="@string/app_name"', 'android:label="Old Brand"').replace('android:label="@string/main_title"', '') });
  assert.equal((await scanProject(root)).appName, 'Old Brand');
  const { read } = await apply(root, {});
  assert.match(read(MANIFEST), /android:label="@string\/app_maker_name"/);
  assert.match(read('viewer/src/main/res/values/app_maker_name.xml'), /Tom &amp; Jerry/);
});

test('a project without an App ID or version in Gradle gets them', async () => {
  const root = await variant({ [GRADLE]: (s) => s.replace(/^ *(applicationId|versionCode|versionName) .*\n/gm, '') });
  assert.equal((await scanProject(root)).appId, 'com.oldbrand.viewer');
  const gradle = (await apply(root, {})).read(GRADLE);
  for (const line of ['applicationId = "com.newbrand.shop"', 'versionCode = 12', 'versionName = "1.0"']) assert.equal(gradle.split(line).length, 2);
});

test('flavors are found in Groovy and Kotlin Gradle files', async () => {
  const groovy = await variant({ [GRADLE]: (s) => s.replace('buildTypes {', 'flavorDimensions "brand"\n    productFlavors {\n        free { dimension "brand" }\n        paid { dimension "brand"\n applicationIdSuffix ".paid" }\n    }\n    buildTypes {') });
  assert.deepEqual((await scanProject(groovy)).flavors, ['free', 'paid']);
  const kotlin = await variant({ [GRADLE]: (s) => s.replace('buildTypes {', 'productFlavors {\n create("free") { }\n register("paid") { }\n }\n buildTypes {') });
  assert.deepEqual((await scanProject(kotlin)).flavors, ['free', 'paid']);
});

test('the project\'s own signing key is noticed', async () => {
  assert.equal((await scanProject(CLASSIC)).signs, false);
  const groovy = await variant({ [GRADLE]: (s) => s.replace('minifyEnabled false', 'minifyEnabled false\n signingConfig signingConfigs.release') });
  assert.equal((await scanProject(groovy)).signs, true);
  const kotlin = await variant({ [GRADLE]: (s) => s.replace('release {', 'getByName("release") {\n signingConfig = signingConfigs.getByName("release")') });
  assert.equal((await scanProject(kotlin)).signs, true);
});

test('Firebase settings follow the new App ID', async () => {
  const client = (name) => ({ client_info: { android_client_info: { package_name: name } } });
  const root = await variant({ 'viewer/google-services.json': JSON.stringify({ client: [client('com.other'), client('com.oldbrand.viewer')] }) });
  assert.match((await scanProject(root)).warnings.join(), /Firebase/);
  const json = JSON.parse((await apply(root, {})).read('viewer/google-services.json'));
  assert.deepEqual(json.client.map((c) => c.client_info.android_client_info.package_name), ['com.other', 'com.newbrand.shop']);
});

test('projects saved with Windows line endings work', async () => {
  const crlf = (s) => s.replace(/\r?\n/g, '\r\n');
  const root = await variant({ [GRADLE]: crlf, [MANIFEST]: crlf, 'viewer/src/main/res/values/strings.xml': crlf, 'viewer/src/main/java/com/oldbrand/viewer/MainActivity.kt': crlf });
  const scan = await scanProject(root);
  assert.equal(scan.appId, 'com.oldbrand.viewer');
  assert.equal(scan.versionCode, '7');
  assert.equal(scan.candidates.find((c) => c.label === 'WEB_URL').value, 'https://old.example.com/start');
  const { read } = await apply(root, {});
  assert.match(read(GRADLE), /applicationId = "com\.newbrand\.shop"\r?\n/);
});

test('an app without an icon gets one', async () => {
  const root = await variant({ [MANIFEST]: (s) => s.replace(/^ *android:(icon|roundIcon)="@mipmap\/ic_launcher\w*"\n/gm, '') });
  const { read, exists } = await apply(root, {});
  assert.match(read(MANIFEST), /android:icon="@mipmap\/app_maker_icon"/);
  assert.ok(exists('viewer/src/main/res/mipmap-anydpi-v26/app_maker_icon.xml'));
});
