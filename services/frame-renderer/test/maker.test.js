import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));

test('maker gallery keeps the working display and editable draft after rejecting a bad recipe', {
  skip: process.env.CASTBOARD_BROWSER_TESTS !== '1', timeout: 30000
}, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'castboard-maker-ui-'));
  const folder = path.join(root, 'examples/connectors/room-temperature');
  const child = spawn(process.execPath, ['scripts/maker.mjs', 'demo', folder, path.join(folder, 'fixture.json')], {
    cwd: root, env: {...process.env, TMPDIR: dir, TMP: dir, TEMP: dir}, stdio: ['ignore', 'pipe', 'inherit']
  });
  const exited = once(child, 'close');
  t.after(async () => {
    child.kill();
    await exited;
    await fs.rm(dir, {recursive: true, force: true});
  });
  let log = '';
  for await (const chunk of child.stdout) {
    log += chunk;
    if (log.includes('Save a copy')) break;
  }
  const link = name => {
    const match = log.split('\n').find(line => line.startsWith(name + ' http://127.0.0.1:'));
    assert.ok(match, 'Expected maker link for ' + name);
    return match.slice(name.length + 1).trim();
  };
  const {chromium} = await import('playwright');
  const browser = await chromium.launch({executablePath: process.env.CASTBOARD_CHROMIUM_PATH || undefined});
  t.after(() => browser.close());
  const context = await browser.newContext({serviceWorkers:'block'});
  const origin = new URL(link('small')).origin;
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await context.newPage();
  const screen = await context.newPage();
  await screen.setViewportSize({width:320, height:240});
  await screen.goto(link('small'));
  await screen.locator('.metric-value').filter({hasText:'21.5'}).waitFor();
  await page.goto(link('Edit readings in'));
  const input = page.locator('#setting-recipe');
  const recipe = JSON.parse(await input.inputValue());
  const save = async version => {
    await input.fill(JSON.stringify({...recipe, version}));
    const response = page.waitForResponse(r => r.url() === origin + '/api/admin/plugins' && r.request().method() === 'POST');
    await page.locator('#save-plugin').click();
    return (await response).status();
  };
  assert.equal(await save('2.0.0'), 422);
  await page.locator('#save-error').filter({hasText:'1.x.x'}).waitFor();
  assert.equal(JSON.parse(await input.inputValue()).version, '2.0.0');
  await screen.reload();
  await screen.locator('.metric-value').filter({hasText:'21.5'}).waitFor();
  assert.equal(await save('1.1.0'), 200);
  await page.locator('#plugin-save-state').filter({hasText:'All changes saved'}).waitFor();
  assert.equal(JSON.parse(await input.inputValue()).version, '1.1.0');
});
