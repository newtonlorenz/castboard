import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/server.js';
import {deviceTokenHash} from '../src/core/devices.js';
import {createNativeScenes} from '../src/core/native-scene.js';
import {nativeViews} from '../src/core/native-views.js';
import {gridLayout, singleLayout} from '../src/core/native-layout.js';

const key = 'synthetic-spotify-native-display-key';
const device = {name:'Test',screenId:'home',mode:'native',format:'rgb565',width:320,height:240,
  refreshMs:5000,enabled:true,touch:true,allowActions:true,tokenHash:deviceTokenHash(key)};
const screens = {home:{path:'/', type:'single', panels:[{id:'music',plugin:'living',options:{view:'remote'}}]}};
const controls = scene => scene.panels.flatMap(panel => panel.controls || []);
function find(scene,label) {
  const match = controls(scene).find(c => c.label === label);
  assert.ok(match,'Missing native control ' + label + ' in ' + JSON.stringify(controls(scene)));
  return match.event;
}

test('the 320x240 native device protocol opens a private remote and confirms a playlist once',async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'castboard-spotify-native-'));
  t.after(() => fs.rm(dir,{recursive:true,force:true}));
  const configPath = path.join(dir,'config.json');
  await fs.writeFile(configPath, JSON.stringify({
    server:{host:'127.0.0.1',port:8787},branding:{timeZone:'UTC'},
    plugins:{living:{type:'spotify',provider:'demo',deviceName:'Living Room'}}, screens,
    devices:{one:device, two:device, locked:{...device,allowActions:false}, display:{...device,touch:false}}
  }));
  const app = await createApp({configPath,env:{},logger:{error(){}}});
  app.server.listen(0,'127.0.0.1');
  await once(app.server,'listening');
  t.after(async () => {app.server.close();app.server.closeAllConnections();await app.dispose();});
  const base = 'http://127.0.0.1:' + app.server.address().port + '/api/devices/';
  const headers = {Authorization:'Bearer ' + key, 'Content-Type':'application/json'};
  const get = async (id='one') => (await fetch(base + id + '/scene',{headers})).json();
  const post = (body,id='one') => fetch(base + id + '/events',{method:'POST',headers,body:JSON.stringify(body)});
  let scene = await get(), seq = 0;
  async function tap(event) {
    const body = {sceneId:scene.sceneId,event,eventId:'native-tap-' + ++seq};
    const response = await post(body);
    assert.equal(response.status,200);
    scene = await response.json();
    for (const {bounds:b,controls} of scene.panels) {
      assert.ok(b.x >= 0 && b.y >= 0 && b.x+b.width <= 320 && b.y+b.height <= 240);
      if (controls) assert.ok(b.height >= 48 && b.width >= 48 && controls.length === 1);
    }
    return body;
  }
  assert.equal(scene.panels[0].eventTarget,'panel');
  assert.match(JSON.stringify(scene),/A New Morning/);
  const open = await tap('panel:music');
  assert.equal(scene.modal,true);
  assert.equal((await get('two')).modal,false);
  assert.equal((await post({...open,eventId:'old-snapshot'})).status,409);
  for (const id of ['locked','display']) {
    const locked = await get(id);
    assert.equal(locked.panels[0].event,undefined);
    assert.equal((await post({...open,sceneId:locked.sceneId},id)).status,403);
  }
  await tap(find(scene,'Pause'));
  await tap(find(scene,'Play'));
  await tap(find(scene,'Next'));
  assert.match(JSON.stringify(scene),/After the Rain/);
  await tap(find(scene,'Prev'));
  await tap(find(scene,'Sound'));
  const turnUp = await tap(find(scene,'Volume +'));
  assert.match(JSON.stringify(scene),/Volume 39%/);
  assert.deepEqual(await (await post(turnUp)).json(),scene);
  assert.match(JSON.stringify(await get()),/Volume 39%/);
  await tap(find(scene,'Volume -'));
  await tap(find(scene,'Shuffle off'));
  await tap(find(scene,'Repeat off'));
  find(scene,'Repeat all');
  find(scene,'Shuffle on');
  await tap('back');
  await tap(find(scene,'Playlists'));
  assert.doesNotMatch(JSON.stringify(scene),/mix-|playlistId/);
  await tap(find(scene,'Next'));
  await tap(find(scene,'Deep Focus'));
  assert.match(scene.confirmation.message,/Deep Focus.*Living Room/);
  await tap('cancel');
  await tap(find(scene,'Deep Focus'));
  const confirmed = await tap('confirm');
  assert.deepEqual(await (await post(confirmed)).json(),scene);
  assert.match(JSON.stringify(scene),/Low Orbit/);
  await tap('back');
  assert.equal(scene.modal,false);
  assert.match(JSON.stringify(scene),/Low Orbit/);
});

