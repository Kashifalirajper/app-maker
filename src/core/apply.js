'use strict';
// Puts one app's name, pictures and content into the working copy of the project.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { write, readText, imageSize } = require('./files');
const { scanProject, parseResource, isValuesFile, ProjectError } = require('./scan');
const T = require('./text');

const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
const APP_ID = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

/**
 * renderImage(file, options) -> Promise<Buffer>, where options are
 * { width, height, format: 'png'|'webp'|'jpeg', background, box: { width, height }, shape: 'circle'|'rounded'|null }
 * to draw the picture, fitted inside `box`, in the middle of a width x height canvas, or
 * { maxWidth, maxHeight, upscale, format } to resize the picture on its own.
 */
async function applyApp({ root, project, app, appDir, renderImage }) {
  const scan = await scanProject(root);
  const at = (file) => path.join(root, file);
  const own = (file) => path.join(appDir, file);
  const edit = (file, change) => {
    const before = readText(at(file));
    const after = change(before);
    if (after !== before) fs.writeFileSync(at(file), after);
  };
  const outOfDate = (what) =>
    new ProjectError(`${what} is no longer in the Kotlin project. Open Setup and choose what can change again.`);

  if (!APP_ID.test(app.appId)) throw new ProjectError(`"${app.appId}" is not a valid App ID. Use a form like com.company.appname.`);

  // App name

  const setString = (name, value) => {
    let count = 0;
    const regex = new RegExp(`(<string\\s+)([^>]*\\bname\\s*=\\s*"${T.escapeRegex(name)}"[^>]*)(>)[\\s\\S]*?(</string>)`, 'g');
    for (const file of scan.files.filter(isValuesFile)) {
      edit(file, (xml) => {
        const result = T.replaceMasked(xml, T.maskXml(xml), regex, (m) => {
          const attrs = value.includes('%') && !/\bformatted\s*=/.test(m[2]) ? `${m[2]} formatted="false"` : m[2];
          return m[1] + attrs + m[3] + T.escapeResource(value) + m[4];
        });
        count += result.count;
        return result.text;
      });
    }
    const inGradle = new RegExp(`(\\bresValue\\s*\\(?\\s*["']string["']\\s*,\\s*["']${T.escapeRegex(name)}["']\\s*,\\s*)(["'])(?:[^"'\\\\\\n]|\\\\.)*\\2`, 'g');
    edit(scan.module.buildFile, (code) => {
      const result = T.replaceMasked(code, T.maskCode(code), inGradle, (m) => `${m[1]}"${T.escapeLiteral(value, scan.module.buildFile)}"`);
      count += result.count;
      return result.text;
    });
    return count;
  };

  const editManifestTag = (tag, change) =>
    edit(scan.module.manifest, (xml) => {
      const index = T.maskXml(xml).indexOf(tag);
      return index < 0 ? xml : xml.slice(0, index) + change(tag) + xml.slice(index + tag.length);
    });
  const applicationTag = () => /<application\b[^>]*>/.exec(T.maskXml(readText(at(scan.module.manifest))))[0];

  let labelLiteral = !scan.labels.length;
  for (const label of new Set(scan.labels)) {
    const ref = /^@string\/([\w.]+)$/.exec(label);
    if (ref) {
      if (!setString(ref[1], app.name)) throw outOfDate(`The app name "${ref[1]}"`);
    } else {
      labelLiteral = true;
      edit(scan.module.manifest, (xml) => {
        const find = new RegExp(`(android:label\\s*=\\s*)(["'])${T.escapeRegex(label)}\\2`, 'g');
        return T.replaceMasked(xml, T.maskXml(xml), find, (m) => `${m[1]}"@string/app_maker_name"`).text;
      });
    }
  }
  if (labelLiteral) {
    await write(at(`${scan.module.resDir}/values/app_maker_name.xml`),
      `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <string name="app_maker_name" translatable="false">${T.escapeResource(app.name)}</string>\n</resources>\n`);
    if (!scan.labels.length) editManifestTag(applicationTag(), (tag) => T.setAttr(tag, 'android:label', '@string/app_maker_name'));
  }

  // App ID and version

  const setGradle = (key, value) =>
    edit(scan.module.buildFile, (code) => {
      const masked = T.maskCode(code);
      const line = T.replaceMasked(code, masked, new RegExp(`^([ \\t]*)${key}\\b[ \\t]*[=( \\t][^\\n;]*`, 'gm'), (m) => `${m[1]}${key} = ${value}`);
      if (line.count) return line.text;
      const inserted = T.replaceMasked(code, masked, /\bdefaultConfig\s*\{/g, (m) => `${m[0]}\n        ${key} = ${value}`);
      if (!inserted.count) throw new ProjectError(`${scan.module.buildFile} has no defaultConfig block, so the ${key} cannot be set.`);
      return inserted.text;
    });
  setGradle('applicationId', `"${app.appId}"`);
  setGradle('versionCode', String(app.versionCode));
  setGradle('versionName', `"${T.escapeLiteral(app.versionName, scan.module.buildFile)}"`);

  for (const file of scan.googleServices) {
    edit(file, (source) => {
      const json = JSON.parse(source);
      const clients = json.client || [];
      if (clients.some((c) => c.client_info?.android_client_info?.package_name === app.appId)) return source;
      const mine = clients.find((c) => c.client_info?.android_client_info?.package_name === scan.appId) || clients[0];
      if (mine) mine.client_info.android_client_info.package_name = app.appId;
      return JSON.stringify(json, null, 2);
    });
  }

  // Pictures

  const removeResource = async (type, name) => {
    const found = scan.files.map(parseResource).filter((r) => r && r.type === type && r.name === name);
    for (const r of found) await fsp.rm(at(r.file), { force: true });
    return found;
  };

  /** The size, in dp, at which the original picture is shown when nothing else sets its size. */
  const sizeInDp = (found) => {
    const best = found.filter((r) => r.ext !== 'xml').sort((a, b) => b.density - a.density)[0];
    if (best) {
      const size = imageSize(at(best.file));
      if (!size) return null;
      const scale = best.density || 3;
      return { width: size.width / scale, height: size.height / scale };
    }
    const vector = found.find((r) => r.ext === 'xml');
    const xml = vector ? readText(at(vector.file)) : '';
    const dp = (key) => Number(/^([\d.]+)/.exec(T.getAttr(xml, `android:${key}`) || '')?.[1]);
    return dp('width') && dp('height') ? { width: dp('width'), height: dp('height') } : null;
  };

  const replacePicture = async (type, name, file, keepBox) => {
    const existing = scan.files.map(parseResource).filter((r) => r && r.type === type && r.name === name);
    if (!existing.length) throw outOfDate(`The picture "${name}"`);
    let box = sizeInDp(existing) || { width: 480, height: 480 };
    // A splash logo must stay inside its old box. Other pictures may have a new shape, so only the longest side counts.
    if (!keepBox) box = { width: Math.max(box.width, box.height), height: Math.max(box.width, box.height) };
    const shrink = Math.min(1, 800 / Math.max(box.width, box.height));
    const data = await renderImage(own(file), {
      maxWidth: Math.round(box.width * shrink * 4), maxHeight: Math.round(box.height * shrink * 4), upscale: true, format: 'webp',
    });
    await removeResource(type, name);
    await write(at(`${scan.module.resDir}/${type}-xxxhdpi/${name}.webp`), data);
  };

  const icon = app.icon;
  const iconScale = (icon.scale || 100) / 100;
  const colors = { app_maker_icon_background: icon.background };
  const foreground = (dp, density) => ({
    width: Math.round(dp * density), height: Math.round(dp * density), format: 'png',
    box: { width: 72 * iconScale * density * (dp / 108), height: 72 * iconScale * density * (dp / 108) },
  });
  const layers = new Map();
  for (const i of scan.icons) {
    for (const r of scan.files.map(parseResource)) {
      if (!r || r.ext !== 'xml' || r.type !== i.type || r.name !== i.name) continue;
      const m = /<foreground\b[^>]*"@(drawable|mipmap)\/(\w+)"/.exec(T.maskXml(readText(at(r.file))));
      if (m) layers.set(`${m[1]}/${m[2]}`, { type: m[1], name: m[2] });
    }
  }
  const icons = scan.icons.length ? scan.icons : [{ type: 'mipmap', name: 'app_maker_icon' }];
  if (!scan.icons.length) editManifestTag(applicationTag(), (tag) => T.setAttr(tag, 'android:icon', '@mipmap/app_maker_icon'));
  for (const { type, name } of icons) {
    await removeResource(type, name);
    for (const [bucket, density] of Object.entries(DENSITIES)) {
      const size = 48 * density;
      await write(at(`${scan.module.resDir}/${type}-${bucket}/${name}.png`), await renderImage(own(icon.file), {
        width: size, height: size, format: 'png', background: icon.background,
        shape: /round/i.test(name) ? 'circle' : 'rounded', box: { width: size * iconScale, height: size * iconScale },
      }));
    }
    await write(at(`${scan.module.resDir}/${type}-anydpi-v26/${name}.xml`),
      `<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@color/app_maker_icon_background" />\n    <foreground android:drawable="@mipmap/app_maker_icon_foreground" />\n</adaptive-icon>\n`);
  }
  for (const [bucket, density] of Object.entries(DENSITIES)) {
    await write(at(`${scan.module.resDir}/mipmap-${bucket}/app_maker_icon_foreground.png`), await renderImage(own(icon.file), foreground(108, density)));
  }
  // The old foreground is often reused as a logo inside the app, so it changes too.
  for (const { type, name } of layers.values()) {
    await removeResource(type, name);
    await write(at(`${scan.module.resDir}/${type}-xxxhdpi/${name}.png`), await renderImage(own(icon.file), foreground(108, 4)));
  }

  // Splash screen

  const splashFile = app.splash?.file || icon.file;
  const writeSplashPicture = async () => {
    const size = imageSize(own(splashFile));
    // Android cuts the splash picture to a circle 2/3 as wide as the picture, so keep the corners inside it.
    const ratio = size ? size.width / size.height : 1;
    const height = (1152 * (2 / 3)) / Math.hypot(ratio, 1);
    await write(at(`${scan.module.resDir}/drawable-xxxhdpi/app_maker_splash.webp`), await renderImage(own(splashFile), {
      width: 1152, height: 1152, format: 'webp', box: { width: height * ratio, height },
    }));
  };
  if (project.splash.mode === 'theme') {
    colors.app_maker_splash_background = app.splash?.background || icon.background;
    await writeSplashPicture();
    let count = 0;
    for (const file of scan.files.filter(isValuesFile)) {
      edit(file, (xml) => T.replaceMasked(xml, T.maskXml(xml), /<style\s[^>]*[^/>]>[\s\S]*?<\/style>/g, (style) => {
        const original = xml.slice(style.index, style.index + style[0].length);
        const picture = /(<item\s+name="(android:)?windowSplashScreenAnimatedIcon"\s*>)[\s\S]*?(<\/item>)/;
        const found = picture.exec(original);
        if (!found) return original;
        count += 1;
        let next = original
          .replace(picture, '$1@drawable/app_maker_splash$3')
          .replace(/[ \t]*<item\s+name="(android:)?windowSplashScreenIconBackgroundColor"\s*>[\s\S]*?<\/item>\r?\n?/g, '');
        const background = /(<item\s+name="(?:android:)?windowSplashScreenBackground"\s*>)[\s\S]*?(<\/item>)/;
        if (background.test(next)) next = next.replace(background, '$1@color/app_maker_splash_background$2');
        else next = next.replace(/<\/style>$/, `    <item name="${found[2] || ''}windowSplashScreenBackground">@color/app_maker_splash_background</item>\n    </style>`);
        return next;
      }).text);
    }
    if (!count) throw outOfDate('The splash screen theme');
  } else if (project.splash.mode === 'drawable') {
    await replacePicture(project.splash.type, project.splash.name, splashFile, true);
    const { theme } = scan.splash;
    if (theme && scan.splash.name === project.splash.name && !(scan.compileSdk < 31)) {
      await writeSplashPicture();
      const style = new RegExp(`<style\\s[^>]*name="${T.escapeRegex(theme)}"(?:[^>]*[^/>])?>`, 'g');
      for (const file of scan.files.filter(isValuesFile)) {
        edit(file, (xml) => T.replaceMasked(xml, T.maskXml(xml), style, (m) =>
          `${m[0]}\n        <item name="android:windowSplashScreenAnimatedIcon">@drawable/app_maker_splash</item>`).text);
      }
    }
  }

  await write(at(`${scan.module.resDir}/values/app_maker_colors.xml`),
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n${Object.entries(colors).map(([k, v]) => `    <color name="${k}">${v}</color>\n`).join('')}</resources>\n`);

  // Files, links and text chosen in Setup. An empty value keeps what the project has.

  for (const slot of project.slots) {
    const value = app.slots?.[slot.id];
    const { target } = slot;
    if (target.kind === 'drawable' && value?.file) await replacePicture(target.type, target.name, value.file, false);
    if (target.kind === 'file' && value?.file) {
      if (!scan.files.includes(target.file)) throw outOfDate(`The file "${target.file}"`);
      const ext = path.extname(target.file).toLowerCase();
      if (slot.type === 'image') {
        const format = ext === '.png' || ext === '.gif' ? 'png' : ext === '.webp' ? 'webp' : 'jpeg';
        await write(at(target.file), await renderImage(own(value.file), { maxWidth: 2560, maxHeight: 2560, format }));
      } else await fsp.copyFile(own(value.file), at(target.file));
    }
    if (target.kind === 'string' && value?.text && !setString(target.name, value.text)) throw outOfDate(`The text "${target.name}"`);
    if (target.kind === 'color' && value?.text) {
      if (!/^#[0-9A-F]{6}$/i.test(value.text)) throw new ProjectError(`"${value.text}" is not a colour.`);
      let count = 0;
      const find = new RegExp(`(<color\\s+name="${T.escapeRegex(target.name)}"\\s*>)[^<]*(</color>)`, 'g');
      for (const file of scan.files.filter(isValuesFile)) {
        edit(file, (xml) => {
          const result = T.replaceMasked(xml, T.maskXml(xml), find, (m) => m[1] + value.text + m[2]);
          count += result.count;
          return result.text;
        });
      }
      if (!count) throw outOfDate(`The colour "${target.name}"`);
    }
    if (target.kind === 'code' && value?.text) {
      let count = 0;
      if (scan.files.includes(target.file)) {
        edit(target.file, (code) => {
          const find = new RegExp(`"${T.escapeRegex(target.literal)}"`, 'g');
          const result = T.replaceMasked(code, T.maskCode(code), find, () => `"${T.escapeLiteral(value.text, target.file)}"`);
          count = result.count;
          return result.text;
        });
      }
      if (!count) throw outOfDate(`"${slot.label}" in ${target.file}`);
    }
  }

  // The switchable screen

  if (scan.kit === 'used' && app.screen) {
    const folder = `${scan.module.assetsDir}/app_maker`;
    await fsp.rm(at(folder), { recursive: true, force: true });
    const s = app.screen;
    const content = { type: s.type, background: s.background || '#FFFFFF' };
    if (s.type === 'image') {
      content.file = 'image.webp';
      content.fit = s.fit || 'fit';
      await write(at(`${folder}/image.webp`), await renderImage(own(s.image), { maxWidth: 2560, maxHeight: 2560, format: 'webp' }));
    } else if (s.type === 'web') content.url = s.url;
    else if (s.type === 'pdf') {
      content.file = 'document.pdf';
      await write(at(`${folder}/document.pdf`), await fsp.readFile(own(s.pdf)));
    } else if (s.type === 'video') {
      content.background = '#000000';
      content.loop = Boolean(s.loop);
      if (s.videoSource === 'link') content.url = s.videoUrl;
      else {
        content.file = `video${path.extname(s.video).toLowerCase()}`;
        await fsp.mkdir(at(folder), { recursive: true });
        await fsp.copyFile(own(s.video), at(`${folder}/${content.file}`));
      }
    } else Object.assign(content, { title: s.title || '', body: s.body || '' });
    await write(at(`${folder}/content.json`), `${JSON.stringify(content, null, 2)}\n`);
    if (content.url) {
      edit(scan.module.manifest, (xml) =>
        /android\.permission\.INTERNET"/.test(T.maskXml(xml))
          ? xml
          : xml.slice(0, T.maskXml(xml).search(/<application\b/)) + '<uses-permission android:name="android.permission.INTERNET" />\n\n    ' + xml.slice(T.maskXml(xml).search(/<application\b/)));
    }
  }
  return scan;
}

module.exports = { applyApp, APP_ID };
