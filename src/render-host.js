'use strict';
// Resizes and draws pictures in a hidden window, so App Maker needs no native image library.
const { BrowserWindow } = require('electron');
const fsp = require('node:fs/promises');
const path = require('node:path');

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

async function createRenderer() {
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  await window.loadFile(path.join(__dirname, 'ui', 'render.html'));
  const call = (code) => window.webContents.executeJavaScript(code);
  return {
    async render(file, options) {
      const key = JSON.stringify(file);
      if (!(await call(`hasPicture(${key})`))) {
        const data = await fsp.readFile(file, 'base64');
        const url = `data:${MIME[path.extname(file).toLowerCase()]};base64,${data}`;
        await call(`setPicture(${key}, ${JSON.stringify(url)})`);
      }
      return Buffer.from(await call(`renderPicture(${JSON.stringify(options)})`), 'base64');
    },
    close: () => window.destroy(),
  };
}

module.exports = { createRenderer, MIME };
