'use strict';
// The form for one app, and the progress of creating it.

const STEPS = [
  ['copy', 'Copying the Kotlin project'],
  ['change', 'Adding your name, pictures and content'],
  ['build', 'Building the app'],
  ['sign', 'Signing the app'],
  ['check', 'Checking the finished app'],
];
const SCREEN_TYPES = { image: 'Image', web: 'Web page', pdf: 'PDF', video: 'Video', text: 'Text' };
const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
const megabytes = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;

const Form = {
  app: null,
  state: null,
  saveTimer: null,
  missing: [],

  open(app, state) {
    Form.app = app;
    Form.state = state;
    Form.appIdTyped = Boolean(app.appId && app.appIdTyped);
    document.body.classList.remove('wide');
    Form.render();
    Preview.view = 'home';
    Preview.update(app, state);
    Form.save();
    document.querySelector('.name-field').focus();
  },

  /** Call after every change: refreshes the phone now and stores the app shortly after. */
  changed() {
    Preview.update(Form.app, Form.state);
    clearTimeout(Form.saveTimer);
    Form.saveTimer = setTimeout(Form.save, 300);
  },

  async save() {
    clearTimeout(Form.saveTimer);
    const { app } = Form;
    if (!app) return;
    if (!app.lastBuild && !Form.appIdTyped) {
      app.appId = app.name.trim() ? (await ask('suggestAppId', app.id, app.name)) ?? app.appId : '';
      const field = document.getElementById('app-id');
      if (field) field.value = app.appId;
    }
    const missing = await ask('saveApp', app);
    if (Form.app !== app || !missing) return;
    Form.missing = missing;
    App.renderRail();
    Form.renderStatus();
  },

  renderStatus() {
    const status = document.getElementById('status');
    if (!status) return;
    const [first, ...rest] = Form.missing.filter((m) => m.field !== 'details' || Form.app.name.trim());
    status.textContent = first ? `${first.message}${rest.length ? `, and ${rest.length} more to go` : ''}` : 'Everything is ready.';
    document.getElementById('create').disabled = Form.missing.length > 0;
    if (first?.field === 'details') document.getElementById('details').open = true;
  },

  /** A picker for one file, with drag and drop. `set(file)` receives the stored name, or null when removed. */
  picker({ kind, field, file, set, hint, removable = true }) {
    const { app } = Form;
    const el = h('div', { class: `drop${file ? ' filled' : ''}`, 'data-field': field });
    const what = { image: 'picture', pdf: 'PDF', video: 'video' }[kind];
    const use = async (stored) => {
      if (!stored) return;
      await set(stored);
      el.replaceWith(Form.picker({ kind, field, file: stored, set, hint, removable }));
      Form.changed();
    };
    let thumb = h('div', { class: 'kind' }, { image: 'Picture', pdf: 'PDF', video: 'Video' }[kind]);
    if (file && kind === 'image') {
      thumb = h('img', { class: 'thumb', alt: '' });
      loadPicture(app.id, file).then((image) => { thumb.src = image.src; }).catch((error) => toast(error.message));
    }
    el.append(
      thumb,
      h('div', { class: 'text' }, h('b', {}, file ? originalName(file) : `Drop a ${what} here`), h('span', { class: 'note' }, hint)),
      h('div', { class: 'row' },
        file && removable && h('button', { type: 'button', class: 'link', onclick: () => {
          set(null);
          el.replaceWith(Form.picker({ kind, field, file: null, set, hint, removable }));
          Form.changed();
        } }, 'Remove'),
        h('button', { type: 'button', class: 'plain', onclick: async () => use(await ask('chooseFile', app.id, field, kind)) }, file ? 'Change' : `Choose ${what}`)),
    );
    el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('over'); });
    el.addEventListener('dragleave', () => el.classList.remove('over'));
    el.addEventListener('drop', async (e) => {
      e.preventDefault();
      el.classList.remove('over');
      const [dropped] = e.dataTransfer.files;
      if (dropped) use(await ask('importFile', app.id, field, kind, window.appMaker.pathOf(dropped)));
    });
    return el;
  },

  color(label, value, set) {
    return h('label', { class: 'row' }, h('input', { type: 'color', value, oninput: (e) => { set(e.target.value.toUpperCase()); Form.changed(); } }), label);
  },

  choices(name, options, value, set) {
    return h('div', { class: 'choices', role: 'radiogroup', 'aria-label': name }, Object.entries(options).map(([key, label]) =>
      h('label', {}, h('input', { type: 'radio', name, value: key, checked: key === value, onchange: () => { set(key); Form.changed(); } }), label)));
  },

  input(label, value, set, props = {}) {
    const tag = props.long ? 'textarea' : 'input';
    const { long, ...rest } = props;
    return h('label', { class: 'field' }, h('span', {}, label),
      h(tag, { ...(long ? {} : { type: 'text' }), spellcheck: 'false', value: value ?? '', oninput: (e) => { set(e.target.value); Form.changed(); }, ...rest }));
  },

  render() {
    const { app, state } = Form;
    const section = (title, view, ...children) =>
      h('section', { onfocusin: () => Preview.show(view), onpointerdown: () => Preview.show(view) }, title && h('h2', {}, title), children);

    const name = section(null, 'home',
      h('input', {
        class: 'name-field', type: 'text', value: app.name, placeholder: 'App name', 'aria-label': 'App name', maxlength: '50', spellcheck: 'false',
        oninput: (e) => { app.name = e.target.value; Form.changed(); },
      }),
      h('p', { class: 'note' }, 'This is the name people see under the icon on their phone.'));

    const iconOptions = h('div', { class: 'row icon-options' });
    const renderIconOptions = () => iconOptions.replaceChildren(
      Form.color('Background', app.icon.background, (v) => { app.icon.background = v; }),
      h('label', { class: 'row' }, 'Size', h('input', { type: 'range', min: '40', max: '150', step: '1', value: String(app.icon.scale), oninput: (e) => { app.icon.scale = Number(e.target.value); Form.changed(); } })));
    renderIconOptions();
    const icon = section('Icon', 'home',
      Form.picker({
        kind: 'image', field: 'icon', file: app.icon.file, removable: false, hint: 'A square PNG, 512 × 512 or larger, looks best.',
        set: async (file) => {
          app.icon.file = file;
          const { transparent, color } = Imaging.inspect(await loadPicture(app.id, file));
          app.icon.background = color;
          app.icon.scale = transparent ? 75 : 100;
          renderIconOptions();
        },
      }),
      iconOptions);

    const splash = state.project.splash.mode !== 'none' && section('Splash screen', 'splash',
      Form.picker({
        kind: 'image', field: 'splash', file: app.splash.file, set: (file) => { app.splash.file = file; },
        hint: 'Shown while the app opens. Leave it empty to use the app icon.',
      }),
      state.project.splash.mode === 'theme' && Form.color('Background', app.splash.background || app.icon.background, (v) => { app.splash.background = v; }));

    const details = h('details', { id: 'details' }, h('summary', {}, 'App ID and version'), h('div', {},
      Form.input('App ID', app.appId, (v) => { app.appId = v.trim(); app.appIdTyped = Boolean(v.trim()); Form.appIdTyped = app.appIdTyped; }, { id: 'app-id', readonly: Boolean(app.lastBuild) }),
      h('p', { class: 'note' }, app.lastBuild
        ? 'The App ID cannot change now, because phones use it to recognise updates of this app.'
        : 'Every app needs its own App ID. App Maker fills it in from the name. To update an app you made earlier without App Maker, type its old App ID here.'),
      h('div', { class: 'pair' },
        Form.input('Version', app.versionName, (v) => { app.versionName = v; }),
        Form.input('Version number', String(app.versionCode), (v) => { app.versionCode = Number(v); }, { type: 'number', min: '1', step: '1' })),
      h('p', { class: 'note' }, 'The version number must go up each time you update an app. App Maker does this for you.')));

    document.getElementById('main').replaceChildren(
      h('div', { class: 'scroll' }, h('div', { class: 'column' },
        name, icon, splash,
        state.scan.kit === 'used' && section('App screen', 'screen', Form.screen()),
        Form.slots(section),
        details,
        h('div', {}, h('button', { type: 'button', class: 'link danger', onclick: Form.remove }, 'Delete this app')))),
      h('div', { class: 'bar' },
        h('p', { class: 'status note', id: 'status', role: 'status' }),
        h('button', { type: 'button', class: 'primary', id: 'create', disabled: true, onclick: Form.build }, app.lastBuild ? 'Create update' : 'Create APK')));
  },

  screen() {
    const s = Form.app.screen;
    const body = h('section');
    const render = () => {
      const background = Form.color('Background', s.background, (v) => { s.background = v; });
      const parts = {
        image: () => [
          Form.picker({ kind: 'image', field: 'screen-image', file: s.image, set: (file) => { s.image = file; }, hint: 'PNG, JPG or WebP.' }),
          Form.choices('Picture size', { fit: 'Show whole picture', fill: 'Fill the screen' }, s.fit, (v) => { s.fit = v; }),
          background,
        ],
        web: () => [Form.input('Web address', s.url, (v) => { s.url = v.trim(); }, { placeholder: 'https://', id: 'web-address' })],
        pdf: () => [Form.picker({ kind: 'pdf', field: 'screen-pdf', file: s.pdf, set: (file) => { s.pdf = file; }, hint: 'The PDF is stored in the app and opens without internet.' })],
        video: () => [
          Form.choices('Where the video is', { file: 'Video file', link: 'Video link' }, s.videoSource, (v) => { s.videoSource = v; render(); }),
          s.videoSource === 'file'
            ? Form.picker({ kind: 'video', field: 'screen-video', file: s.video, set: (file) => { s.video = file; }, hint: 'MP4 works on every phone. The file makes the app bigger.' })
            : Form.input('Video address', s.videoUrl, (v) => { s.videoUrl = v.trim(); }, { placeholder: 'https://example.com/video.mp4' }),
          s.videoSource === 'link' && h('p', { class: 'note' }, 'Use a link that ends in a video file. For YouTube, choose Web page instead.'),
          h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: Boolean(s.loop), onchange: (e) => { s.loop = e.target.checked; Form.changed(); } }), 'Play again when it ends'),
        ],
        text: () => [
          Form.input('Title', s.title, (v) => { s.title = v; }),
          Form.input('Text', s.body, (v) => { s.body = v; }, { long: true }),
          background,
        ],
      };
      body.replaceChildren(...parts[s.type]().filter(Boolean));
    };
    render();
    return [Form.choices('What the app shows', SCREEN_TYPES, s.type, (v) => { s.type = v; render(); }), body];
  },

  slots(section) {
    const { app, state } = Form;
    const { slots } = state.project;
    if (!slots.length) {
      return state.scan.kit !== 'used' && h('p', { class: 'message' },
        'Only the name, icon and splash screen can change at the moment. In Setup you can choose what else may change, such as the picture, PDF or link on the app screen.');
    }
    const current = (slot) => state.scan.candidates.find((c) => c.id === slot.id)?.value || '';
    return section(state.scan.kit === 'used' ? 'More content' : 'App screen', 'screen', slots.map((slot) => {
      const value = app.slots[slot.id] || {};
      const set = (next) => { app.slots[slot.id] = next; };
      if (slot.type === 'color') {
        return Form.color(slot.label, value.text || plainColor(current(slot) || '#FFFFFF'), (text) => set({ text }));
      }
      if (slot.type === 'link' || slot.type === 'text') {
        return Form.input(slot.label, value.text, (text) => set({ text: slot.type === 'link' ? text.trim() : text }), {
          placeholder: current(slot), long: slot.type === 'text' && current(slot).length > 60,
        });
      }
      return h('div', {}, h('p', { class: 'field-label' }, slot.label), Form.picker({
        kind: slot.type, field: `slot-${slot.label}`, file: value.file, set: (file) => set({ file }), hint: 'Leave it empty to keep the one in the Kotlin project.',
      }));
    }));
  },

  async remove() {
    const state = await ask('deleteApp', Form.app.id);
    if (!state) return;
    clearTimeout(Form.saveTimer);
    Form.app = null;
    App.setState(state);
    App.home();
  },

  // Creating the app

  async build() {
    await Form.save();
    if (Form.missing.length) return;
    const { app } = Form;
    const started = Date.now();
    let step = -1;
    let stepStarted = started;
    const lines = [];
    const items = STEPS.map(([, label]) => h('li', {}, h('span', {}, label), h('time')));
    const log = h('pre', { class: 'log' });
    const title = h('h1', {}, `Creating ${app.name}`);
    const note = h('p', { class: 'note' }, app.lastBuild
      ? `Last time this took ${clock(app.lastBuild.ms)} minutes.`
      : 'The first app usually takes a few minutes. Later ones are quicker.');
    const outcome = h('div', { class: 'column' });
    outcome.style.gap = '16px';
    const actions = h('div', { class: 'bar' }, h('p', { class: 'status note' }, 'You can use other programs while this runs.'),
      h('button', { type: 'button', class: 'plain', onclick: (e) => { e.target.disabled = true; e.target.textContent = 'Stopping'; ask('cancelBuild'); } }, 'Stop'));
    const details = h('details', {}, h('summary', {}, 'Technical details'), log);
    const main = document.getElementById('main');
    main.replaceChildren(h('div', { class: 'scroll' }, h('div', { class: 'column' },
      h('section', {}, title, note), outcome, h('ol', { class: 'steps' }, items), details)), actions);
    main.focus();

    const tick = setInterval(() => { if (step >= 0) items[step].lastChild.textContent = clock(Date.now() - stepStarted); }, 500);
    App.buildListener = (event) => {
      if (event.line !== undefined) {
        lines.push(event.line);
        log.textContent = lines.slice(-400).join('\n');
        if (details.open) log.scrollTop = log.scrollHeight;
      }
      if (event.step) {
        if (step >= 0) items[step].className = 'done';
        step = STEPS.findIndex(([id]) => id === event.step);
        items[step].className = 'now';
        stepStarted = Date.now();
      }
    };
    App.busy = true;
    App.renderRail();
    const result = await ask('build', app.id);
    App.busy = false;
    App.buildListener = null;
    clearInterval(tick);
    if (result) {
      // The build raised the version, so the copy in the form is out of date and must not be saved over it.
      Form.app = result.state.apps.find((a) => a.id === app.id);
      App.setState(result.state);
    }
    const back = (label, kind = 'plain') => h('button', { type: 'button', class: kind, onclick: () => App.openApp(app.id) }, label);
    if (result?.cancelled || !result) {
      App.openApp(app.id);
      return;
    }
    if (result.done) {
      items.forEach((item) => { item.className = 'done'; });
      title.textContent = `${app.name} is ready`;
      note.textContent = `Finished in ${clock(result.done.ms)} minutes.`;
      outcome.append(
        h('p', { class: 'message good' }, 'Copy the APK file to an Android phone and open it there to install the app.'),
        h('p', { class: 'path' }, `${result.done.file}  (${megabytes(result.done.size)})`));
      actions.replaceChildren(h('p', { class: 'status' }), back('Back to the form'),
        h('button', { type: 'button', class: 'primary', onclick: () => ask('showFile', app.id) }, 'Show the APK file'));
    } else {
      if (step >= 0) items[step].className = 'bad';
      title.textContent = `${app.name} was not created`;
      note.textContent = '';
      log.textContent = result.log || result.failed;
      outcome.append(h('p', { class: 'message bad', role: 'alert' }, result.failed));
      actions.replaceChildren(h('p', { class: 'status' }),
        h('button', { type: 'button', class: 'plain', onclick: async (e) => { await ask('copyText', `${result.failed}\n\n${result.log}`); e.target.textContent = 'Copied'; } }, 'Copy details'),
        back('Back to the form', 'primary'));
    }
  },
};
