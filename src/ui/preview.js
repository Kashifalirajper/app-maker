'use strict';
// The phone on the right: how the icon, splash screen and app screen will look.

const Preview = {
  view: 'home',

  show(view) {
    Preview.view = view;
    for (const el of document.querySelectorAll('.view')) el.classList.toggle('on', el.dataset.view === view);
    for (const el of document.querySelectorAll('.tabs button')) el.setAttribute('aria-pressed', String(el.dataset.view === view));
  },

  update(app, state) {
    const stage = document.getElementById('stage');
    const views = { home: Preview.home(app), splash: Preview.splash(app, state), screen: Preview.screen(app, state) };
    const names = { home: 'Home screen', splash: 'Splash', screen: 'App screen' };
    stage.replaceChildren(
      h('div', { class: 'phone' }, Object.entries(views).map(([key, el]) => {
        el.classList.add('view');
        el.dataset.view = key;
        return el;
      })),
      h('div', { class: 'tabs' }, Object.entries(names).map(([key, name]) =>
        h('button', { type: 'button', 'data-view': key, onclick: () => Preview.show(key) }, name))),
    );
    Preview.show(Preview.view);
  },

  home(app) {
    let icon = h('i', { class: 'none' });
    if (app.icon.file) {
      icon = h('canvas');
      drawIcon(icon, app, 324).catch((error) => toast(error.message));
    }
    return h('div', { class: 'home' },
      h('div', { class: 'mine' }, icon, h('span', {}, app.name || 'App name')),
      Array.from({ length: 8 }, () => h('div', {}, h('i'))));
  },

  splash(app, state) {
    const mode = state.project.splash.mode;
    const file = app.splash.file || app.icon.file;
    const el = h('div', { class: 'splash' });
    el.style.background = mode === 'drawable' ? '#FFFFFF' : app.splash.background || app.icon.background;
    if (!file) return el;
    loadPicture(app.id, file).then((image) => {
      if (mode === 'drawable') {
        el.append(h('img', { src: image.src, alt: '' }));
        return;
      }
      // Same sizes as the finished app: the corners stay inside Android's circle.
      const canvas = h('canvas');
      const ratio = image.naturalWidth / image.naturalHeight;
      const height = (576 * (2 / 3)) / Math.hypot(ratio, 1);
      Imaging.draw(canvas, image, { width: 576, height: 576, box: { width: height * ratio, height } });
      el.append(canvas);
    }).catch((error) => toast(error.message));
    return el;
  },

  screen(app, state) {
    const el = h('div', { class: 'screen' });
    const empty = (text) => el.append(h('p', { class: 'empty' }, text));
    const picture = (file, fill) => loadPicture(app.id, file)
      .then((image) => el.replaceChildren(h('img', { src: image.src, alt: '', class: fill ? 'fill' : null })))
      .catch((error) => toast(error.message));

    if (state.scan?.kit !== 'used') {
      const slots = state.project.slots;
      const image = slots.find((s) => s.type === 'image' && app.slots[s.id]?.file);
      if (image) picture(app.slots[image.id].file, false);
      else empty(slots.length ? 'The screen from your Kotlin project, with the changes you make here.' : 'The screen from your Kotlin project.');
      return el;
    }
    const s = app.screen;
    el.style.background = s.type === 'video' ? '#000000' : s.background;
    if (s.type === 'image') {
      if (s.image) picture(s.image, s.fit === 'fill');
      else empty('Choose a picture');
    } else if (s.type === 'web') {
      if (s.url) el.append(h('div', { class: 'address' }, s.url.replace(/^https?:\/\//, '')), h('p', { class: 'empty' }, 'The website opens here, inside the app.'));
      else empty('Type a web address');
    } else if (s.type === 'pdf') {
      if (s.pdf) el.append(h('div', { class: 'sheet' }, h('b', {}, 'PDF'), originalName(s.pdf)));
      else empty('Choose a PDF');
    } else if (s.type === 'video') {
      if (s.videoSource === 'file' && s.video) el.append(h('video', { src: `${app.folder}/${encodeURIComponent(s.video)}`, muted: true, controls: true }));
      else if (s.videoSource === 'link' && s.videoUrl) el.append(h('p', { class: 'empty' }, 'The video from your link plays here.'));
      else empty('Choose a video');
    } else {
      const text = h('div', { class: 'text' }, s.title && h('b', {}, s.title), s.body && h('span', {}, s.body));
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(s.background.slice(i, i + 2), 16));
      text.style.color = r * 0.299 + g * 0.587 + b * 0.114 < 140 ? '#FFFFFF' : '#1C1C1E';
      if (s.title || s.body) el.append(text);
      else empty('Type some text');
    }
    return el;
  },
};
