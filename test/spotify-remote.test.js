import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/server.js';
import {deviceTokenHash} from '../src/core/devices.js';
import {testPluginConnection} from '../src/core/setup.js';

const key = 'synthetic-spotify-room-key-for-tests-only';
const headers = {authorization:'Bearer ' + key};
const json = {'content-type':'application/json'};
const write = {method:'POST',body:JSON.stringify({action:'play'})};
async function setup(t,privateDisplays=false) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'cb-spotify-access-'));
  t.after(() => fs.rm(dir,{recursive:true,force:true}));
  const configPath = path.join(dir,'config.json');
  const device = {name:'Test',screenId:'home',mode:'frame',format:'rgb565',width:320,height:240,
    enabled:true,refreshMs:5000,touch:true,allowActions:true,tokenHash:deviceTokenHash(key)};
  const config = {
    server:{host:'127.0.0.1',port:8787},branding:{timeZone:'UTC'},
    plugins:{living:{type:'spotify',provider:'spotify-connect',deviceName:'Living Room',browserGrants:['data']},clock:{enabled:true}},
    screens:{home:{path:'/',type:'single',panels:[{id:'music',plugin:'living'}]},
      other:{path:'/other',type:'single',panels:[{id:'time',plugin:'clock'}]}},
    devices:{one:device,locked:{...device,allowActions:false},plain:{...device,touch:false},other:{...device,screenId:'other'}}
  };
  await fs.writeFile(configPath, JSON.stringify(config));
  const app = await createApp({configPath,env:privateDisplays ? {CASTBOARD_PRIVATE_DISPLAYS:'1'} : {}});
  const player = app.plugins.find(p => p.id === 'living'), calls = [];
  player.getData = async ({url} = {}) => {
    const list = url?.searchParams.get('playlists') === '1';
    calls.push(list ? 'list' : 'track');
    return {status:'ready',title:'Synthetic song',...(list && {playlists:[{name:'Private sample'}]})};
  };
  player.action = async ({action}) => { calls.push(action); return {accepted:true}; };
  app.server.listen(0,'127.0.0.1');
  await once(app.server,'listening');
  t.after(async () => {app.server.close();app.server.closeAllConnections();await app.dispose();});
  const request = (path,options) => fetch('http://127.0.0.1:' + app.server.address().port + '/api/' + path,options);
  return {request,player,calls};
}

test('Spotify Connect checks assignment, authentication and action access before using the provider',async t => {
  const {request,calls} = await setup(t);
  const scope = id => (id ? 'devices/' + id + '/' : '') + 'plugins/living/';
  const get = (id,path) => request(scope(id)+path,{headers:id ? headers : {}});
  const post = id => request(scope(id)+'action',{...write,headers:{...json,...(id && headers)}});
  for (const id of ['', 'other', 'locked', 'plain']) {
    assert.equal((await get(id,'data?playlists=1')).status,403);
    assert.equal((await post(id)).status,403);
  }
  assert.equal((await get('','data')).status,403);
  assert.equal((await request(scope('one')+'data?playlists=1')).status,401);
  assert.deepEqual(calls,[]);
  assert.equal((await get('locked','data')).status,200);
  assert.equal((await get('one','data?playlists=1')).status,200);
  assert.equal((await post('one')).status,200);
  assert.deepEqual(calls,['track','list','play']);
});

test('a read-only paired browser cannot browse playlists or operate a speaker, even on a touch device',async t => {
  const {request,calls} = await setup(t,true);
  const session = await request('view-session',{method:'POST',headers:json,body:JSON.stringify({display:'one',key})});
  assert.equal(session.status,200);
  const cookie = {cookie:session.headers.get('set-cookie').split(';')[0]};
  const config = await (await request('config',{headers:cookie})).json();
  const plugin = config.plugins.find(p => p.id === 'living');
  assert.equal(plugin.config.view,'remote');
  assert.equal(plugin.config.controllable,false);
  assert.equal((await request('plugins/living/data',{headers:cookie})).status,200);
  assert.equal((await request('plugins/living/data?playlists=1',{headers:cookie})).status,403);
  assert.equal((await request('plugins/living/action',{...write,headers:{...json,...cookie}})).status,403);
  const embedded = await (await request('devices/one/bootstrap',{headers})).json();
  assert.equal(embedded.plugins.find(p => p.id === 'living').config.controllable,true);
  assert.deepEqual(calls,['track']);
});

test('testing the Spotify Connect connection explains non-ready states without playing audio', async t => {
  const {player,calls} = await setup(t);
  const check = () => testPluginConnection([player],'living');
  assert.equal((await check()).ok,true);
  for (const [status,hint] of [['auth',/spotify-control/],['inactive',/start a song/],['ambiguous',/unique/],
    ['unavailable',/name/],['offline',/server connection/],['rate-limited',/Wait/],['restricted',/permissions/]]) {
    player.getData = async () => ({status});
    const result = await check();
    assert.equal(result.ok,false);
    assert.match(result.message,hint);
  }
  assert.deepEqual(calls,['track']);
});
