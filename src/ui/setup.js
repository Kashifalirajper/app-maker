'use strict';
// Setup is done once, by the person who knows the Kotlin project.

const TYPE_NAMES = { image: 'Picture', pdf: 'PDF', video: 'Video', link: 'Link', text: 'Text', color: 'Colour' };

/** "WEB_URL" or "webUrl.pdf" -> "Web link": a first label for the form, which can be changed in Setup. */
function friendlyLabel(name) {
  const words = name.replace(/\.\w+$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase().replace(/\bur[il]\b/g, 'link').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A small square in a project's colour ("#RGB", "#RRGGBB" or "#AARRGGBB"), or an empty space. */
function swatch(value) {
  const el = h('i');
  if (value) el.style.background = plainColor(value);
  return el;
}

const Setup = {
  keyForm: null,

  open(state) {
    document.body.classList.add('wide');
    const main = document.getElementById('main');
    const top = main.querySelector('.setup')?.scrollTop || 0;
    const card = (title, ok, status, ...children) => h('section', { class: 'card' },
      h('header', {}, h('h2', {}, title), h('span', { class: `state ${ok ? 'ok' : 'todo'}` }, status)), children);
    main.replaceChildren(h('div', { class: 'scroll setup' }, h('div', { class: 'column' },
      h('div', {}, h('h1', {}, 'Setup'), h('p', { class: 'note' }, 'Do this once. After that, anyone can create apps from the form.')),
      Setup.project(card, state),
      state.scan && Setup.content(card, state),
      state.scan && Setup.splash(card, state),
      Setup.signing(card, state),
      h('section', { class: 'card' }, h('header', {}, h('h2', {}, 'Finished apps')),
        h('p', { class: 'path' }, state.outDir),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'plain', onclick: () => Setup.do('chooseOutDir') }, 'Change folder'),
          h('button', { type: 'button', class: 'link', onclick: () => ask('openOutDir') }, 'Open folder'))),
      state.ready && h('div', {}, h('button', { type: 'button', class: 'primary', onclick: App.newApp }, 'Create an app')))));
    main.querySelector('.setup').scrollTop = top;
  },

  async do(name, ...args) {
    const state = await ask(name, ...args);
    if (!state) return false;
    App.setState(state);
    Setup.open(state);
    return true;
  },

  project(card, state) {
    const { project, scan, scanError, tools } = state;
    const ok = Boolean(scan && tools.sdk && tools.java);
    const choose = h('button', { type: 'button', class: project ? 'plain' : 'primary', onclick: () => Setup.do('chooseProject') }, project ? 'Choose another folder' : 'Choose project folder');
    return card('Kotlin project', ok, ok ? 'Found' : project ? 'Needs attention' : 'Not chosen yet',
      !project && h('p', { class: 'note' }, 'Choose the folder of your Android Studio project. App Maker works on a copy, so your project is not changed when apps are created.'),
      project && h('p', { class: 'path' }, project.sample ? 'Sample app that comes with App Maker' : project.path),
      scan && h('p', {}, `${scan.appName}, version ${scan.versionName || 'not set'}, App ID ${scan.appId}`),
      scanError && h('p', { class: 'message bad' }, scanError),
      !tools.sdk && h('p', { class: 'message bad' }, 'The Android SDK was not found on this PC. Install Android Studio and open it once.'),
      scan && tools.sdk && !tools.java && h('p', { class: 'message bad' }, `No Java that works with Gradle ${scan.gradleVersion} was found on this PC. Install or update Android Studio.`),
      scan?.warnings.map((w) => h('p', { class: 'message' }, w)),
      scan?.flavors.length > 0 && h('label', { class: 'field' }, h('span', {}, 'Which flavor to build'),
        h('select', { onchange: (e) => Setup.do('setFlavor', e.target.value) }, scan.flavors.map((f) => h('option', { value: f, selected: f === project.flavor }, f)))),
      h('div', { class: 'row' }, choose,
        project && h('button', { type: 'button', class: 'plain', onclick: () => Setup.do('getState', true) }, 'Check again'),
        !project && h('button', { type: 'button', class: 'link', onclick: () => Setup.do('useSample') }, 'Try it with a sample app')));
  },

  content(card, state) {
    const { scan, project } = state;
    const { slots } = project;
    const known = new Map(scan.candidates.map((c) => [c.id, c]));
    const save = (next) => Setup.do('setSlots', next.map(({ id, label }) => ({ id, label })));
    const free = scan.candidates.filter((c) => !slots.some((s) => s.id === c.id));
    const add = h('select', { 'aria-label': 'Add something that can change', onchange: (e) => {
      const chosen = known.get(e.target.value);
      if (chosen) save([...slots, { id: chosen.id, label: friendlyLabel(chosen.label) }]);
    } }, h('option', { value: '' }, 'Add something from your project'),
    Object.entries(TYPE_NAMES).map(([type, name]) => {
      const options = free.filter((c) => c.type === type);
      return options.length > 0 && h('optgroup', { label: `${name}s` }, options.map((c) =>
        h('option', { value: c.id }, `${c.label}${c.value && !c.preview ? `: ${c.value.slice(0, 60)}` : ''}`)));
    }));
    const line = 'setContentView(com.appmaker.screen.AppMakerScreen(this))';
    const compose = 'AndroidView(factory = { com.appmaker.screen.AppMakerScreen(it) }, modifier = Modifier.fillMaxSize())';
    const kit = {
      used: () => [h('p', { class: 'message good' }, 'Your project has the switchable screen. In the form, people choose between image, web page, PDF, video and text.')],
      added: () => [
        h('p', {}, 'The file AppMakerScreen.kt is in your project. Now show it where the app has its changing screen, then press Check again above.'),
        h('p', { class: 'field-label' }, 'In an Activity'), h('pre', { class: 'code' }, line),
        h('p', { class: 'field-label' }, 'In Jetpack Compose'), h('pre', { class: 'code' }, compose),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'plain', onclick: () => ask('copyText', line) }, 'Copy Activity line'),
          h('button', { type: 'button', class: 'plain', onclick: () => ask('copyText', compose) }, 'Copy Compose line')),
      ],
      missing: () => [
        h('p', { class: 'note' }, 'To switch one screen between image, web page, PDF, video and text, add the switchable screen. This puts one Kotlin file and one small settings file in your project, and you then add one line of code.'),
        h('div', {}, h('button', { type: 'button', class: 'plain', onclick: () => Setup.do('installKit') }, 'Add switchable screen to my project')),
      ],
    }[scan.kit]();
    const ok = scan.kit === 'used' || slots.length > 0;
    return card('What can change', true, ok ? 'Chosen' : 'Name, icon and splash only',
      h('p', { class: 'note' }, 'The name, icon, splash screen, App ID and version can always change. Add the pictures, files, links, text and colours that should change too, such as the splash background, and give each a name that everyone understands.'),
      slots.length > 0 && h('ul', { class: 'slots' }, slots.map((slot) => {
        const c = known.get(slot.id);
        return h('li', {},
          c?.preview ? h('img', { src: c.preview, alt: '' }) : swatch(slot.type === 'color' && c?.value),
          h('span', { class: 'note' }, TYPE_NAMES[slot.type]),
          h('input', { type: 'text', value: slot.label, 'aria-label': 'Name in the form', onchange: (e) => save(slots.map((s) => (s.id === slot.id ? { ...s, label: e.target.value.trim() } : s))) }),
          h('span', { class: 'path', title: c?.detail || '' }, c ? c.detail.split('/').pop() : 'No longer in the project'),
          h('button', { type: 'button', class: 'link', onclick: () => save(slots.filter((s) => s.id !== slot.id)) }, 'Remove'));
      })),
      free.length > 0 && add,
      kit);
  },

  splash(card, state) {
    const { scan, project } = state;
    const { splash } = project;
    const value = splash.mode === 'drawable' ? `drawable:${splash.type}:${splash.name}` : splash.mode;
    const options = [
      scan.splash.mode === 'theme' && ['theme', "Android's splash screen, set in the app theme"],
      ...scan.candidates.filter((c) => c.target.kind === 'drawable').map((c) => [`drawable:${c.target.type}:${c.target.name}`, `Picture "${c.label}"`]),
      ['none', 'Nothing. Android shows the app icon by itself'],
    ].filter(Boolean);
    return card('Splash screen', true, splash.mode === 'none' ? 'App icon' : 'Found',
      h('label', { class: 'field' }, h('span', {}, 'What the splash picture replaces'),
        h('select', { onchange: (e) => Setup.do('setSplash', e.target.value) }, options.map(([v, label]) => h('option', { value: v, selected: v === value }, label)))));
  },

  signing(card, state) {
    const { signing, signingReady } = state;
    const show = (form) => { Setup.keyForm = form; Setup.open(state); };
    const current = signing?.mode === 'project' ? 'Uses the signing key from the Kotlin project.' : signing && `Key "${signing.alias}" in ${signing.file}`;
    const parts = [
      h('p', { class: 'note' }, 'Phones only install signed apps, and only accept an update signed with the same key. Use the key you already use for this app if you have one.'),
      signing && !signingReady && h('p', { class: 'message bad' }, 'The signing key file was moved or deleted. Choose it again.'),
      current && h('p', { class: 'path' }, current),
    ];
    if (Setup.keyForm === 'existing' || Setup.keyForm === 'new') parts.push(Setup[Setup.keyForm === 'new' ? 'newKey' : 'existingKey']());
    else {
      parts.push(h('div', { class: 'row' },
        h('button', { type: 'button', class: signingReady ? 'plain' : 'primary', onclick: () => show('existing') }, 'Use my signing key'),
        h('button', { type: 'button', class: 'plain', onclick: () => show('new') }, 'Create a new key'),
        state.scan?.signs && h('button', { type: 'button', class: 'plain', onclick: () => Setup.do('useProjectSigning') }, "Use the project's own key")));
    }
    return card('Signing key', signingReady, signingReady ? 'Ready' : 'Not chosen yet', parts);
  },

  cancelKey: () => h('button', { type: 'button', class: 'link', onclick: () => { Setup.keyForm = null; Setup.open(App.state); } }, 'Cancel'),

  existingKey() {
    let file = null;
    const shown = h('span', { class: 'path' }, 'No file chosen');
    const password = h('input', { type: 'password', id: 'key-password', autocomplete: 'off' });
    const keyPassword = h('input', { type: 'password', autocomplete: 'off', placeholder: 'Leave empty if it is the same' });
    const alias = h('select', { id: 'key-alias' });
    const aliasField = h('label', { class: 'field', hidden: true }, h('span', {}, 'Key name (alias)'), alias);
    const submit = h('button', { type: 'submit', class: 'primary' }, 'Use this key');
    return h('form', { class: 'column', onsubmit: async (e) => {
      e.preventDefault();
      if (!file) { toast('Choose the key file first.'); return; }
      working(submit, true);
      if (aliasField.hidden) {
        const names = await ask('readKey', file, password.value);
        if (names) alias.replaceChildren(...names.map((n) => h('option', { value: n }, n)));
        if (names?.length > 1) aliasField.hidden = false;
        if (names?.length !== 1) { working(submit, false); return; }
      }
      const state = await ask('saveKey', { file, alias: alias.value, password: password.value, keyPassword: keyPassword.value });
      working(submit, false);
      if (!state) return;
      Setup.keyForm = null;
      App.setState(state);
      Setup.open(state);
    } },
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'plain', onclick: async () => {
      const chosen = await ask('chooseKeyFile');
      if (chosen) { file = chosen; shown.textContent = chosen; aliasField.hidden = true; }
    } }, 'Choose key file'), shown),
    h('label', { class: 'field' }, h('span', {}, 'Password'), password),
    aliasField,
    h('details', {}, h('summary', {}, 'The key has its own password'), h('label', { class: 'field' }, h('span', {}, 'Key password'), keyPassword)),
    h('p', { class: 'note' }, 'The password is stored encrypted for your Windows account on this PC.'),
    h('div', { class: 'row' }, submit, Setup.cancelKey()));
  },

  newKey() {
    const owner = h('input', { type: 'text', id: 'key-owner', required: true });
    const password = h('input', { type: 'password', id: 'new-password', required: true, minlength: '8', autocomplete: 'off' });
    const again = h('input', { type: 'password', id: 'new-password-again', required: true, autocomplete: 'off' });
    const submit = h('button', { type: 'submit', class: 'primary' }, 'Save the key');
    return h('form', { class: 'column', onsubmit: async (e) => {
      e.preventDefault();
      if (password.value !== again.value) { toast('The two passwords are not the same.'); return; }
      working(submit, true);
      const state = await ask('createKey', { owner: owner.value.trim(), password: password.value });
      working(submit, false);
      if (!state) return;
      Setup.keyForm = null;
      App.setState(state);
      Setup.open(state);
    } },
    h('label', { class: 'field' }, h('span', {}, 'Your name or company'), owner),
    h('div', { class: 'pair' },
      h('label', { class: 'field' }, h('span', {}, 'New password (8 or more characters)'), password),
      h('label', { class: 'field' }, h('span', {}, 'Same password again'), again)),
    h('p', { class: 'message' }, 'Keep a copy of the key file and its password somewhere safe. Without them you cannot update your apps.'),
    h('div', { class: 'row' }, submit, Setup.cancelKey()));
  },
};
