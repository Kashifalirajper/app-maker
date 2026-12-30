'use strict';
// What is still missing before an app can be created, in the order the form shows it.
const { APP_ID } = require('./core/apply');

const isWebAddress = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname.includes('.');
  } catch {
    return false;
  }
};

function checkApp(app, { kitUsed, slots, otherApps }) {
  const missing = [];
  const need = (field, message) => missing.push({ field, message });
  if (!app.name.trim()) need('name', 'Type the app name');
  if (!app.icon.file) need('icon', 'Choose an icon');
  if (kitUsed) {
    const s = app.screen;
    if (s.type === 'image' && !s.image) need('screen', 'Choose the picture for the app screen');
    if (s.type === 'pdf' && !s.pdf) need('screen', 'Choose the PDF for the app screen');
    if (s.type === 'web' && !isWebAddress(s.url || '')) need('screen', 'Type a web address that starts with https://');
    if (s.type === 'video' && s.videoSource === 'file' && !s.video) need('screen', 'Choose the video for the app screen');
    if (s.type === 'video' && s.videoSource === 'link' && !isWebAddress(s.videoUrl || '')) need('screen', 'Type a video address that starts with https://');
    if (s.type === 'text' && !(s.title || '').trim() && !(s.body || '').trim()) need('screen', 'Type the text for the app screen');
  }
  for (const slot of slots) {
    const text = app.slots[slot.id]?.text;
    if (slot.type === 'link' && text && !isWebAddress(text)) need('slots', `"${slot.label}" needs an address that starts with https://`);
  }
  if (!APP_ID.test(app.appId)) need('details', 'The App ID needs a form like com.company.appname');
  const twin = otherApps.find((o) => o.id !== app.id && o.appId === app.appId);
  if (twin) need('details', `"${twin.name || 'Another app'}" already uses this App ID`);
  if (!app.versionName.trim()) need('details', 'Type a version');
  if (!(Number.isInteger(app.versionCode) && app.versionCode >= 1 && app.versionCode <= 2100000000)) need('details', 'The version number must be a whole number from 1');
  return missing;
}

const slug = (name) => {
  const s = name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 40);
  return /^[a-z]/.test(s) ? s : `app${s}`;
};

/** com.company + "Blue Bay" -> com.company.bluebay, with a number added if another app has it. */
function suggestAppId(name, projectAppId, taken) {
  const parts = (projectAppId || 'com.example.app').toLowerCase().split('.');
  const prefix = (parts.length > 2 ? parts.slice(0, -1) : parts).join('.');
  const base = `${prefix}.${slug(name)}`;
  let id = base;
  for (let n = 2; taken.includes(id) || id === projectAppId; n += 1) id = `${base}${n}`;
  return id;
}

const nextVersionName = (name) => name.replace(/(\d+)(?!.*\d)/, (n) => String(Number(n) + 1));

module.exports = { checkApp, suggestAppId, nextVersionName };
