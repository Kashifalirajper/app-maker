'use strict';
const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, safeStorage, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createStore } = require('./store');
const { createRenderer, MIME } = require('./render-host');
const { checkApp, suggestAppId, nextVersionName } = require('./check');
const { scanProject } = require('./core/scan');
const { buildApp, getTools, listAliases, checkKeyPassword, createKeystore, BuildError, Cancelled } = require('./core/build');

if (process.env.APP_MAKER_DATA) app.setPath('userData', process.env.APP_MAKER_DATA);
if (!app.requestSingleInstanceLock()) app.quit();

const store = createStore(app.getPath('userData'));
const workBase = process.env.APP_MAKER_DATA
  ? path.join(process.env.APP_MAKER_DATA, 'work')
  : path.join(process.env.LOCALAPPDATA || app.getPath('userData'), 'AppMaker', 'work');
const resource = (name) => (app.isPackaged ? path.join(process.resourcesPath, name) : path.join(__dirname, '..', name));

let window;
let scan = null;
let scanError = null;
let building = null;

const FILTERS = {
  image: { name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'webp'] },
  pdf: { name: 'PDF files', extensions: ['pdf'] },
  video: { name: 'Videos', extensions: ['mp4', 'webm', 'mkv', '3gp'] },
};

const outDir = () => store.settings().outDir || path.join(app.getPath('documents'), 'App Maker');

async function rescan() {
  scan = null;
  scanError = null;
  const { project } = store.settings();
  if (!project) return;
  try {
    scan = await scanProject(project.path);
  } catch (error) {
    scanError = error.message;
  }
}

/** The project settings that a build needs, with the splash screen that was found if none was chosen. */
function projectSettings() {
  const { project } = store.settings();
  return project && { slots: [], flavor: scan?.flavors[0] || '', ...project, splash: project.splash || scan?.splash || { mode: 'none' } };
}

function signingReady() {
  const { signing } = store.settings();
  return Boolean(signing && (signing.mode === 'project' || (signing.file && signing.alias && signing.password && fs.existsSync(signing.file))));
}

function getState() {
  const settings = store.settings();
  const project = projectSettings();
  const tools = getTools(project?.path, scan?.gradleVersion);
  return {
    project: project && { ...project, sample: project.path === resource('sample-app') },
    scan: scan && {
      appName: scan.appName, appId: scan.appId, versionName: scan.versionName, module: scan.module.dir, kit: scan.kit,
      flavors: scan.flavors, splash: scan.splash, signs: scan.signs, warnings: scan.warnings, gradleVersion: scan.gradleVersion,
      candidates: scan.candidates.map((c) => ({
        ...c, preview: c.type === 'image' && c.value ? pathToFileURL(path.join(scan.root, c.value)).href : null,
      })),
    },
    scanError,
    tools: { sdk: tools.sdk?.dir || null, java: tools.jdk ? `Java ${tools.jdk.version}` : null },
    signing: settings.signing && { mode: settings.signing.mode, file: settings.signing.file, alias: settings.signing.alias },
    signingReady: signingReady(),
    outDir: outDir(),
    ready: Boolean(scan && tools.sdk && tools.jdk && signingReady()),
    apps: store.apps().map((a) => ({ ...a, folder: pathToFileURL(store.appDir(a.id)).href })),
    building: building?.id || null,
  };
}

const updateProject = (change) => {
  const settings = store.settings();
  settings.project = { ...settings.project, ...change };
  store.saveSettings(settings);
};

const missingFor = (a) => checkApp(a, { kitUsed: scan?.kit === 'used', slots: projectSettings()?.slots || [], otherApps: store.apps() });

const showOpen = async (options) => {
  const { canceled, filePaths } = await dialog.showOpenDialog(window, options);
  return canceled ? null : filePaths[0];
};

