'use strict';
// Reads a Kotlin or Java Android project and works out what can change from app to app.
const path = require('node:path');
const { walk, readText } = require('./files');
const { maskXml, maskCode, getAttr, unescapeResource, unescapeLiteral } = require('./text');

class ProjectError extends Error {}

const IMAGE = /\.(png|jpe?g|webp|gif)$/i;
const VIDEO = /\.(mp4|webm|mkv|3gp)$/i;
const DENSITY = { ldpi: 0.75, mdpi: 1, tvdpi: 1.33, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };

/** "app/src/main/res/drawable-xhdpi/logo.png" -> parts, or null if it is not a drawable or mipmap. */
function parseResource(file) {
  const m = /^((?:.*\/)?src\/([^/]+)\/res)\/(drawable|mipmap)(-[^/]+)?\/([^/]+?)(\.9)?\.(\w+)$/.exec(file);
  if (!m || /test/i.test(m[2])) return null;
  const qualifiers = (m[4] || '').slice(1).split('-');
  const bucket = qualifiers.find((q) => q in DENSITY);
  const density = bucket ? DENSITY[bucket] : qualifiers.includes('nodpi') || qualifiers.includes('anydpi') ? 0 : 1;
  return { file, resDir: m[1], type: m[3], name: m[5], ext: m[7].toLowerCase(), density, ninePatch: Boolean(m[6]) };
}

const isValuesFile = (file) => /(^|\/)src\/(?!.*test)[^/]+\/res\/values[^/]*\/[^/]+\.xml$/i.test(file);
const isCodeFile = (file) => /(^|\/)src\/(?!.*test)[^/]+\/.*\.(kt|java)$/i.test(file);

const parseRef = (value, kind) => {
  const m = new RegExp(`^@(?:\\+)?(${kind})/([\\w.]+)$`).exec((value || '').trim());
  return m ? { type: m[1], name: m[2] } : null;
};

function readManifest(source) {
  const masked = maskXml(source);
  const application = /<application\b[^>]*>/.exec(masked);
  if (!application) throw new ProjectError('The AndroidManifest.xml file has no <application> tag.');
  let launcher = null;
  for (const m of masked.matchAll(/<(activity|activity-alias)\b[^>]*?(\/>|>[\s\S]*?<\/\1>)/g)) {
    if (/android\.intent\.category\.LAUNCHER"/.test(m[0]) && getAttr(m[0], 'android:enabled') !== 'false') {
      launcher = /^<[^>]*>/.exec(m[0])[0];
      break;
    }
  }
  return { application: application[0], launcher };
}

/** Finds `name { ... }` or `getByName("name") { ... }` in Gradle code and returns the text inside the braces. */
function gradleBlock(masked, name) {
  const start = new RegExp(`\\b${name}(?:[\"']\\s*\\))?\\s*\\{`).exec(masked);
  if (!start) return null;
  let depth = 0;
  for (let i = start.index + start[0].length - 1; i < masked.length; i += 1) {
    if (masked[i] === '{') depth += 1;
    if (masked[i] === '}' && --depth === 0) return masked.slice(start.index + start[0].length, i);
  }
  return null;
}

