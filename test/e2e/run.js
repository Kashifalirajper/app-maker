'use strict';
// Clicks through the real app. Usage: node test/e2e/run.js <sample|classic> <work folder> <art folder> [path to App Maker.exe]
const { _electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const [scenario, work, art, exe] = process.argv.slice(2);
const root = path.join(__dirname, '..', '..');
const data = path.join(work, `data-${scenario}`);
const out = path.join(work, `out-${scenario}`);
const shots = path.join(work, 'shots');
const picture = (name) => path.join(art, name);

(async () => {
  for (const dir of [data, out, shots]) fs.mkdirSync(dir, { recursive: true });
  const app = await _electron.launch({
    ...(exe ? { executablePath: exe, args: [] } : { args: [root] }), env: { ...process.env, APP_MAKER_DATA: data },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  const problems = [];
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(e.stack));
  const shot = (name) => page.screenshot({ path: path.join(shots, `${scenario}-${name}.png`) });
  const answer = (...files) => app.evaluate(({ dialog }, list) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [list.shift()] });
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: list.shift() });
  }, files);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const pick = async (field, file) => {
    await answer(file);
    await page.locator(`[data-field="${field}"] button.plain`).click();
    await page.locator(`[data-field="${field}"].filled`).waitFor();
  };

  try {
    await page.getByRole('heading', { name: 'Setup' }).waitFor();
    await shot('1-first-run');
    if (scenario === 'sample') await button('Try it with a sample app').click();
    else {
      await answer(path.join(root, 'test', 'fixtures', 'classic'));
      await button('Choose project folder').click();
    }
    await page.getByText('App ID com.').first().waitFor();

    await button('Create a new key').click();
    await page.fill('#key-owner', 'Test, Company');
    await page.fill('#new-password', 'only-for-tests');
    await page.fill('#new-password-again', 'only-for-tests');
    await answer(path.join(data, 'key.p12'));
    await button('Save the key').click();
    await page.getByText('Key "release" in').waitFor({ timeout: 60000 });

    await answer(out);
    await button('Change folder').click();
    await page.getByText(out).waitFor();
    if (scenario === 'classic') {
      const add = page.getByLabel('Add something that can change');
      const wanted = ['main_image', 'document.pdf', 'WEB_URL', 'GREETING', 'help_url', 'splash_bg'];
      for (const [index, label] of wanted.entries()) {
        const value = await add.locator('option', { hasText: label }).first().getAttribute('value');
        await add.selectOption(value);
        await page.locator('.slots li').nth(index).waitFor();
      }
      await page.locator('.slots input').first().fill('Main picture');
      await page.locator('.slots input').first().blur();
    }
    await shot('2-setup-done');

    await button('Create an app').click();
    await page.locator('.name-field').waitFor();
    await shot('3-empty-form');
    assert.equal(await page.locator('#create').isDisabled(), true);
    const name = scenario === 'sample' ? "Blue Bay & Co's Café" : 'Naya Dukaan نیا';
    await page.fill('.name-field', name);
    await pick('icon', picture(scenario === 'sample' ? 'icon.png' : 'icon_solid.jpg'));
    await shot('4-icon');
    await pick('splash', picture('splash.png'));
    await shot('5-splash');
    if (scenario === 'sample') {
      const type = (label) => page.locator('.choices label', { hasText: label }).click();
      await type('PDF');
      await pick('screen-pdf', picture('menu.pdf'));
      await shot('6-screen-pdf');
      await type('Text');
      await page.getByLabel('Title').fill('Open every day');
      await shot('6-screen-text');
      await type('Web page');
      await page.fill('#web-address', 'http://example.com');
      await page.getByText('Type a web address that starts with https://').waitFor();
      await type('Image');
      await pick('screen-image', picture('poster.webp'));
      await shot('6-screen-image');
      if (process.env.SCREEN && process.env.SCREEN !== 'image') {
        await type({ pdf: 'PDF', text: 'Text', web: 'Web page', video: 'Video' }[process.env.SCREEN]);
        if (process.env.SCREEN === 'web') await page.fill('#web-address', 'https://example.com');
        if (process.env.SCREEN === 'video') await pick('screen-video', picture('clip.mp4'));
      }
    } else {
      await pick('slot-Main picture', picture('poster.webp'));
      await pick('slot-Document', picture('menu.pdf'));
      await page.getByLabel('Web link').fill('https://new.example.com/shop?a=1&b=2');
      await page.getByLabel('Greeting').fill('Salam! It\'s "new" $5');
      await page.getByLabel('Splash bg').fill('#1d4e89');
      await shot('6-slots');
    }
    await page.getByText('Everything is ready.').waitFor();
    await button('Create APK').click();
    await page.locator('.steps li.now').nth(0).waitFor();
    await page.locator('.steps li').nth(2).and(page.locator('.now')).waitFor({ timeout: 60000 });
    await page.waitForTimeout(1500);
    await shot('7-building');
    await page.waitForFunction(() => /is ready|was not created/.test(document.querySelector('h1').textContent), null, { timeout: 540000 });
    await shot('8-finished');
    console.log(await page.locator('h1').textContent(), '|', await page.locator('h1 + .note').textContent());
    if (await page.locator('.message.bad').count()) {
      console.log(await page.locator('.message.bad').textContent());
      console.log((await page.locator('.log').textContent()).slice(-3000));
      process.exitCode = 1;
    } else {
      console.log(await page.locator('.path').textContent());
      await button('Back to the form').click();
      await button('Create update').waitFor();
      await page.locator('#details summary').click();
      await page.locator('#details').scrollIntoViewIfNeeded();
      await shot('9-update');
      assert.equal(await page.getByLabel('Version number').inputValue(), '2');
      console.log('next version', await page.getByLabel('Version number').inputValue(), 'App ID', await page.locator('#app-id').inputValue());
    }
  } catch (error) {
    await shot('error').catch(() => {});
    console.error(error);
    process.exitCode = 1;
  }
  console.log('console problems:', problems);
  // Gradle's helper keeps running after a build and holds on to the app's output, so do not wait for that to close.
  await Promise.race([app.close(), new Promise((done) => { setTimeout(done, 5000); })]);
  process.exit();
})();
