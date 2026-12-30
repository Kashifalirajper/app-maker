'use strict';
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { mirror } = require('./files');
const { applyApp } = require('./apply');
const { ProjectError } = require('./scan');
const { findSdk, findJdks, pickJdk } = require('./tools');

class BuildError extends Error {
  constructor(message, log) {
    super(message);
    this.log = log;
  }
}
class Cancelled extends Error {}

function run(file, args, { cwd, env, signal, onLine } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new Cancelled()); return; }
    const child = spawn(file, args, { cwd, env: { ...process.env, ...env }, windowsHide: true });
    let output = '';
    let pending = '';
    const take = (chunk) => {
      output += chunk;
      pending += chunk;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop();
      if (onLine) lines.forEach(onLine);
    };
    child.stdout.setEncoding('utf8').on('data', take);
    child.stderr.setEncoding('utf8').on('data', take);
    const stop = () => spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    signal?.addEventListener('abort', stop, { once: true });
    child.on('error', reject);
    child.on('close', (code) => {
      signal?.removeEventListener('abort', stop);
      if (signal?.aborted) reject(new Cancelled());
      else resolve({ code, output });
    });
  });
}

const KNOWN_FAILURES = [
  [/UnknownHostException|Could not (GET|HEAD) '|No cached version of .* available for offline mode|Connect(ion)? timed out|Network is unreachable/i,
    'The build needs the internet to download something and could not reach it. Check the connection and try again.'],
  [/License for package|licen[cs]es? have not been accepted/i,
    'An Android SDK licence has not been accepted on this PC. In Android Studio, open SDK Manager, install the missing package and accept its licence.'],
  [/Unsupported class file major version|requires Java \d+ to run|Gradle requires JVM/i,
    'The Java version on this PC does not suit this project. Ask your developer to open the project once in Android Studio.'],
  [/Failed to find (target|Build Tools|Platform SDK)|SDK location not found/i,
    'Part of the Android SDK is missing on this PC. Open the project once in Android Studio so it can install it.'],
  [/OutOfMemoryError|Java heap space|insufficient memory/i, 'The PC ran out of memory. Close other programs and try again.'],
  [/There is not enough space on the disk|No space left/i, 'The disk is full. Free some space and try again.'],
  [/Keystore file .* not found|validateSigning\w* FAILED/i, "The project's own signing key was not found. Choose a signing key in Setup."],
  [/Execution failed for task '[^']*:compile\w*(Kotlin|Java)/i, "The Kotlin project's code has an error, so no app can be made from it. Send the details to your developer."],
  [/Execution failed for task '[^']*:lintVital/i, 'Android\'s release check found a problem in the Kotlin project. Send the details to your developer.'],
];

const explain = (output) =>
  KNOWN_FAILURES.find(([regex]) => regex.test(output))?.[1] || 'The build did not finish. Send the details to your developer.';

function getTools(projectRoot, gradleVersion) {
  const sdk = findSdk(projectRoot);
  const jdks = findJdks();
  return { sdk, jdk: pickJdk(jdks, gradleVersion), jdks };
}

const workspaceFor = (base, projectPath) =>
  path.join(base, crypto.createHash('sha1').update(path.resolve(projectPath).toLowerCase()).digest('hex').slice(0, 8));

async function findApks(moduleDir, variant) {
  const root = path.join(moduleDir, 'build', 'outputs', 'apk');
  const metadata = (await fsp.readdir(root, { recursive: true }).catch(() => [])).filter((f) => path.basename(f) === 'output-metadata.json');
  for (const file of metadata) {
    const json = JSON.parse(await fsp.readFile(path.join(root, file), 'utf8'));
    if (json.variantName !== variant) continue;
    const universal = json.elements.filter((e) => ['UNIVERSAL', 'SINGLE'].includes(e.type));
    return (universal.length ? universal : json.elements).map((e) => path.join(root, path.dirname(file), e.outputFile));
  }
  return [];
}

const fileName = (name) => name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/\.+$/, '').slice(0, 80) || 'App';