test('native playlists are lazy and bound to the displayed IDs even when names match', async t => {
  const config = {screens,plugins:{living:{type:'spotify'}}};
  const source = {type:'spotify',nativeView:nativeViews.spotify,publicConfig:()=>({controllable:true,remote:true}),
    action(){},getData(){}};
  const requests = [], writes = [];
  let reversed = false, status = 'ready', seq = 0;
  const service = createNativeScenes({
    getConfig:()=>config, getPlugin:()=>source, getScreenType:()=>({nativeLayout:singleLayout}),
    read:async (id,{url}={}) => {
      assert.equal(id,'living');
      const data = {status,controllable:status === 'ready',device:'Living Room',playing:true,canVolume:false};
      if (!url) return data;
      assert.equal(url.searchParams.get('playlists'),'1');
      const offset = Number(url.searchParams.get('offset'));
      requests.push(offset);
      const rows = ['secret-first','secret-second'].map(id => ({id:id + offset,name:'Same name'}));
      return {...data,playlists:reversed ? rows.reverse() : rows,nextOffset:offset ? null : 50};
    },
    action:async (id,body) => writes.push({id,body})
  });
  t.after(()=>service.dispose());
  let scene = await service.scene('one',device);
  const tap = async (event,sceneId=scene.sceneId) => {
    scene = await service.event('one',device,{eventId:'playlist-' + ++seq,sceneId,event});
  };
  await tap('panel:music');
  await tap(find(scene,'Sound'));
  assert.doesNotMatch(JSON.stringify(scene),/Volume [+-]/);
  await tap('back');
  assert.deepEqual(requests,[]);
  await tap(find(scene,'Playlists'));
  const before = scene;
  await service.scene('one',device);
  assert.deepEqual(requests,[0]);
  assert.doesNotMatch(JSON.stringify(scene),/secret-/);
  await tap(find(scene,'Next'));
  await tap(find(scene,'Previous'));
  assert.deepEqual(requests,[0,50,0]);
  await tap('back');
  reversed = true;
  await tap(find(scene,'Playlists'));
  assert.notEqual(before.sceneId,scene.sceneId);
  await assert.rejects(tap(find(before,'Same name'),before.sceneId),/fresh scene/);
  await tap(find(scene,'Same name'));
  assert.deepEqual(writes,[]);
  await tap('confirm');
  assert.deepEqual(writes,[{id:'living',body:{action:'playlist',playlistId:'secret-second0'}}]);
  await tap(find(scene,'Playlists'));
  await tap(find(scene,'Same name'));
  status = 'inactive';
  scene = await service.scene('one',device);
  assert.equal(scene.confirmation,undefined);
  assert.deepEqual(controls(scene),[]);
  assert.match(JSON.stringify(scene),/Select this room in Spotify/);
  await assert.rejects(tap('confirm'),/not available/);
  assert.equal(writes.length,1);
});

