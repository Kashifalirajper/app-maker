'use strict';
// Picture drawing shared by the live preview and by the finished app, so that both look the same.

const Imaging = {
  load(url) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('This picture could not be opened.'));
      image.src = url;
    });
  },

  /** Draws `image` fitted inside `box`, centred on a canvas of width x height. */
  draw(canvas, image, { width, height, background, box, shape }) {
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    if (shape) {
      ctx.beginPath();
      if (shape === 'circle') ctx.arc(width / 2, height / 2, width / 2, 0, Math.PI * 2);
      else ctx.roundRect(0, 0, width, height, width * 0.2);
      ctx.clip();
    }
    if (background) {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, width, height);
    }
    const fit = box || { width, height };
    const scale = Math.min(fit.width / image.naturalWidth, fit.height / image.naturalHeight);
    const w = image.naturalWidth * scale;
    const h = image.naturalHeight * scale;
    ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
    return canvas;
  },

  /** Whether the picture has see-through corners, and the colour along its edge. */
  inspect(image) {
    const size = 32;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0, size, size);
    const corners = [[1, 1], [size - 2, 1], [1, size - 2], [size - 2, size - 2]].map(([x, y]) => ctx.getImageData(x, y, 1, 1).data);
    const transparent = corners.some((c) => c[3] < 250);
    const hex = [0, 1, 2]
      .map((i) => Math.round(corners.reduce((sum, c) => sum + c[i], 0) / 4).toString(16).padStart(2, '0'))
      .join('');
    return { transparent, color: transparent ? '#FFFFFF' : `#${hex.toUpperCase()}` };
  },
};

// Used by the hidden window that prepares the final files (see render-host.js).
let current = { key: null, image: null };
const hasPicture = (key) => current.key === key;
async function setPicture(key, url) {
  current = { key, image: await Imaging.load(url) };
}
function renderPicture(options) {
  const { image } = current;
  let { width, height } = options;
  if (options.maxWidth) {
    const fit = Math.min(options.maxWidth / image.naturalWidth, options.maxHeight / image.naturalHeight);
    const scale = options.upscale ? fit : Math.min(1, fit);
    width = Math.max(1, Math.round(image.naturalWidth * scale));
    height = Math.max(1, Math.round(image.naturalHeight * scale));
  }
  const canvas = document.createElement('canvas');
  const background = options.background || (options.format === 'jpeg' ? '#FFFFFF' : null);
  Imaging.draw(canvas, image, { ...options, width, height, background });
  return canvas.toDataURL(`image/${options.format}`, 0.92).split(',')[1];
}
