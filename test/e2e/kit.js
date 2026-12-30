'use strict';
// Adds the switchable screen to a copy of the classic project through Setup. Usage: node test/e2e/kit.js <work folder>
const { _electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const work = path.resolve(process.argv[2]);
const root = path.join(__dirname, '..', '..');
const project = path.join(work, 'kit-project');
const data = path.join(work, 'data-kit');
const activity = path.join(project, 'viewer/src/main/java/com/oldbrand/viewer/MainActivity.kt');

(async () => {
  for (const dir of [project, data]) fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(path.join(root, 'test/fixtures/classic'), project, { recursive: true });
  const app = await _electron.launch({ args: [root], env: { ...process.env, APP_MAKER_DATA: data } });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  const button = (name) => page.getByRole('button', { name, exact: true });
  try {
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    }, project);
    await button('Choose project folder').click();
    await button('Add switchable screen to my project').click();
    await page.getByText('The file AppMakerScreen.kt is in your project.').waitFor();
    assert.ok(fs.existsSync(path.join(project, 'viewer/src/main/java/com/appmaker/screen/AppMakerScreen.kt')));
    assert.ok(fs.existsSync(path.join(project, 'viewer/src/main/assets/app_maker/content.json')));
    await page.screenshot({ path: path.join(work, 'kit-added.png') });

    const line = await page.locator('.code').first().textContent();
    fs.writeFileSync(activity, fs.readFileSync(activity, 'utf8').replace(/setContentView\([\s\S]*?joinToString\(\)/, line));
    await button('Check again').click();
    await page.getByText('Your project has the switchable screen.').waitFor();
    console.log('switchable screen: ok');
  } catch (error) {
    await page.screenshot({ path: path.join(work, 'kit-error.png') }).catch(() => {});
    console.error(error);
    process.exitCode = 1;
  }
  await app.close();
})();
