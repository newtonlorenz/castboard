import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn, execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));

const options = {skip: process.env.CASTBOARD_BROWSER_TESTS !== '1', timeout: 30000};

async function gallery(t, example = 'room-temperature') {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'castboard-maker-ui-'));
  const file = path.join(dir,'source.json');
  const args = ['scripts/maker.mjs', 'demo'];
  if (example) {
    const folder = path.join(root, 'examples/connectors', example);
    await fs.copyFile(path.join(folder, 'fixture.json'), file);
    args.push(folder, file);
  }
  const child = spawn(process.execPath, args, {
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
  page.setDefaultTimeout(5000);
  return {page, context, origin, link, file};
}

test('maker gallery keeps the working display and editable draft after rejecting a bad recipe', options, async t => {
  const {page, context, origin, link} = await gallery(t);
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

test('build a mapping in the gallery without sending or storing the sample', options, async t => {
  const {page, context, link, file} = await gallery(t);
  await page.goto(link('Edit readings in'));
  const box = page.locator('.recipe-preview');
  const sample = box.getByLabel('Sample JSON', {exact:true});
  const button = name => box.getByRole('button', {name, exact:true});
  const status = box.getByRole('status');
  await box.locator('summary').click();
  const requests = [];
  page.on('request', request => requests.push(request));
  await button('Use example').click();
  assert.equal(await page.locator('#save-plugin').isDisabled(), true);
  assert.match(await status.textContent(), /One reading matched/);
  await sample.fill('{"private-marker"');
  await button('Preview sample').click();
  assert.match(await status.textContent(), /valid JSON/);
  assert.doesNotMatch(await status.textContent(), /private-marker/);
  await sample.fill('x'.repeat(65537));
  await button('Preview sample').click();
  assert.match(await status.textContent(), /64 KiB/);
  await sample.fill(JSON.stringify({payload:'private-marker', room:{temperature:'0'}}));
  await button('Preview sample').click();
  assert.match(await status.textContent(), /field 1.*number or null/);
  await sample.fill(JSON.stringify({payload:'private-marker', 'bad.key':123, bench:{humidity:0, cells:[null]}}));
  await button('Preview sample').click();
  assert.match(await status.textContent(), /field 1.*missing/);
  await button('Remove room.temperature').click();
  assert.equal(await page.locator('#setting-recipe').inputValue(), '');
  assert.equal(await button('Add bad.key').count(), 0);
  await button('Add bench.humidity').click();
  await box.getByLabel('Label for bench.humidity').fill('Humidity');
  await box.getByLabel('Unit for bench.humidity').fill('%');
  await button('Add bench.cells.0').click();
  assert.deepEqual(await box.locator('.sample-readings strong').allTextContents(), ['0','Unknown']);
  const recipe = JSON.parse(await page.locator('#setting-recipe').inputValue());
  assert.deepEqual(recipe.fields[0], {path:'bench.humidity', label:'Humidity', unit:'%'});
  assert.equal(recipe.fields[1].path, 'bench.cells.0');
  for (const width of [320,390,1440]) {
    await page.setViewportSize({width,height:840});
    assert.ok(await box.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth));
  }
  const downloaded = page.waitForEvent('download');
  await button('Download recipe.json').click();
  const artifact = await downloaded;
  assert.equal(artifact.suggestedFilename(), 'recipe.json');
  assert.deepEqual(JSON.parse(await fs.readFile(await artifact.path())), recipe);
  assert.equal(requests.length, 0);
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify([sessionStorage, localStorage])), /private-marker/);
  await button('Clear sample').click();
  assert.equal(await sample.inputValue(), '');
  assert.equal(await box.locator('.sample-readings li').count(), 0);
  assert.equal(JSON.parse(await page.locator('#setting-recipe').inputValue()).fields.length, 2);

  // The actual source differs from the disposable sample.
  await fs.writeFile(file, JSON.stringify({bench:{humidity:41, cells:[null]}}));
  await page.locator('#save-plugin').click();
  await page.locator('#plugin-save-state').filter({hasText:'All changes saved'}).waitFor();
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].postDataJSON().settings.recipe, recipe);
  assert.doesNotMatch(requests[0].postData(), /private-marker/);
  const screen = await context.newPage();
  await screen.goto(link('office'));
  await screen.locator('.metric-value').filter({hasText:'41 %'}).waitFor();
  assert.match(await screen.locator('.metric-reading').first().innerText(), /Humidity/);
  await fs.writeFile(file, '{}');
  await screen.reload();
  await screen.getByText('Source unavailable', {exact:true}).waitFor();
  await page.goto(link('Diagnostics'));
  await page.getByText(/field 1.*missing/).first().waitFor();
  await page.getByRole('link', {name:'Configure readings'}).first().click();
  assert.deepEqual(JSON.parse(await page.locator('#setting-recipe').inputValue()), recipe);
});

