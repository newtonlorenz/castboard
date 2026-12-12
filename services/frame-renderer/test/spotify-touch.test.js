import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createConnect} from '../../../plugins/spotify/connect.js';
import {normalizeSpotifyPlayback} from '../../../plugins/spotify/plugin.js';
import {createApp} from '../../../src/server.js';
import {deviceTokenHash} from '../../../src/core/devices.js';

const options = {skip:process.env.CASTBOARD_BROWSER_TESTS !== '1', timeout:45000};
const token = 'fixture-spotify-touch-controller-320';
async function setup(t,connect=false) {
  const {chromium} = await import('playwright');
  const browser = await chromium.launch({executablePath:process.env.CASTBOARD_CHROMIUM_PATH || undefined});
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'castboard-remote-'));
  const configPath = path.join(dir,'config.json');
  const config = JSON.parse(await fs.readFile(new URL('../../../examples/embedded/spotify.config.json',import.meta.url)));
  const device = {name:'Test',screenId:'home',mode:'frame',width:320,height:240,refreshMs:5000,format:'rgb565',
    enabled:true,touch:true,allowActions:true,tokenHash:deviceTokenHash(token)};
  if (connect) config.plugins.spotify.provider = 'spotify-connect';
  config.devices = {touch:device, locked:{...device,allowActions:false}};
  await fs.writeFile(configPath,JSON.stringify(config));
  const app = await createApp({configPath,env:{}});
  app.server.listen(0,'127.0.0.1');
  await once(app.server,'listening');
  t.after(async () => {
    await browser.close();
    app.server.close(); app.server.closeAllConnections();
    await app.dispose();
    await fs.rm(dir,{recursive:true,force:true});
  });
  const origin = 'http://127.0.0.1:' + app.server.address().port;
  return {app,browser,origin,player:app.plugins.find(p => p.id === 'spotify')};
}

async function checkFit(page) {
  const problems = await page.locator('dialog.sp-remote[open]').evaluate(dialog => {
    const issues = [];
    if (dialog.scrollHeight > dialog.clientHeight || dialog.scrollWidth > dialog.clientWidth) issues.push('scroll');
    for (const button of dialog.querySelectorAll('button')) {
      const {x,y,width,height} = button.getBoundingClientRect();
      if (width < 44 || height < 44 || x < 0 || y < 0 || x+width > innerWidth || y+height > innerHeight ||
          !button.contains(document.elementFromPoint(x+width/2,y+height/2))) issues.push(button.dataset.key);
    }
    return issues;
  });
  assert.deepEqual(problems,[]);
}

test('Spotify RGB565 touch frames support playback, confirmation, duplicate taps and a read-only display',options,async t => {
  const {createFrameRenderer} = await import('../renderer.js');
  const {app,browser,origin,player} = await setup(t);
  const requests = [];
  app.server.prependListener('request',req => requests.push(req.url));
  const renderer = createFrameRenderer({browser,appOrigin:origin});
  t.after(() => renderer.dispose());
  const input = {id:'touch',token,width:320,height:240,format:'rgb565',revision:'fixture'};
  const open = async id => {
    const first = await renderer.render({...input,id});
    assert.equal(first.buffer.length,153600);
    const page = browser.contexts().flatMap(c => c.pages()).find(p => p.url() === origin + '/device-view/' + id);
    page.setDefaultTimeout(5000);
    await page.locator('.sp-tile').filter({hasText:'Living Room'}).waitFor();
    return page;
  };
  let page = await open(input.id), index = 0;
  let frame = await renderer.render(input);
  const control = key => page.locator('[data-key="' + key + '"]');
  async function tap(key) {
    const button = key === 'tile' ? page.locator('.sp-tile') : control(key);
    await button.waitFor();
    assert.ok(await button.isEnabled(),key);
    const {x,y,width,height} = await button.boundingBox();
    const event = {frameId:frame.frameId,eventId:'music-tap-' + ++index,x:Math.floor(x+width/2),y:Math.floor(y+height/2)};
    frame = await renderer.render({...input,event});
    assert.equal(frame.buffer.length,153600);
    return event;
  }
  await tap('tile');
  await checkFit(page);
  await tap('pause');
  await control('play').waitFor();
  assert.equal((await player.getData()).playing,false);
  await tap('play');
  await tap('next');
  assert.equal((await player.getData()).title,'After the Rain');
  await tap('previous');
  await tap('shuffle');
  await tap('repeat');
  const up = await tap('volume-up');
  frame = await renderer.render({...input,event:up});
  const status = await player.getData();
  assert.equal(status.volume,39);
  assert.equal(status.shuffle,true);
  assert.equal(status.repeat,'context');
  assert.equal(status.title,'A New Morning');
  assert.equal(requests.filter(path => path.includes('playlists=1')).length,0);
  await tap('list');
  await control('choose-0').waitFor();
  await checkFit(page);
  await tap('later');
  await tap('choose-0');
  await checkFit(page);
  const confirmation = await page.locator('.sp-confirm').innerText();
  assert.match(confirmation,/Living Room/);
  assert.match(confirmation,/Dinner with Friends/);
  await tap('cancel');
  assert.equal((await player.getData()).title,'A New Morning');
  await tap('choose-0');
  const play = await tap('playlist');
  frame = await renderer.render({...input,event:play});
  assert.equal((await player.getData()).title,'A Place at the Table');
  assert.equal(requests.filter(path => path.includes('playlists=1')).length,1);
  assert.equal(requests.filter(path => path.endsWith('/action')).length,8);
  await tap('close');
  assert.equal(await page.locator('dialog[open]').count(),0);
  assert.match(await page.locator('.sp-tile').textContent(),/A Place at the Table/);
  input.id = 'locked';
  page = await open(input.id);
  frame = await renderer.render(input);
  await tap('tile');
  assert.match(await page.locator('.sp-message').innerText(),/View only/);
  assert.equal(await control('play').count() + await control('list').count(),0);
  assert.equal(requests.some(url => url.includes('/locked/') && url.endsWith('/action')),false);
});

