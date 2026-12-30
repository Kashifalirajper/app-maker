'use strict';
// Finds the Android SDK and Java that Android Studio already installed.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const list = (dir) => {
  try {
    return fs.readdirSync(dir).map((name) => path.join(dir, name));
  } catch {
    return [];
  }
};
const compareVersions = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
};

function findSdk(projectRoot) {
  const candidates = [];
  if (projectRoot) {
    try {
      const line = /^sdk\.dir\s*=\s*(.+)$/m.exec(fs.readFileSync(path.join(projectRoot, 'local.properties'), 'utf8'));
      if (line) candidates.push(line[1].trim().replace(/\\([:\\= ])/g, '$1'));
    } catch { /* the project has no local.properties */ }
  }
  candidates.push(process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk'));
  for (const dir of candidates.filter(Boolean)) {
    const buildTools = list(path.join(dir, 'build-tools'))
      .filter((d) => /^\d+(\.\d+)*$/.test(path.basename(d)) && fs.existsSync(path.join(d, 'aapt2.exe')) && fs.existsSync(path.join(d, 'lib', 'apksigner.jar')))
      .sort((a, b) => compareVersions(path.basename(b), path.basename(a)))[0];
    if (buildTools) return { dir, buildTools };
  }
  return null;
}

function findJdks() {
  const programs = [process.env.ProgramFiles, process.env.ProgramW6432, path.join(process.env.LOCALAPPDATA || '', 'Programs')].filter(Boolean);
  const dirs = [];
  for (const base of programs) {
    for (const studio of [...list(path.join(base, 'Android')), ...list(base).filter((d) => /android studio/i.test(d))]) {
      dirs.push(path.join(studio, 'jbr'), path.join(studio, 'jre'));
    }
  }
  if (process.env.JAVA_HOME) dirs.push(process.env.JAVA_HOME);
  for (const base of programs) {
    for (const vendor of ['Java', 'Microsoft', 'Eclipse Adoptium', 'Amazon Corretto', 'Zulu', 'JetBrains']) dirs.push(...list(path.join(base, vendor)));
  }
  dirs.push(...list(path.join(os.homedir(), '.jdks')), ...list(path.join(os.homedir(), '.gradle', 'jdks')));
  const found = [];
  for (const dir of new Set(dirs.map((d) => path.normalize(d).replace(/\\$/, '')))) {
    const complete = ['java.exe', 'javac.exe', 'keytool.exe'].every((exe) => fs.existsSync(path.join(dir, 'bin', exe)));
    if (!complete) continue;
    try {
      const m = /JAVA_VERSION="(?:1\.)?(\d+)/.exec(fs.readFileSync(path.join(dir, 'release'), 'utf8'));
      if (m) found.push({ dir, version: Number(m[1]) });
    } catch { /* not a complete JDK */ }
  }
  return found;
}

// The newest Java that each Gradle version can run on: https://docs.gradle.org/current/userguide/compatibility.html
const NEWEST_JAVA = [['9.1', 25], ['8.14', 24], ['8.10', 23], ['8.8', 22], ['8.5', 21], ['8.3', 20], ['7.6', 19], ['7.5', 18], ['7.3', 17], ['7.0', 16], ['6.7', 15]];

function pickJdk(jdks, gradleVersion) {
  const version = gradleVersion || '8.5';
  const newest = (NEWEST_JAVA.find(([from]) => compareVersions(version, from) >= 0) || [null, 11])[1];
  const oldest = compareVersions(version, '8.0') >= 0 ? 17 : 11;
  return jdks.find((j) => j.version >= oldest && j.version <= newest) || null;
}

module.exports = { findSdk, findJdks, pickJdk };