test('wide and paper previews fit two printer readings and Small keeps working controls', options, async t => {
  const {page, link} = await gallery(t, 'printer-job');
  for (const [name, width, height] of [['office',1920,1080], ['kitchen',1024,600], ['paper',400,300]]) {
    await page.setViewportSize({width, height});
    await page.goto(link(name));
    await page.locator('.metric-value').filter({hasText:'0 %'}).waitFor();
    await page.locator('.metric-reading').filter({hasText:'Unknown'}).waitFor();
    assert.deepEqual(await page.locator('.metric-value').allTextContents(), ['0 %', 'Unknown']);
    assert.equal(await page.locator('.display-pages').count(), 0);
    if (name !== 'paper') await page.locator('.clock-time').waitFor();
    assert.ok(await page.locator('.record-content').evaluate(async el => {
      await document.fonts.ready;
      return el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth;
    }), name);
  }
  await page.setViewportSize({width:320, height:240});
  await page.goto(link('small'));
  await page.getByRole('button', {name:'Next', exact:true}).click();
  await page.locator('.metric-reading').filter({hasText:'Unknown'}).waitFor();
  assert.ok(await page.locator('.record-content').evaluate(el =>
    el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth));
});

test('maker simulator produces the gallery sizes, native readings and a matching one-bit paper frame', {
  skip: process.env.CASTBOARD_BROWSER_TESTS !== '1', timeout: 60000
}, async t => {
  const {default:sharp} = await import('sharp');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'castboard-maker-renders-'));
  t.after(() => fs.rm(dir, {recursive:true, force:true}));
  const {stdout} = await promisify(execFile)(process.execPath, ['scripts/maker.mjs', 'simulate', 'examples/connectors/printer-job'], {
    cwd:root, env:{...process.env, TMPDIR:dir, TMP:dir, TEMP:dir}, timeout:45000
  });
  const folder = stdout.match(/^Simulator output (.+)$/m)?.[1];
  assert.ok(folder, 'Expected the simulator output folder');
  const file = name => path.join(folder, name);
  for (const [name, width, height] of [
    ['office',1920,1080], ['kitchen',1024,600], ['small',320,240], ['native',320,240], ['paper',400,300], ['tiny',200,200]
  ]) {
    const png = await sharp(file(name + '.png')).metadata();
    assert.deepEqual([png.width, png.height], [width, height], name);
  }
  const scene = JSON.parse(await fs.readFile(file('scene.json')));
  assert.equal(scene.panels[0].state, 'live');
  const lines = scene.panels[0].lines;
  assert.match(lines[0].text, /Progress: 0\.0 %/);
  assert.equal(lines[1].text, 'Time left: Unknown');
  await checkMonochrome(sharp, file, 'paper', 400, 300);
  await checkMonochrome(sharp, file, 'tiny', 200, 200);
});

