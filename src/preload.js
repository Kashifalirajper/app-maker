'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = async (name, ...args) => {
  const { value, error } = await ipcRenderer.invoke('call', name, ...args);
  if (error) throw new Error(error);
  return value;
};

contextBridge.exposeInMainWorld('appMaker', {
  call,
  pathOf: (file) => webUtils.getPathForFile(file),
  onBuild: (listener) => ipcRenderer.on('build', (_, event) => listener(event)),
});