const api = {
  async getState(refresh) {
    if (refresh || (!scan && !scanError)) await rescan();
    return getState();
  },

  // Setup

  async chooseProject() {
    const folder = await showOpen({ title: 'Choose the Kotlin project folder', properties: ['openDirectory'] });
    if (!folder) return null;
    await scanProject(folder);
    const settings = store.settings();
    if (settings.project?.path !== folder) settings.project = { path: folder };
    store.saveSettings(settings);
    await rescan();
    return getState();
  },
  async useSample() {
    const settings = store.settings();
    settings.project = { path: resource('sample-app') };
    store.saveSettings(settings);
    await rescan();
    return getState();
  },
  async setSplash(value) {
    const [mode, type, name] = value.split(':');
    updateProject({ splash: mode === 'drawable' ? { mode, type, name } : { mode } });
    return getState();
  },
  async setFlavor(flavor) {
    if (!scan.flavors.includes(flavor)) throw new Error('Unknown version');
    updateProject({ flavor });
    return getState();
  },
  async setSlots(chosen) {
    const known = new Map([...scan.candidates, ...projectSettings().slots].map((c) => [c.id, c]));
    updateProject({
      slots: chosen.filter((c) => known.has(c.id)).map((c) => {
        const { id, type, target } = known.get(c.id);
        return { id, type, target, label: String(c.label).slice(0, 60) || known.get(c.id).label };
      }),
    });
    return getState();
  },
  async installKit() {
    if (scan.compileSdk && scan.compileSdk < 33) {
      throw new Error(`The switchable screen needs compileSdk 33 or newer. This project uses ${scan.compileSdk}, so raise it in ${scan.module.buildFile} first.`);
    }
    const java = path.join(scan.root, scan.module.dir, 'src', 'main', 'java');
    const kotlin = path.join(scan.root, scan.module.dir, 'src', 'main', 'kotlin');
    const folder = path.join(fs.existsSync(kotlin) ? kotlin : java, 'com', 'appmaker', 'screen');
    fs.mkdirSync(folder, { recursive: true });
    fs.copyFileSync(path.join(resource('kit'), 'AppMakerScreen.kt'), path.join(folder, 'AppMakerScreen.kt'));
    const content = path.join(scan.root, scan.module.assetsDir, 'app_maker', 'content.json');
    if (!fs.existsSync(content)) {
      fs.mkdirSync(path.dirname(content), { recursive: true });
      fs.copyFileSync(path.join(resource('sample-app'), 'app/src/main/assets/app_maker/content.json'), content);
    }
    await rescan();
    return getState();
  },
  async chooseKeyFile() {
    return showOpen({ title: 'Choose your signing key', properties: ['openFile'], filters: [{ name: 'Signing keys', extensions: ['jks', 'keystore', 'p12', 'pfx'] }, { name: 'All files', extensions: ['*'] }] });
  },
  async readKey(file, password) {
    return listAliases(javaTools(), file, password);
  },
  async saveKey({ file, alias, password, keyPassword }) {
    const aliases = await listAliases(javaTools(), file, password);
    if (!aliases.includes(alias)) throw new Error('This file has no key with that name.');
    const lock = (text) => (text ? safeStorage.encryptString(text).toString('base64') : null);
    await checkKeyPassword(javaTools(), { file, alias, password, keyPassword });
    store.saveSettings({ ...store.settings(), signing: { mode: 'keystore', file, alias, password: lock(password), keyPassword: lock(keyPassword) } });
    return getState();
  },
  async createKey({ owner, password }) {
    const { canceled, filePath } = await dialog.showSaveDialog(window, {
      title: 'Save the new signing key', defaultPath: path.join(app.getPath('documents'), 'app-signing-key.p12'), filters: [{ name: 'Signing key', extensions: ['p12'] }],
    });
    if (canceled) return null;
    await createKeystore(javaTools(), { file: filePath, alias: 'release', password, owner });
    return api.saveKey({ file: filePath, alias: 'release', password });
  },
  async useProjectSigning() {
    store.saveSettings({ ...store.settings(), signing: { mode: 'project' } });
    return getState();
  },
  async chooseOutDir() {
    const folder = await showOpen({ title: 'Choose where finished apps go', defaultPath: outDir(), properties: ['openDirectory', 'createDirectory'] });
    if (folder) store.saveSettings({ ...store.settings(), outDir: folder });
    return getState();
  },

  // Apps

  async createApp() {
    return { ...store.createApp(), folder: null };
  },
  async saveApp(draft) {
    const { folder, ...clean } = draft;
    const saved = store.app(clean.id);
    if (!saved) return null;
    store.saveApp({ ...clean, lastBuild: saved.lastBuild });
    return missingFor(clean);
  },
  async suggestAppId(id, name) {
    return suggestAppId(name, scan?.appId, store.apps().filter((a) => a.id !== id).map((a) => a.appId));
  },
  async deleteApp(id) {
    const target = store.app(id);
    const { response } = await dialog.showMessageBox(window, {
      type: 'warning', buttons: ['Delete', 'Keep'], defaultId: 1, cancelId: 1, noLink: true,
      message: `Delete "${target.name || 'Untitled app'}" from App Maker?`,
      detail: 'Its name, pictures and App ID are removed from this list for good. APK files you already created stay in their folder.',
    });
    if (response !== 0) return null;
    store.deleteApp(id);
    return getState();
  },
  async chooseFile(id, field, kind) {
    const file = await showOpen({ properties: ['openFile'], filters: [FILTERS[kind]] });
    return file && api.importFile(id, field, kind, file);
  },
  async importFile(id, field, kind, file) {
    const allowed = FILTERS[kind].extensions;
    if (!allowed.includes(path.extname(file).slice(1).toLowerCase())) {
      throw new Error(`This file type does not work here. Use ${allowed.map((e) => e.toUpperCase()).join(', ')}.`);
    }
    if (kind === 'pdf') {
      const head = Buffer.alloc(1024);
      const handle = fs.openSync(file, 'r');
      fs.readSync(handle, head, 0, 1024, 0);
      fs.closeSync(handle);
      if (!head.includes('%PDF-')) throw new Error('This file is not a real PDF. Export it as PDF again and retry.');
    }
    return store.importFile(id, field.replace(/\W+/g, '-').slice(-40), file);
  },
  async readPicture(id, name) {
    const file = store.appFile(id, name);
    return { data: fs.readFileSync(file), type: MIME[path.extname(file).toLowerCase()] };
  },

  // Building

  async build(id) {
    if (building) throw new Error('Another app is being created. Wait for it to finish.');
    const controller = new AbortController();
    building = { id, controller };
    const send = (event) => window.isDestroyed() || window.webContents.send('build', event);
    let renderer;
    try {
      await rescan();
      if (scanError) throw new Error(scanError);
      if (!signingReady()) throw new Error('The signing key was not found. Choose it again in Setup.');
      const target = store.app(id);
      const missing = missingFor(target);
      if (missing.length) throw new Error(missing[0].message);
      store.tidy(target);
      target.name = target.name.trim();
      const { signing } = store.settings();
      const unlock = (text) => (text ? safeStorage.decryptString(Buffer.from(text, 'base64')) : null);
      renderer = await createRenderer();
      const started = Date.now();
      const result = await buildApp({
        project: projectSettings(),
        app: target,
        appDir: store.appDir(id),
        workBase,
        outDir: outDir(),
        signing: { ...signing, storePassword: unlock(signing.password), keyPassword: unlock(signing.keyPassword) },
        renderImage: renderer.render,
        onStep: (step) => send({ step }),
        onLine: (line) => send({ line }),
        signal: controller.signal,
      });
      const saved = store.app(id);
      saved.lastBuild = {
        versionName: target.versionName, versionCode: target.versionCode, file: result.files[0].file, size: result.files[0].size, at: Date.now(), ms: Date.now() - started,
      };
      saved.versionCode = target.versionCode + 1;
      saved.versionName = nextVersionName(target.versionName);
      store.saveApp(saved);
      return { done: saved.lastBuild, state: getState() };
    } catch (error) {
      if (error instanceof Cancelled) return { cancelled: true, state: getState() };
      if (!(error instanceof BuildError)) console.error(error);
      return { failed: error.message, log: error.log || error.stack, state: getState() };
    } finally {
      renderer?.close();
      building = null;
    }
  },
  async cancelBuild() {
    building?.controller.abort();
  },
  async showFile(id) {
    const file = store.app(id)?.lastBuild?.file;
    if (!file || !fs.existsSync(file)) throw new Error('The APK file was moved or deleted. Create it again.');
    shell.showItemInFolder(file);
  },
  async openOutDir() {
    fs.mkdirSync(outDir(), { recursive: true });
    await shell.openPath(outDir());
  },
  async copyText(text) {
    clipboard.writeText(String(text));
  },
};

