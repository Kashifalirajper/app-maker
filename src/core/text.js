'use strict';
// Small, position-preserving helpers for editing XML, Gradle, Kotlin and Java files.
// Comments are blanked out before searching, so commented-out code is never matched or changed.

const blank = (s) => s.replace(/[^\n]/g, ' ');

function maskXml(source) {
  return source.replace(/<!--[\s\S]*?-->/g, blank);
}

function maskCode(source) {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const rest = source.slice(i, i + 3);
    let end;
    if (rest.startsWith('//')) {
      end = source.indexOf('\n', i);
      if (end < 0) end = source.length;
      out += blank(source.slice(i, end));
    } else if (rest.startsWith('/*')) {
      end = source.indexOf('*/', i + 2);
      end = end < 0 ? source.length : end + 2;
      out += blank(source.slice(i, end));
    } else if (rest === '"""' || rest === "'''") {
      end = source.indexOf(rest, i + 3);
      end = end < 0 ? source.length : end + 3;
      out += source.slice(i, end);
    } else if (source[i] === '"' || source[i] === "'") {
      end = i + 1;
      while (end < source.length && source[end] !== source[i] && source[end] !== '\n') {
        end += source[end] === '\\' ? 2 : 1;
      }
      end = Math.min(end + 1, source.length);
      out += source.slice(i, end);
    } else {
      end = i + 1;
      out += source[i];
    }
    i = end;
  }
  return out;
}

/** Runs `regex` on the masked text, but applies `replacer(match)` to the original. Returns { text, count }. */
function replaceMasked(source, masked, regex, replacer) {
  let text = '';
  let last = 0;
  let count = 0;
  for (const match of masked.matchAll(regex)) {
    text += source.slice(last, match.index) + replacer(match);
    last = match.index + match[0].length;
    count += 1;
  }
  return { text: text + source.slice(last), count };
}

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const escapeAttr = (s) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const unescapeXml = (s) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** Escapes text for the body of an Android <string>. */
function escapeResource(value) {
  const s = value
    .replace(/\\/g, '\\\\')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/'/g, "\\'")
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, '\\n');
  return /^[@?]/.test(s) ? `\\${s}` : s;
}

const unescapeResource = (s) =>
  unescapeXml(s.trim())
    .replace(/^"([\s\S]*)"$/, '$1')
    .replace(/\\n/g, '\n')
    .replace(/\\(['"@?\\])/g, '$1');

/** Escapes text for a "..." literal in a .kt, .kts, .java or .gradle file. */
function escapeLiteral(value, file) {
  const s = value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\n');
  return /\.java$/i.test(file) ? s : s.replace(/\$/g, '\\$');
}

const unescapeLiteral = (s) => s.replace(/\\n/g, '\n').replace(/\\(["'$\\])/g, '$1');

const getAttr = (tag, name) => {
  const match = new RegExp(`\\s${escapeRegex(name)}\\s*=\\s*(["'])([\\s\\S]*?)\\1`).exec(tag);
  return match ? match[2] : null;
};

function setAttr(tag, name, value) {
  const attr = `${name}="${value}"`;
  const regex = new RegExp(`(\\s)${escapeRegex(name)}\\s*=\\s*(["'])[\\s\\S]*?\\2`);
  if (regex.test(tag)) return tag.replace(regex, (_, space) => space + attr);
  return tag.replace(/\s*(\/?>)$/, (_, close) => `\n        ${attr}${close}`);
}

module.exports = {
  maskXml, maskCode, replaceMasked, escapeRegex, escapeAttr, escapeResource, unescapeResource,
  escapeLiteral, unescapeLiteral, getAttr, setAttr,
};