/** Where a finished app goes. Two apps with the same name get separate folders. */
async function outputFolder(outDir, app) {
  for (const name of [fileName(app.name), `${fileName(app.name)} (${app.appId})`]) {
    const dir = path.join(outDir, name);
    const marker = path.join(dir, 'app-id.txt');
    const owner = await fsp.readFile(marker, 'utf8').catch(() => null);
    if (owner !== null && owner.trim() !== app.appId) continue;
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(marker, app.appId);
    return dir;
  }
  throw new ProjectError('A folder for this app already exists.');
}

/** Builds one app. Reports progress through onStep(id) and onLine(text). Returns the finished APK files. */
async function buildApp({ project, app, appDir, workBase, outDir, signing, renderImage, onStep, onLine, signal }) {
  const log = [];
  const line = (text) => { log.push(text); onLine?.(text); };
  const fail = (message) => new BuildError(message, log.join('\n'));
  try {
    onStep('copy');
    const root = workspaceFor(workBase, project.path);
    await mirror(project.path, root);
    if (signal?.aborted) throw new Cancelled();

    onStep('change');
    const scan = await applyApp({ root, project, app, appDir, renderImage });

    onStep('build');
    const { sdk, jdk } = getTools(root, scan.gradleVersion);
    if (!sdk) throw fail('The Android SDK was not found on this PC. Install Android Studio and open it once.');
    if (!jdk) throw fail(`No Java that works with Gradle ${scan.gradleVersion} was found on this PC. Install or update Android Studio.`);
    const java = path.join(jdk.dir, 'bin', 'java.exe');
    const flavor = project.flavor || '';
    const variant = flavor ? `${flavor}Release` : 'release';
    const task = `${scan.module.gradlePath}:assemble${variant[0].toUpperCase()}${variant.slice(1)}`;
    const moduleDir = path.join(root, scan.module.dir);
    await fsp.rm(path.join(moduleDir, 'build', 'outputs', 'apk'), { recursive: true, force: true });
    const gradle = await run(java, [
      '-Dorg.gradle.appname=gradlew', '-classpath', path.join(root, 'gradle', 'wrapper', 'gradle-wrapper.jar'),
      // Gradle keeps a helper running to make the next app quicker. Let it go after 10 idle minutes to free memory.
      'org.gradle.wrapper.GradleWrapperMain', task, '--console=plain', '-Dorg.gradle.daemon.idletimeout=600000',
    ], { cwd: root, env: { JAVA_HOME: jdk.dir, ANDROID_HOME: sdk.dir }, signal, onLine: line });
    if (gradle.code !== 0) throw fail(explain(gradle.output));
    const built = await findApks(moduleDir, variant);
    if (!built.length) throw fail('The build finished but made no APK file. Send the details to your developer.');

    onStep('sign');
    const signer = ['-jar', path.join(sdk.buildTools, 'lib', 'apksigner.jar')];
    const folder = await outputFolder(outDir, app);
    const finished = [];
    for (const [index, apk] of built.entries()) {
      const suffix = built.length > 1 ? ` ${index + 1}` : '';
      const target = path.join(folder, `${fileName(app.name)} ${fileName(app.versionName)} (${app.versionCode})${suffix}.apk`);
      const temporary = path.join(moduleDir, 'build', 'outputs', `signed-${index}.apk`);
      if (signing.mode === 'keystore') {
        const signed = await run(java, [...signer, 'sign', '--ks', signing.file, '--ks-key-alias', signing.alias,
          '--ks-pass', 'env:APP_MAKER_STORE', '--key-pass', 'env:APP_MAKER_KEY', '--out', temporary, apk],
        { env: { APP_MAKER_STORE: signing.storePassword, APP_MAKER_KEY: signing.keyPassword || signing.storePassword }, signal, onLine: line });
        if (signed.code !== 0) throw fail('The app was built but could not be signed. Check the signing key and its password in Setup.');
      } else await fsp.copyFile(apk, temporary);
      const verified = await run(java, [...signer, 'verify', temporary], { signal, onLine: line });
      if (verified.code !== 0) throw fail('The Kotlin project does not sign its release apps, so phones would refuse this one. Choose a signing key in Setup.');

      onStep('check');
      const info = await run(path.join(sdk.buildTools, 'aapt2.exe'), ['dump', 'badging', temporary], { signal });
      const id = /package: name='([^']*)' versionCode='([^']*)'/.exec(info.output);
      const label = /^application-label:'(.*)'\r?$/m.exec(info.output);
      line(`Finished app: ${id?.[1]}, version ${id?.[2]}, named "${label?.[1]}"`);
      if (id?.[1] !== app.appId) throw fail(`The finished app has the App ID ${id?.[1]} instead of ${app.appId}. The Kotlin project sets it somewhere App Maker cannot change.`);
      if (id[2] !== String(app.versionCode)) throw fail(`The finished app has version number ${id[2]} instead of ${app.versionCode}. The Kotlin project sets it somewhere App Maker cannot change.`);
      const plain = (s) => (s || '').replace(/[\\'"\s]/g, '');
      if (plain(label?.[1]) !== plain(app.name)) throw fail(`The finished app is named "${label?.[1]}" instead of "${app.name}". The Kotlin project sets the name somewhere App Maker cannot change.`);
      await fsp.copyFile(temporary, target);
      await fsp.rm(temporary, { force: true });
      finished.push({ file: target, size: (await fsp.stat(target)).size });
    }
    return { files: finished, folder, log: log.join('\n') };
  } catch (error) {
    if (error instanceof ProjectError) throw fail(error.message);
    throw error;
  }
}

// Signing keys

const keytool = (jdk) => path.join(jdk.dir, 'bin', 'keytool.exe');
const ENGLISH = ['-J-Duser.language=en', '-J-Dfile.encoding=UTF-8'];

async function listAliases(jdk, file, password) {
  const { code, output } = await run(keytool(jdk), [...ENGLISH, '-list', '-v', '-keystore', file, '-storepass:env', 'APP_MAKER_STORE'], { env: { APP_MAKER_STORE: password } });
  if (code !== 0) {
    throw new BuildError(/password was incorrect|tampered with/i.test(output) ? 'That password does not open this signing key.' : 'This file is not a signing key that can be used.', output);
  }
  const aliases = [];
  for (const part of output.split(/^Alias name: /m).slice(1)) if (/PrivateKeyEntry/.test(part)) aliases.push(part.split(/\r?\n/)[0].trim());
  if (!aliases.length) throw new BuildError('This file has no signing key in it.', output);
  return aliases;
}

/** Opens the key itself, which can have its own password, so a wrong one is noticed before a build and not after it. */
async function checkKeyPassword(jdk, { file, alias, password, keyPassword }) {
  const { code, output } = await run(keytool(jdk), [...ENGLISH, '-certreq', '-alias', alias, '-keystore', file,
    '-storepass:env', 'APP_MAKER_STORE', '-keypass:env', 'APP_MAKER_KEY'],
  { env: { APP_MAKER_STORE: password, APP_MAKER_KEY: keyPassword || password } });
  if (code !== 0) {
    throw new BuildError(keyPassword ? 'The key password is not correct.' : 'This key has its own password. Open "The key has its own password" and enter it.', output);
  }
}

async function createKeystore(jdk, { file, alias, password, owner }) {
  if (fs.existsSync(file)) throw new BuildError('A file with this name already exists. Choose another name so the old key is not lost.', '');
  const name = owner.replace(/([,+"\\<>;=#])/g, '\\$1');
  const { code, output } = await run(keytool(jdk), [...ENGLISH, '-genkeypair', '-keystore', file, '-storetype', 'PKCS12', '-alias', alias,
    '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000', '-dname', `CN=${name}`, '-storepass:env', 'APP_MAKER_STORE'],
  { env: { APP_MAKER_STORE: password } });
  if (code !== 0) throw new BuildError('The signing key could not be created.', output);
}

module.exports = { buildApp, getTools, listAliases, checkKeyPassword, createKeystore, workspaceFor, BuildError, Cancelled };