function javaTools() {
  const { jdk, jdks } = getTools(null, scan?.gradleVersion);
  const found = jdk || jdks[0];
  if (!found) throw new Error('Java was not found on this PC. Install Android Studio first.');
  return found;
}

ipcMain.handle('call', async (event, name, ...args) => {
  if (event.sender !== window?.webContents || !Object.hasOwn(api, name)) return { error: 'Not allowed' };
  try {
    return { value: await api[name](...args) };
  } catch (error) {
    return { error: error.message };
  }
});

function createWindow() {
  Menu.setApplicationMenu(null);
  window = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 1040,
    minHeight: 680,
    backgroundColor: '#F1F5F2',
    title: 'App Maker',
    icon: path.join(__dirname, 'ui', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.on('close', (event) => {
    if (!building) return;
    const choice = dialog.showMessageBoxSync(window, {
      type: 'question', buttons: ['Stop and close', 'Keep going'], defaultId: 1, cancelId: 1, noLink: true,
      message: 'An app is still being created.', detail: 'If you close App Maker now, this app will not be finished.',
    });
    if (choice === 0) building.controller.abort();
    else event.preventDefault();
  });
  window.loadFile(path.join(__dirname, 'ui', 'index.html'));
}

app.whenReady().then(createWindow);
app.on('second-instance', () => {
  if (window.isMinimized()) window.restore();
  window.focus();
});
app.on('window-all-closed', () => app.quit());