function gradleChildren(block) {
  const names = [];
  let depth = 0;
  let head = '';
  for (const c of block) {
    if (c === '{') {
      if (depth === 0) {
        const m = /(?:(?:create|register|getByName)\s*\(\s*["'](\w+)["']\s*\)|(\w+))\s*$/.exec(head);
        if (m) names.push(m[1] || m[2]);
      }
      depth += 1;
      head = '';
    } else if (c === '}') {
      depth -= 1;
      head = '';
    } else if (depth === 0) head += c;
  }
  return names;
}

const gradleValue = (masked, key) => {
  const m = new RegExp(`^[ \\t]*${key}\\b[ \\t]*[=(]?[ \\t]*(["']?)([^"'\\n)]*)\\1`, 'm').exec(masked);
  return m ? m[2].trim() : null;
};

async function scanProject(root) {
  let files;
  try {
    files = await walk(root);
  } catch {
    throw new ProjectError(`The project folder could not be opened: ${root}`);
  }
  const has = new Set(files);
  const read = (file) => readText(path.join(root, file));
  if (!files.some((f) => /^settings\.gradle(\.kts)?$/.test(f))) {
    throw new ProjectError('This is not the main folder of an Android project. Choose the folder that contains settings.gradle or settings.gradle.kts.');
  }
  if (!has.has('gradle/wrapper/gradle-wrapper.jar') || !has.has('gradle/wrapper/gradle-wrapper.properties')) {
    throw new ProjectError('The project has no Gradle wrapper (gradle/wrapper). Open it once in Android Studio, or run "gradle wrapper" in it.');
  }

  const modules = files
    .filter((f) => /(^|\/)build\.gradle(\.kts)?$/.test(f))
    .map((buildFile) => ({ buildFile, dir: path.posix.dirname(buildFile) === '.' ? '' : path.posix.dirname(buildFile) }))
    .filter((m) => has.has(`${m.dir && `${m.dir}/`}src/main/AndroidManifest.xml`))
    .filter((m) => /\bapplicationId\b|com\.android\.application|plugins\.android\.application/.test(maskCode(read(m.buildFile))));
  if (!modules.length) throw new ProjectError('No Android app was found in this project.');
  const module = modules.find((m) => m.dir === 'app') || modules[0];
  const inModule = (file) => (module.dir ? `${module.dir}/${file}` : file);
  module.gradlePath = module.dir ? `:${module.dir.replace(/\//g, ':')}` : '';
  module.manifest = inModule('src/main/AndroidManifest.xml');
  module.resDir = inModule('src/main/res');
  module.assetsDir = inModule('src/main/assets');

  const warnings = [];
  if (modules.length > 1) warnings.push(`The project has ${modules.length} apps in it. App Maker uses "${module.dir}".`);

  const build = maskCode(read(module.buildFile));
  const manifest = readManifest(read(module.manifest));
  const flavorBlock = gradleBlock(build, 'productFlavors');
  const flavors = flavorBlock ? gradleChildren(flavorBlock) : [];
  if (/flavorDimensions\b[^\n]*,/.test(build)) {
    warnings.push('The project uses more than one flavor dimension, which App Maker does not support yet.');
  }

  // Text in res/values
  const strings = [];
  const colors = new Map();
  const themes = [];
  for (const file of files.filter(isValuesFile)) {
    const xml = maskXml(read(file));
    for (const m of xml.matchAll(/<string\s+([^>]*[^/>])>([\s\S]*?)<\/string>/g)) {
      const name = getAttr(` ${m[1]}`, 'name');
      if (name) strings.push({ file, name, value: unescapeResource(m[2]), main: /\/values\//.test(file) });
    }
    for (const m of xml.matchAll(/<color\s+name="(\w+)"\s*>\s*(#[0-9a-fA-F]{3,8})\s*<\/color>/g)) {
      if (!colors.has(m[1])) colors.set(m[1], { file, value: m[2] });
    }
    for (const m of xml.matchAll(/<style\s+([^>]*[^/>])>([\s\S]*?)<\/style>/g)) {
      const items = {};
      for (const i of m[2].matchAll(/<item\s+name="(?:android:)?(\w+)"\s*>([\s\S]*?)<\/item>/g)) items[i[1]] = i[2].trim();
      themes.push({ file, name: getAttr(` ${m[1]}`, 'name'), items });
    }
  }
  const stringValue = (name) => (strings.find((s) => s.name === name && s.main) || strings.find((s) => s.name === name))?.value;

  const labels = [manifest.application, manifest.launcher]
    .map((tag) => tag && getAttr(tag, 'android:label'))
    .filter(Boolean);
  const labelNames = labels.map((l) => parseRef(l, 'string')?.name).filter(Boolean);
  const appName = labels.length ? (stringValue(parseRef(labels.at(-1), 'string')?.name) ?? labels.at(-1)) : null;

  // Pictures
  const resources = files.map(parseResource).filter(Boolean);
  const icons = [manifest.application, manifest.launcher]
    .flatMap((tag) => (tag ? [getAttr(tag, 'android:icon'), getAttr(tag, 'android:roundIcon')] : []))
    .map((ref) => parseRef(ref, 'drawable|mipmap'))
    .filter(Boolean)
    .filter((ref, i, all) => all.findIndex((o) => o.type === ref.type && o.name === ref.name) === i);
  if (!icons.length) warnings.push('The app has no icon in AndroidManifest.xml, so App Maker adds one.');
  const iconLayers = resources
    .filter((r) => r.ext === 'xml' && icons.some((i) => i.type === r.type && i.name === r.name))
    .flatMap((r) => [...maskXml(read(r.file)).matchAll(/"@(drawable|mipmap)\/(\w+)"/g)].map((m) => ({ type: m[1], name: m[2] })));
  const isIcon = (r) => [...icons, ...iconLayers].some((i) => i.type === r.type && i.name === r.name);

  const pictures = new Map();
  for (const r of resources) {
    if (isIcon(r) || r.ninePatch) continue;
    if (r.ext === 'xml' && !/<vector\b/.test(read(r.file))) continue;
    if (r.ext !== 'xml' && !IMAGE.test(r.file)) continue;
    const key = `${r.type}/${r.name}`;
    const known = pictures.get(key);
    if (!known || (r.ext !== 'xml' && r.density >= known.density)) {
      pictures.set(key, { type: r.type, name: r.name, file: r.file, density: r.density, preview: r.ext !== 'xml' });
    }
  }

  // Splash screen
  const themeSplash = themes.filter((t) => t.items.windowSplashScreenAnimatedIcon);
  const drawableInside = (ref) => {
    const target = parseRef(ref, 'drawable|mipmap');
    if (!target) return null;
    if (pictures.has(`${target.type}/${target.name}`)) return target;
    const xml = resources.find((r) => r.type === target.type && r.name === target.name && r.ext === 'xml');
    if (!xml) return null;
    for (const m of maskXml(read(xml.file)).matchAll(/"@(drawable|mipmap)\/(\w+)"/g)) {
      if (pictures.has(`${m[1]}/${m[2]}`)) return { type: m[1], name: m[2] };
    }
    return null;
  };
  let splash = { mode: 'none' };
  if (themeSplash.length) splash = { mode: 'theme' };
  else {
    const themeName = parseRef(getAttr(manifest.launcher || '', 'android:theme') || getAttr(manifest.application, 'android:theme'), 'style')?.name;
    const background = themes.find((t) => t.name === themeName && t.items.windowBackground)?.items.windowBackground;
    const behind = drawableInside(background);
    const found = behind || [...pictures.values()].find((p) => /splash/i.test(p.name));
    if (found) splash = { mode: 'drawable', type: found.type, name: found.name };
    // From Android 12 the system shows the app icon instead of this background, so remember where to tell it otherwise.
    if (behind) splash.theme = themeName;
  }

  // Everything else that can change
  const candidates = [];
  const add = (type, label, detail, target, value) =>
    candidates.push({ id: `${target.kind}:${target.file || target.type || ''}:${target.name || target.literal || ''}`, type, label, detail, target, value });
  for (const p of pictures.values()) {
    add('image', p.name, p.file, { kind: 'drawable', type: p.type, name: p.name }, p.preview ? p.file : null);
  }
  const kitFolder = `${module.assetsDir}/app_maker/`;
  for (const file of files) {
    if (file.startsWith(kitFolder) || !/(^|\/)src\/(?!.*test)[^/]+\/(assets|res\/raw)\//i.test(file)) continue;
    const type = /\.pdf$/i.test(file) ? 'pdf' : VIDEO.test(file) ? 'video' : IMAGE.test(file) ? 'image' : null;
    if (type) add(type, path.posix.basename(file), file, { kind: 'file', file }, type === 'image' ? file : null);
  }
  const isUrl = (v) => /^https?:\/\/\S+$/.test(v);
  for (const s of strings.filter((x) => x.main && !labelNames.includes(x.name))) {
    add(isUrl(s.value) ? 'link' : 'text', s.name, s.file, { kind: 'string', name: s.name }, s.value);
  }
  for (const [name, c] of colors) add('color', name, c.file, { kind: 'color', name }, c.value);
  const code = files.filter(isCodeFile);
  let kit = 'missing';
  for (const file of code) {
    const source = read(file);
    if (/(^|\/)AppMakerScreen\.kt$/.test(file)) { if (kit === 'missing') kit = 'added'; continue; }
    const masked = maskCode(source);
    if (/\bAppMakerScreen\s*\(/.test(masked)) kit = 'used';
    const seen = new Set();
    const named = /\b(?:val|String)\s+(\w+)\s*(?::\s*String\s*)?=\s*"((?:[^"\\\n]|\\.)*)"/g;
    for (const m of masked.matchAll(named)) {
      const value = unescapeLiteral(m[2]);
      const constant = /^[A-Z][A-Z0-9_]*$/.test(m[1]);
      if (seen.has(m[2]) || !value || /(^|[^\\])\$/.test(m[2]) || !(constant || isUrl(value))) continue;
      seen.add(m[2]);
      add(isUrl(value) ? 'link' : 'text', m[1], file, { kind: 'code', file, literal: m[2] }, value);
    }
    for (const m of masked.matchAll(/"(https?:\/\/(?:[^"\\\n$]|\\.)+)"/g)) {
      if (seen.has(m[1])) continue;
      seen.add(m[1]);
      add('link', path.posix.basename(file), file, { kind: 'code', file, literal: m[1] }, unescapeLiteral(m[1]));
    }
  }

  const googleServices = files.filter((f) => /(^|\/)google-services\.json$/.test(f) && f.startsWith(module.dir));
  if (googleServices.length) {
    warnings.push('The project uses Firebase. New apps share its Firebase settings. If push messages or sign-in stop working in a new app, add its App ID to your Firebase project.');
  }
  if (/android:authorities="[^"$]+"/.test(maskXml(read(module.manifest)))) {
    warnings.push('AndroidManifest.xml has a fixed provider authority. Two of these apps cannot be on one phone until it uses ${applicationId}.');
  }
  const wrapper = read('gradle/wrapper/gradle-wrapper.properties');

  return {
    root,
    files,
    module,
    appName,
    appId: gradleValue(build, 'applicationId') || gradleValue(build, 'namespace') || getAttr(maskXml(read(module.manifest)), 'package'),
    versionName: gradleValue(build, 'versionName'),
    versionCode: gradleValue(build, 'versionCode'),
    compileSdk: Number(gradleValue(build, 'compileSdk(?:Version)?')) || null,
    gradleVersion: /gradle-(\d+(?:\.\d+)*)/.exec(wrapper)?.[1] || null,
    labels,
    icons,
    iconPreview: resources
      .filter((r) => icons.some((i) => i.type === r.type && i.name === r.name) && IMAGE.test(r.file))
      .sort((a, b) => b.density - a.density)[0]?.file || null,
    flavors,
    splash,
    candidates,
    kit,
    googleServices,
    signs: /\bsigningConfig\b/.test(gradleBlock(gradleBlock(build, 'buildTypes') || '', 'release') || ''),
    warnings,
  };
}

module.exports = { scanProject, parseResource, isValuesFile, parseRef, ProjectError, IMAGE };
