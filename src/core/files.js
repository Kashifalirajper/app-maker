'use strict';
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const SKIP = new Set(['.git', '.gradle', '.idea', '.kotlin', '.cxx', '.externalNativeBuild', 'node_modules', 'captures']);

const isBuildOutput = (name, siblings) =>
  name === 'build' && siblings.some((s) => /^(build|settings)\.gradle(\.kts)?$/.test(s));

async function listDir(dir) {
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  const names = entries.map((e) => e.name);
  return entries.filter((e) => !(e.isDirectory() && (SKIP.has(e.name) || isBuildOutput(e.name, names))));
}

/** Every project file as a path relative to `root` with forward slashes, without build output. */
async function walk(root, relative = '') {
  const files = [];
  for (const entry of await listDir(path.join(root, relative))) {
    const child = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...(await walk(root, child)));
    else if (entry.isFile()) files.push(child);
  }
  return files;
}

/**
 * Makes `target` an exact copy of `source`, leaving Gradle's own output in `target` alone so that
 * the next build is quick. Files changed for the previous app have a new time stamp, so they are restored.
 */
async function mirror(source, target) {
  const wanted = await walk(source);
  const wantedSet = new Set(wanted);
  await fsp.mkdir(target, { recursive: true });
  for (const file of await walk(target)) {
    if (!wantedSet.has(file)) await fsp.rm(path.join(target, file), { force: true });
  }
  for (const file of wanted) {
    const from = path.join(source, file);
    const to = path.join(target, file);
    const a = await fsp.stat(from);
    const b = await fsp.stat(to).catch(() => null);
    if (b && b.size === a.size && Math.abs(b.mtimeMs - a.mtimeMs) < 2) continue;
    await fsp.mkdir(path.dirname(to), { recursive: true });
    await fsp.rm(to, { force: true });
    await fsp.copyFile(from, to);
    await fsp.chmod(to, 0o666);
    await fsp.utimes(to, a.atime, a.mtime);
  }
}

async function write(file, data) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, data);
}

const readText = (file) => fs.readFileSync(file, 'utf8');

/** Width and height in pixels from the header of a PNG, JPEG, GIF or WebP file, or null. */
function imageSize(file) {
  const b = fs.readFileSync(file);
  if (b.length < 30) return null;
  if (b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.toString('latin1', 0, 3) === 'GIF') return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const kind = b.toString('latin1', 12, 16);
    if (kind === 'VP8X') return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
    if (kind === 'VP8L') {
      const bits = b.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i += 1; continue; }
      const marker = b[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
      }
      i += marker === 0xff ? 1 : 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}

module.exports = { walk, mirror, write, readText, imageSize };