async function checkMonochrome(sharp, file, name, width, height) {
  const bytes = await fs.readFile(file(name + '.mono1'));
  assert.equal(bytes.length, width * height / 8);
  assert.ok(bytes.some(byte => byte !== 255) && bytes.some(byte => byte !== 0));
  const decoded = await sharp(file(name + '-preview.png')).greyscale().raw().toBuffer();
  assert.equal(decoded.length, width * height);
  const packed = Buffer.alloc(bytes.length);
  for (let i = 0; i < decoded.length; i++) {
    assert.ok(decoded[i] === 0 || decoded[i] === 255);
    if (decoded[i]) packed[Math.floor(i / 8)] |= 128 >> (i % 8);
  }
  assert.deepEqual(packed, bytes);
}

test('Start here sends one room reading to three real presets and recovers from missing and null', options, async t => {
  const {page, link} = await gallery(t, null);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(link('Start here'));
  const check = async (value, freshness, caption = value) => {
    for (const [name, width, height] of [['Desktop',1920,1080], ['Kitchen',1024,600], ['Tiny e-ink',200,200]]) {
      const card = page.locator('article').filter({has:page.getByRole('link', {name})});
      await card.locator('p').filter({hasText:caption}).waitFor();
      const frame = page.frameLocator('iframe[title="' + name + '"]');
      const panel = frame.locator('.record-display[data-freshness="' + freshness + '"]');
      await panel.getByText(value, {exact:true}).waitFor();
      assert.equal(await panel.locator('.metric-value').count(), freshness === 'unavailable' ? 0 : 1);
      const measured = await panel.evaluate(async el => {
        await document.fonts.ready;
        const fits = node => node.scrollHeight <= node.clientHeight && node.scrollWidth <= node.clientWidth;
        return [innerWidth, innerHeight, fits(el), fits(el.querySelector('.record-content')),
          el.classList.contains('widget-stale'), getComputedStyle(el, '::after').content];
      });
      assert.deepEqual(measured,[width,height,true,true,freshness === 'stale','none'],name);
      if (freshness === 'stale') assert.equal(await panel.locator('small').filter({hasText:'Stale · 2h ago'}).count(),1);
      else assert.doesNotMatch(await panel.innerText(), /Stale/);
    }
  };
  await check('21.5 °C','live');
  const input = page.getByLabel('Room temperature (°C)', {exact:true});
  const press = name => page.getByRole('button',{name, exact:true}).click();
  await input.fill('0');
  await press('Send reading');
  await check('0 °C','live');
  await press('Make stale');
  await check('0 °C','stale','0 °C · Stale · 2h ago');
  await page.locator('summary').click();
  for (const width of [320,390,768,1440]) {
    await page.setViewportSize({width,height:840});
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'width ' + width);
  }
  await press('Remove field');
  await check('No reading','unavailable','Retries every 15s');
  await press('Send null');
  await check('Unknown','live');
  await input.fill('-7.4');
  await input.press('Enter');
  await check('-7.4 °C','live');
  await page.route('**/api/admin/maker',route => route.fulfill({status:503, body:'{}'}));
  await press('Remove field');
  await page.getByRole('status').filter({hasText:'Could not load or save'}).waitFor();
  await check('-7.4 °C','live');
  assert.deepEqual(errors,[]);
});

test('a running screen clears its stale badge and recovers on the next poll without navigation', options, async t => {
  const {page, link, origin} = await gallery(t, null);
  const update = async state => {
    const response = await page.request.post(origin + '/api/admin/maker', {
      headers:{Origin:origin}, data:{state,temperature:0}
    });
    assert.equal(response.status(),200);
  };
  await update('stale');
  await page.clock.install();
  await page.setViewportSize({width:200,height:200});
  await page.goto(link('tiny'));
  const panel = page.locator('.record-display');
  await panel.getByText('Stale · 2h ago').waitFor();
  await update('missing');
  await page.clock.fastForward(16000);
  await panel.getByText('No reading').waitFor();
  assert.equal(await panel.getAttribute('data-freshness'),'unavailable');
  assert.doesNotMatch(await panel.getAttribute('class'), /widget-stale/);
  assert.doesNotMatch(await panel.innerText(), /Stale|0 °C/);
  await update('fresh');
  await page.clock.fastForward(16000);
  await panel.getByText('0 °C').waitFor();
  assert.equal(await panel.getAttribute('data-freshness'),'live');
  assert.doesNotMatch(await panel.innerText(), /No reading|Stale/);
});

