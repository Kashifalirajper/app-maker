'use strict';
// Starts the app and moves between Setup and the form.

const App = {
  state: null,
  busy: false,
  buildListener: null,

  setState(state) {
    App.state = state;
    App.renderRail();
  },

  renderRail() {
    const { state } = App;
    const open = document.body.classList.contains('wide') ? null : Form.app?.id;
    // The open app is newer than the stored list, so show its current name and icon.
    const apps = state.apps.map((a) => (a.id === Form.app?.id ? Form.app : a));
    document.getElementById('apps').replaceChildren(...(apps.length ? apps.map((a) => {
      let icon = h('i');
      if (a.icon.file) {
        icon = h('canvas');
        drawIcon(icon, a, 64).catch(() => {});
      }
      return h('button', { type: 'button', class: 'app-row', 'aria-current': String(a.id === open), disabled: App.busy, onclick: () => App.openApp(a.id) }, icon, h('span', {}, a.name || 'Untitled app'));
    }) : [h('p', { class: 'note' }, 'Your apps appear here.')]));
    document.getElementById('new-app').disabled = App.busy || !state.ready;
    const setup = document.getElementById('open-setup');
    setup.disabled = App.busy;
    setup.setAttribute('aria-current', String(open === null));
    setup.replaceChildren('Setup', ...(state.ready ? [] : [h('span', { class: 'dot', title: 'Setup is not finished' })]));
  },

  async refresh() {
    const state = await ask('getState');
    if (state) App.setState(state);
    return App.state;
  },

  async openApp(id) {
    if (Form.app) await Form.save();
    const state = await App.refresh();
    if (!state.ready) {
      toast('Finish Setup first.');
      App.openSetup();
      return;
    }
    const app = state.apps.find((a) => a.id === id);
    if (app) Form.open(app, state);
    App.renderRail();
  },

  async newApp() {
    const app = await ask('createApp');
    if (app) await App.openApp(app.id);
  },

  async openSetup() {
    if (Form.app) await Form.save();
    Form.app = null;
    const state = await App.refresh();
    Setup.open(state);
    App.renderRail();
  },

  /** The newest app if there is one, otherwise a new one or Setup. */
  home() {
    const { state } = App;
    if (!state.ready) App.openSetup();
    else if (state.apps.length) App.openApp(state.apps[0].id);
    else App.newApp();
  },
};

window.appMaker.onBuild((event) => App.buildListener?.(event));
document.getElementById('new-app').addEventListener('click', App.newApp);
document.getElementById('open-setup').addEventListener('click', App.openSetup);
// A file dropped outside a picker must not replace the page.
for (const type of ['dragover', 'drop']) window.addEventListener(type, (e) => e.preventDefault());
App.refresh().then((state) => { if (state) App.home(); });