test('the 320x240 sample dashboard opens the native player and returns to its four tiles',async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'cb-native-tiles-'));
  t.after(() => fs.rm(dir,{recursive:true,force:true}));
  const configPath = path.join(dir,'config.json');
  const config = JSON.parse(await fs.readFile(new URL('../examples/embedded/spotify.config.json',import.meta.url)));
  config.devices = {tiny:device,small:{...device,width:200,height:200}};
  await fs.writeFile(configPath, JSON.stringify(config));
  const app = await createApp({configPath,env:{}});
  app.server.listen(0,'127.0.0.1');
  await once(app.server,'listening');
  t.after(async () => {app.server.close();app.server.closeAllConnections();await app.dispose();});
  const base = 'http://127.0.0.1:' + app.server.address().port + '/api/devices/';
  const headers = {authorization:'Bearer ' + key,'content-type':'application/json'};
  const get = async id => (await fetch(base + id + '/scene',{headers})).json();
  const tap = async (scene,event) => (await fetch(base+'tiny/events',{method:'POST',headers,
    body:JSON.stringify({eventId:'native-tap-' + scene.sceneId,event,sceneId:scene.sceneId})})).json();
  const home = await get('tiny');
  assert.deepEqual(home.panels.map(p => p.id),['clock','music','weather','solar']);
  assert.equal(home.panels[1].eventTarget,'panel');
  const player = await tap(home,'panel:music');
  assert.equal(player.title,'Spotify');
  assert.ok(find(player,'Playlists'));
  const dashboard = await tap(player,'back');
  assert.equal(dashboard.modal,false);
  assert.deepEqual(dashboard.panels.map(p => p.id),home.panels.map(p => p.id));
  const small = await get('small');
  assert.equal(small.panels[1].event,undefined);
});

test('native four-tile Spotify setup recovers from missing account and speaker without changing home or issuing commands', async t => {
  const config = JSON.parse(await fs.readFile(new URL('../examples/embedded/spotify.config.json',import.meta.url)));
  const original = structuredClone(config);
  const spotify = {type:'spotify', nativeView:nativeViews.spotify, getData(){}, action(){},
    publicConfig:() => ({controllable:true,remote:true})};
  let status = 'auth', seq = 0;
  const writes = [], reads = [];
  const service = createNativeScenes({
    getConfig:()=>config, getScreenType:()=>({nativeLayout:gridLayout}),
    getPlugin:id => id === 'spotify' ? spotify : {nativeView:()=>({title:id,lines:[]})},
    read:async (id,request) => {
      reads.push({id,request});
      return {device:'Living Room',status,controllable:status === 'ready',playing:true,
        title:status === 'ready' ? 'A New Morning' : 'hidden-track'};
    },
    action:async (...args) => writes.push(args)
  });
  t.after(() => service.dispose());
  const home = () => service.scene('tiny',device);
  const tap = (scene,event) => service.event('tiny',device,{event,sceneId:scene.sceneId,eventId:'setup-tap-' + ++seq});
  const tile = scene => scene.panels.find(panel => panel.id === 'music');
  const first = await home();
  assert.deepEqual(first.panels.map(p => p.id),['clock','music','weather','solar']);
  assert.deepEqual(tile(first).bounds,{x:136,y:4,width:180,height:75});
  const otherTiles = scene => scene.panels.filter(p => p.id !== 'music');
  const checkTile = (scene,label) => {
    assert.equal(scene.modal,false);
    assert.deepEqual(otherTiles(scene),otherTiles(first));
    assert.equal(tile(scene).lines[0].text,label);
    assert.equal(tile(scene).eventTarget,'panel');
    assert.doesNotMatch(JSON.stringify(scene),/hidden-track/);
  };
  checkTile(first,'Link account');
  const auth = await tap(first,'panel:music');
  assert.match(JSON.stringify(auth),/npm run account -- spotify-control/);
  assert.deepEqual(controls(auth),[]);
  assert.doesNotMatch(JSON.stringify(auth),/hidden-track/);
  status = 'unavailable';
  const unavailable = await home(); // The open remote follows the next poll.
  assert.equal(unavailable.modal,true);
  assert.match(JSON.stringify(unavailable),/Check the speaker name/);
  assert.deepEqual(controls(unavailable),[]);
  const dashboard = await tap(unavailable,'back');
  checkTile(dashboard,'Room not found');
  const waiting = await tap(dashboard,'panel:music');
  status = 'ready';
  const player = await home();
  assert.equal(player.modal,true);
  assert.match(JSON.stringify(player),/A New Morning/);
  find(player,'Playlists');
  await assert.rejects(tap(waiting,find(player,'Pause')),/fresh scene/);
  checkTile(await tap(player,'back'),'A New Morning');
  for (status of ['inactive','ambiguous','restricted','rate-limited','offline']) {
    const label = tile(await home()).lines[0].text;
    assert.ok(label.length > 0 && label.length <= 16 && !label.includes('...'),label);
  }
  assert.ok(reads.every(r => r.id === 'spotify' && !r.request));
  assert.deepEqual(writes,[]);
  assert.deepEqual(config,original);
});