test('Spotify remote handles missing, stale and restricted data and recovers without an automatic command', options, async t => {
  const {browser,origin,player} = await setup(t);
  const page = await browser.newPage({viewport:{width:320,height:240},serviceWorkers:'block'});
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror',error => errors.push(error.message));
  const data = await player.getData();
  let state = {...data,status:'inactive'}, actions = 0;
  await page.route('**/*',route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/api/plugins/spotify/data') return route.fulfill({json:{ok:true,data:state}});
    if (url.pathname === '/api/plugins/spotify/action') {
      actions++;
      return route.fulfill({status:409,json:{error:{message:'unconfirmed'}}});
    }
    return route.continue();
  });
  await page.goto(origin);
  await page.locator('.sp-tile').filter({hasText:'Select speaker'}).click();
  await checkFit(page);
  const retry = page.getByRole('button',{name:'Check again'});
  state = {...data,stale:true};
  await retry.click();
  await page.getByText('No connection',{exact:true}).filter({visible:true}).last().waitFor();
  assert.equal(await page.locator('.sp-transport').count(),0);
  state = {...data,canVolume:false,title:'<i>Friendly</i> ' + 'song '.repeat(30)};
  await retry.click();
  await page.getByText('Use speaker volume').waitFor();
  await checkFit(page);
  assert.equal(await page.locator('.sp-track i').count(),0);
  assert.equal(actions,0);
  await page.getByRole('button',{name:'Pause'}).click();
  await page.getByText('Check Spotify before retrying').waitFor();
  assert.equal(actions,1);
  await page.keyboard.press('Escape');
  await page.locator('dialog[open]').waitFor({state:'hidden'});
  assert.deepEqual(errors,[]);
});

test('a change of room during playlist confirmation stops the command and lets the user reconnect',options,async t => {
  const {createFrameRenderer} = await import('../renderer.js');
  const {browser,origin,player} = await setup(t,true);
  const speaker = {name:'Living Room',id:'speaker-1',is_active:true,is_restricted:false,supports_volume:false};
  const id = 'a'.repeat(22), writes = [];
  let active = true;
  t.mock.method(globalThis,'fetch',async (url,options) => {
    const target = new URL(url);
    assert.equal(target.origin,'https://api.spotify.com');
    if (options.method !== 'GET') {
      writes.push([target.pathname,target.searchParams.get('device_id'),JSON.parse(options.body)]);
      return new Response(null,{status:204});
    }
    if (target.pathname === '/v1/me/player/devices') return Response.json({devices:[{...speaker,is_active:active}]});
    if (target.pathname === '/v1/me/player') return Response.json({device:speaker,is_playing:true,
      actions:{disallows:{skipping_next:true}},item:{name:writes.length ? 'After the Rain' : 'Morning song'}});
    if (target.pathname === '/v1/me/playlists') return Response.json({items:[{name:'Sunday Jazz',id}]});
    throw new Error('Unexpected request');
  });
  // Supply an in-memory grant before constructing a frame. Only the Web API is simulated.
  Object.assign(player,createConnect({config:{deviceName:speaker.name},normalize:normalizeSpotifyPlayback,
    getAccount:() => ({access:async () => 'synthetic'})}));
  const renderer = createFrameRenderer({browser,appOrigin:origin});
  t.after(() => renderer.dispose());
  await renderer.render({id:'touch',token,width:320,height:240,format:'rgb565',revision:'connect'});
  const page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(5000);
  const press = name => page.getByRole('button',{name,exact:true}).click();
  await page.locator('.sp-tile').filter({hasText:'Morning song'}).click();
  assert.ok(await page.getByRole('button',{name:'Next track'}).isDisabled());
  assert.equal(await page.locator('.sp-volume').count(),0);
  await press('Playlists');
  await press('Sunday Jazz');
  active = false;
  await press('Play playlist');
  await page.locator('.sp-message').filter({hasText:'Select this speaker'}).waitFor();
  assert.deepEqual(writes,[]);
  active = true;
  await press('Check again');
  await press('Playlists');
  await press('Sunday Jazz');
  await press('Play playlist');
  await page.locator('.sp-track').filter({hasText:'After the Rain'}).waitFor();
  assert.deepEqual(writes,[['/v1/me/player/play','speaker-1',{context_uri:'spotify:playlist:' + id}]]);
});