test('tiny monochrome captures retain the status and the reading for stale and missing samples', {
  skip: process.env.CASTBOARD_BROWSER_TESTS !== '1', timeout: 90000
}, async t => {
  const {default:sharp} = await import('sharp');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'castboard-room-renders-'));
  t.after(() => fs.rm(dir, {recursive:true, force:true}));
  for (const state of ['stale','missing']) {
    const {stdout} = await promisify(execFile)(process.execPath, ['scripts/maker.mjs', 'simulate', '--state', state], {
      cwd:root, env:{...process.env, TMPDIR:dir, TMP:dir, TEMP:dir}, timeout:42000
    });
    const folder = stdout.match(/^Simulator output (.+)$/m)?.[1];
    const file = name => path.join(folder, name);
    await checkMonochrome(sharp,file,'tiny',200,200);
    const pixels = await sharp(file('tiny-preview.png')).greyscale().raw().toBuffer();
    assert.ok(pixels.subarray(0,200 * 45).includes(0),'header should have ink');
    assert.ok(pixels.subarray(200 * 60,200 * 160).includes(0),'reading should have ink');
    const scene = JSON.parse(await fs.readFile(file('scene.json')));
    assert.equal(scene.panels[0].state,state === 'stale' ? 'stale' : 'unavailable');
    if (state === 'stale') assert.equal(scene.panels[0].lines[0].text,'Stale · 2h ago');
    else assert.deepEqual(scene.panels[0].lines,[{text:'No reading',kind:'muted'}]);
  }
});

test('file demo explains missing and malformed input in place, then clears the hint on recovery', options, async t => {
  const {context, page, file, link} = await gallery(t);
  await fs.unlink(file);
  await page.clock.install();
  const presets = [['office',1920,1080], ['kitchen',1024,600], ['tiny',200,200]];
  const screens = await Promise.all(presets.map(async ([name,width,height],index) => {
    const screen = index ? await context.newPage() : page;
    screen.setDefaultTimeout(5000);
    await screen.setViewportSize({width,height});
    await screen.goto(link(name));
    return screen.locator('.record-display');
  }));
  async function checkHint(title, advice) {
    for (const panel of screens) {
      const hint = panel.locator('.metric-unavailable');
      await hint.getByText(title,{exact:true}).waitFor();
      assert.deepEqual(await hint.locator('span').allTextContents(),[advice,'Retries every 15s']);
      assert.doesNotMatch(await panel.innerText(),/private-marker|source\.json|°C/);
      assert.equal(await panel.getAttribute('data-freshness'),'unavailable');
      assert.ok(await panel.locator('.record-content').evaluate(el =>
        el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight));
    }
  }
  await checkHint('Can’t read file','Check the file path and read permissions.');
  await fs.writeFile(file,'{"private-marker":');
  await page.clock.fastForward(16000);
  await checkHint('Invalid JSON','Check commas, quotes and brackets.');
  await fs.writeFile(file,'{"room":{"temperature":0}}');
  await page.clock.fastForward(16000);
  for (const panel of screens) {
    await panel.getByText('0 °C',{exact:true}).waitFor();
    assert.equal(await panel.getAttribute('data-freshness'),'live');
    assert.equal(await panel.locator('.metric-unavailable').count(),0);
    assert.doesNotMatch(await panel.innerText(),/Source unavailable|Invalid JSON|Can’t read file/);
  }
});
