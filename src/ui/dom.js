'use strict';
// Tiny helpers shared by every screen.

/** Creates an element: h('button', { class: 'primary', onclick }, 'Save') */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (key in el && typeof value !== 'string') el[key] = value;
    else if (key === 'value') el.value = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

let toastTimer;
function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 7000);
}

/** Calls the main process and shows any problem to the user. Returns undefined if it failed. */
async function ask(name, ...args) {
  try {
    return await window.appMaker.call(name, ...args);
  } catch (error) {
    toast(error.message);
    return undefined;
  }
}

/** Shows on a button that its work is running, and stops a second click. */
function working(button, on) {
  if (on) button.dataset.label = button.textContent;
  button.textContent = on ? 'One moment' : button.dataset.label;
  button.disabled = on;
}

/** "#FFF" or "#FF112233" (with Android's transparency first) -> "#RRGGBB" for the colour picker. */
function plainColor(value) {
  const hex = value.slice(1);
  const full = hex.length < 6 ? [...hex].map((c) => c + c).join('') : hex;
  return `#${full.slice(-6).toUpperCase()}`;
}

/** The name a file had before App Maker copied it. */
const originalName = (file) => file.split('__').slice(1).join('__');

const pictureCache = new Map();
/** Loads one of an app's pictures. The same file is only read once. */
function loadPicture(appId, file) {
  const key = `${appId}/${file}`;
  if (!pictureCache.has(key)) {
    pictureCache.set(key, window.appMaker.call('readPicture', appId, file)
      .then(({ data, type }) => Imaging.load(URL.createObjectURL(new Blob([data], { type })))));
  }
  return pictureCache.get(key);
}

/** Draws the launcher icon the way the finished app shows it. */
async function drawIcon(canvas, app, size) {
  const image = await loadPicture(app.id, app.icon.file);
  const box = size * (app.icon.scale / 100);
  Imaging.draw(canvas, image, { width: size, height: size, background: app.icon.background, box: { width: box, height: box } });
}
