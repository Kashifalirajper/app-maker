'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.new`, JSON.stringify(value, null, 2));
  fs.renameSync(`${file}.new`, file);
};

/** Keeps settings.json and one folder per app (app.json plus copies of its pictures and files). */
function createStore(base) {
  const settingsFile = path.join(base, 'settings.json');
  const appsDir = path.join(base, 'apps');
  const appDir = (id) => {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Unknown app');
    return path.join(appsDir, id);
  };
  const appFile = (id, name) => path.join(appDir(id), path.basename(name));
  return {
    appDir,
    appFile,
    settings: () => readJson(settingsFile, {}),
    saveSettings: (settings) => writeJson(settingsFile, settings),
    apps() {
      if (!fs.existsSync(appsDir)) return [];
      return fs.readdirSync(appsDir)
        .map((id) => readJson(path.join(appsDir, id, 'app.json'), null))
        .filter(Boolean)
        .sort((a, b) => b.created - a.created);
    },
    app: (id) => readJson(path.join(appDir(id), 'app.json'), null),
    createApp() {
      const app = {
        id: crypto.randomUUID(),
        created: Date.now(),
        name: '',
        appId: '',
        versionName: '1.0',
        versionCode: 1,
        icon: { file: null, background: '#FFFFFF', scale: 100 },
        splash: { file: null, background: null },
        screen: { type: 'image', fit: 'fit', background: '#FFFFFF', videoSource: 'file' },
        slots: {},
        lastBuild: null,
      };
      writeJson(path.join(appDir(app.id), 'app.json'), app);
      return app;
    },
    saveApp: (app) => writeJson(path.join(appDir(app.id), 'app.json'), app),
    deleteApp: (id) => fs.rmSync(appDir(id), { recursive: true, force: true }),
    /** Copies a chosen file next to the app, so moving or deleting the original does no harm. */
    importFile(id, field, source) {
      const name = `${field}-${Date.now()}__${path.basename(source)}`;
      fs.copyFileSync(source, appFile(id, name));
      return name;
    },
    /** Removes copies of files that the app no longer uses. */
    tidy(app) {
      const used = JSON.stringify(app);
      for (const name of fs.readdirSync(appDir(app.id))) {
        if (name.includes('__') && !used.includes(JSON.stringify(name))) fs.rmSync(appFile(app.id, name), { force: true });
      }
    },
  };
}

module.exports = { createStore };