test('Spotify RGB565 Check again recovers a missing account and speaker without starting playback',options,async t => {
  const {createFrameRenderer} = await import('../renderer.js');
  const {app,browser,origin,player} = await setup(t,true);
  app.config.plugins.spotify.cacheMs = 60000;
  const speaker = {name:'Living Room',id:'room',is_active:true,is_restricted:false,supports_volume:false};
  const calls = [], requests = [];
  let connected = false, found = false;
  app.server.prependListener('request',req => {
    if (req.url.startsWith('/api/') && req.url.includes('/plugins/spotify/')) requests.push(req.method + ' ' + req.url);
  });
  t.mock.method(globalThis,'fetch',async (url,{method}) => {
    calls.push(method + ' ' + url);
    if (method === 'GET' && url === 'https://api.spotify.com/v1/me/player/devices') {
      return Response.json({devices:[found ? speaker : {...speaker,id:'other',name:'Office'}]});
    }
    if (method === 'GET' && url === 'https://api.spotify.com/v1/me/player' && found) {
      return Response.json({device:speaker,is_playing:false,item:{name:'Quiet track'}});
    }
    throw new Error('Unexpected Spotify request');
  });
  Object.assign(player,createConnect({config:{deviceName:speaker.name},normalize:normalizeSpotifyPlayback,
    getAccount() {
      if (!connected) throw new Error('No account configured');
      return {access:async () => 'synthetic'};
    }
  }));
  const renderer = createFrameRenderer({browser,appOrigin:origin});
  t.after(() => renderer.dispose());
  const input = {id:'touch',token,width:320,height:240,format:'rgb565',revision:'connect-recovery'};
  let frame = await renderer.render(input), index = 0;
  const page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(5000);
  const tile = page.locator('.sp-tile');
  const retry = page.locator('[data-key="retry"]');
  async function tap(button) {
    await button.waitFor();
    assert.ok(await button.isEnabled());
    const {x,y,width,height} = await button.boundingBox();
    const event = {frameId:frame.frameId,eventId:'retry-touch-' + ++index,x:Math.floor(x+width/2),y:Math.floor(y+height/2)};
    frame = await renderer.render({...input,event});
    assert.equal(frame.buffer.length,320*240*2);
  }
  const geometry = () => page.locator('#dashboard [data-panel]').evaluateAll(nodes => nodes.map(node => {
    const {x,y,width,height} = node.getBoundingClientRect();
    return [node.dataset.panel,x,y,width,height];
  }));
  async function checkLabel(text) {
    const label = tile.locator('strong');
    await label.filter({hasText:text}).waitFor();
    assert.equal(await label.innerText(),text);
    // textContent alone still passes when ellipsis hides the last word.
    assert.ok(await label.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight),text);
  }
  await checkLabel('Link account');
  const home = await geometry();
  await tap(tile);
  const message = page.locator('.sp-message strong');
  await message.filter({hasText:'Connect Spotify'}).waitFor();
  const command = page.locator('.sp-message code');
  assert.equal(await command.innerText(),'npm run account -- spotify-control');
  assert.ok(await command.evaluate(el => el.scrollWidth <= el.clientWidth &&
    el.getBoundingClientRect().height <= parseFloat(getComputedStyle(el).lineHeight) + 1));
  await checkFit(page);
  assert.deepEqual(calls,[]);
  assert.equal(await retry.innerText(),'Check again');
  connected = true;
  await tap(retry);
  await message.filter({hasText:'Speaker not found'}).waitFor();
  await checkLabel('Room not found');
  assert.deepEqual(await geometry(),home);
  await checkFit(page);
  assert.deepEqual(calls,['GET https://api.spotify.com/v1/me/player/devices']);
  found = true;
  await tap(retry);
  await page.locator('.sp-track').filter({hasText:'Quiet track'}).waitFor();
  assert.ok(await page.locator('[data-key="play"]').isEnabled());
  await checkFit(page);
  await tap(page.locator('[data-key="close"]'));
  assert.equal(await page.locator('dialog[open]').count(),0);
  await checkLabel('Quiet track');
  assert.deepEqual(await geometry(),home);
  const panels = page.locator('#dashboard [data-panel][data-mounted="true"]:visible');
  assert.deepEqual(await panels.evaluateAll(nodes => nodes.map(node => node.dataset.panel).sort()),['clock','music','solar','weather']);
  assert.deepEqual(requests,Array(3).fill('GET /api/devices/touch/plugins/spotify/data'));
  assert.deepEqual(calls,[
    'GET https://api.spotify.com/v1/me/player/devices',
    'GET https://api.spotify.com/v1/me/player/devices',
    'GET https://api.spotify.com/v1/me/player'
  ]);
});
