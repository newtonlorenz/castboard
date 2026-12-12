import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {credentials} from '../src/core/oauth.js';
import {normalizeSpotifyPlayback as normalize} from '../plugins/spotify/plugin.js';
import {createConnect} from '../plugins/spotify/connect.js';

const speaker = {
  id:'living-room', name:'Living Room', is_active:true, is_restricted:false, is_private_session:false,
  supports_volume:true, volume_percent:27
};
const playback = {
  device:speaker, is_playing:true, repeat_state:'off', shuffle_state:false,
  item:{name:'Synthetic track',artists:[{name:'Sample artist'}]}
};
const listId = 'a'.repeat(22);
const library = offset => ({url:new URL('http://localhost/?playlists=1&offset=' + offset)});

function fixture(t) {
  const calls = [];
  const state = {
    devices:[speaker], playback, token:'synthetic-token',
    playlists:{items:[{id:listId,name:'Morning mix'}],next:null}
  };
  const client = {
    async access() { return state.token; },
    invalidate(token) { if (state.token === token) state.token = 'new-token'; }
  };
  t.mock.method(globalThis,'fetch',async (url,options) => {
    const {origin,pathname,searchParams} = new URL(url);
    const call = {path:pathname.slice('/v1/me/'.length),params:searchParams,...options};
    calls.push(call);
    if (origin !== 'https://api.spotify.com' || !pathname.startsWith('/v1/me/')) throw new Error('Unexpected origin');
    const custom = state.respond?.(call);
    if (custom) return custom;
    if (call.method !== 'GET') return new Response(null,{status:204});
    if (call.path === 'player/devices') return Response.json({devices:state.devices});
    if (call.path === 'player') return state.playback ? Response.json(state.playback) : new Response(null,{status:204});
    if (call.path === 'playlists') return Response.json(state.playlists);
    throw new Error('Unknown Spotify endpoint');
  });
  const create = (deviceName = speaker.name) => createConnect({config:{deviceName},normalize,getAccount:() => client});
  return {state, calls, create, ...create(), writes:() => calls.filter(c => c.method !== 'GET')};
}

test('Spotify control uses separate PKCE consent and rejects partial grants',async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'cb-spotify-control-'));
  t.after(() => fs.rm(dir,{recursive:true,force:true}));
  const env = {CASTBOARD_ACCOUNT_DIR:dir,CASTBOARD_SPOTIFY_CLIENT_ID:'client-id'};
  const readOnly = credentials('spotify',env).login();
  assert.equal(readOnly.url.searchParams.get('scope'),'user-read-currently-playing');
  await fs.writeFile(path.join(dir,'spotify.json'),'unchanged');
  const control = credentials('spotify-control',env);
  const scopes = 'user-read-playback-state user-modify-playback-state playlist-read-private';
  let grant = 'user-read-playback-state';
  t.mock.method(globalThis,'fetch',async (url,{body,redirect}) => {
    assert.equal(url,'https://accounts.spotify.com/api/token');
    assert.equal(redirect,'error');
    assert.equal(body.get('client_id'),'client-id');
    assert.equal(body.has('client_secret'),false);
    assert.ok(body.get('code_verifier'));
    return Response.json({access_token:'access',refresh_token:'refresh',scope:grant,expires_in:3600});
  });
  const login = async () => {
    const flow = control.login();
    assert.equal(flow.url.searchParams.get('scope'),scopes);
    assert.equal(flow.url.searchParams.get('code_challenge_method'),'S256');
    await flow.complete(new URLSearchParams({code:'test',state:flow.url.searchParams.get('state')}));
  };
  await assert.rejects(login(),/requested scope/);
  const file = path.join(dir,'spotify-control.json');
  await assert.rejects(fs.stat(file),{code:'ENOENT'});
  grant = scopes.split(' ').reverse().join(' ');
  await login();
  assert.equal(await control.access(),'access');
  assert.equal(JSON.parse(await fs.readFile(file)).refresh,'refresh');
  assert.equal(await fs.readFile(path.join(dir,'spotify.json'),'utf8'),'unchanged');
  if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o077,0);
});

test('Spotify controls use only the selected active speaker, including after its ID rotates',async t => {
  const {state,getData,action,calls,writes} = fixture(t);
  const data = await getData();
  assert.equal(data.status,'ready');
  assert.equal(data.title,'Synthetic track');
  assert.equal(data.canVolume,true);
  assert.equal(data.playlists,undefined);
  assert.deepEqual(calls.map(c => c.path),['player/devices','player']);
  const rotated = {...speaker,id:'current ID'};
  state.devices = [rotated];
  state.playback = {...playback,device:rotated};
  for (const [command,route,method,param,value] of [
    ['previous','previous','POST'], ['toggle','pause','PUT'], ['next','next','POST'],
    ['play','play','PUT'], ['pause','pause','PUT'],
    ['volume-up','volume','PUT','volume_percent','32'], ['volume-down','volume','PUT','volume_percent','22'],
    ['shuffle','shuffle','PUT','state','true'], ['repeat','repeat','PUT','state','context']
  ]) {
    assert.deepEqual(await action({action:command}),{accepted:true,action:command});
    const write = writes().at(-1);
    assert.equal(write.path,'player/'+route);
    assert.equal(write.method,method);
    assert.equal(write.params.get('device_id'),'current ID');
    assert.equal(write.headers.Authorization,'Bearer synthetic-token');
    assert.equal(write.redirect,'error');
    if (param) assert.equal(write.params.get(param),value);
    assert.deepEqual(calls.slice(-3).map(c => c.path),['player/devices','player','player/'+route]);
  }
});

test('Spotify never falls back to another room, a private session or a restricted speaker',async t => {
  const {state,create,getData,action,writes,calls} = fixture(t);
  assert.equal((await create('').getData()).status,'unavailable');
  assert.equal(calls.length,0);
  for (const [devices,player,status] of [
    [[],playback,'unavailable'],
    [[{...speaker,name:'Den'}],playback,'unavailable'],
    [[speaker,speaker],playback,'ambiguous'],
    [[{...speaker,id:null}],playback,'restricted'],
    [[{...speaker,is_active:false}],playback,'inactive'],
    [[{...speaker,is_restricted:true}],playback,'restricted'],
    [[{...speaker,is_private_session:true}],playback,'restricted'],
    [[speaker],null,'inactive'],
    [[speaker],{...playback,device:{...speaker,id:'different'}},'inactive'],
    [[speaker],{...playback,device:{...speaker,is_restricted:true}},'restricted']
  ]) {
    state.devices = devices;
    state.playback = player;
    const data = await getData(library(0));
    assert.equal(data.status,status);
    assert.equal(data.controllable,false);
    assert.doesNotMatch(JSON.stringify(data),/Synthetic track|Morning mix|different|Den/);
    await assert.rejects(action({action:'play'}),{status});
  }
  assert.equal(writes().length,0);
  assert.ok(calls.every(c => c.path !== 'playlists'));
});

test('Spotify playlist requests are opt-in, paged, short-lived and accept only listed IDs',async t => {
  const {state,getData,action,calls,writes} = fixture(t);
  const now = Date.now();
  let elapsed = 0;
  t.mock.method(Date,'now',() => now + elapsed);
  state.playlists = {
    items:[null,{id:'bad id',name:'invalid'},{id:listId,name:'Morning mix',uri:'not-used',owner:{id:'private'}}],
    next:'unused'
  };
  await assert.rejects(action({action:'playlist',playlistId:listId}));
  assert.equal(calls.length,0);
  const first = await getData(library(0));
  assert.deepEqual(first.playlists,[{id:listId,name:'Morning mix'}]);
  assert.equal(first.nextOffset,50);
  await getData(library(0));
  assert.equal(calls.filter(c => c.path === 'playlists').length,1);
  const secondId = 'b'.repeat(22);
  state.playlists = {items:[{id:secondId,name:'Evening mix'}],next:null};
  const second = await getData(library(first.nextOffset));
  assert.deepEqual(second.playlists,[{id:secondId,name:'Evening mix'}]);
  assert.equal(second.nextOffset,null);
  assert.equal(calls.at(-1).params.get('offset'),'50');
  assert.equal(calls.at(-1).params.get('limit'),'50');
  assert.equal((await getData()).playlists,undefined);
  for (const payload of [
    {action:'playlist',playlistId:'x'.repeat(22)}, {action:'playlist',playlistId:'spotify:playlist:'+listId},
    {action:'play',device_id:'Den'}, {action:'transfer'}, {action:'playlist',playlistId:listId,uri:'custom'}
  ]) await assert.rejects(action(payload));
  assert.equal(writes().length,0);
  await action({action:'playlist',playlistId:secondId});
  const [write] = writes();
  assert.equal(write.path,'player/play');
  assert.equal(write.method,'PUT');
  assert.equal(write.params.get('device_id'),speaker.id);
  assert.deepEqual(JSON.parse(write.body),{context_uri:'spotify:playlist:'+secondId});
  elapsed = 301000;
  await assert.rejects(action({action:'playlist',playlistId:secondId}));
  assert.equal(writes().length,1);
});

test('Spotify respects volume capability, source restrictions and bounded steps',async t => {
  const {state,getData,action,writes} = fixture(t);
  state.devices = [{...speaker,supports_volume:false}];
  assert.equal((await getData()).canVolume,false);
  await assert.rejects(action({action:'volume-up'}),{status:'restricted'});
  state.devices = [speaker];
  state.playback = {...playback,actions:{disallows:{skipping_next:true,toggling_shuffle:true}}};
  assert.deepEqual((await getData()).disabled,['next','shuffle']);
  await assert.rejects(action({action:'next'}),{status:'restricted'});
  await assert.rejects(action({action:'shuffle'}),{status:'restricted'});
  assert.equal(writes().length,0);
  for (const [volume,cmd,target] of [[99,'volume-up','100'],[1,'volume-down','0']]) {
    state.playback = {...playback,device:{...speaker,volume_percent:volume}};
    await action({action:cmd});
    assert.equal(writes().at(-1).params.get('volume_percent'),target);
  }
});

test('Spotify refreshes stale reads once, never repeats a write and honors Retry-After',async t => {
  const {state,getData,action,writes,calls} = fixture(t);
  let first = true;
  state.respond = c => {
    if (first || c.method !== 'GET') { first = false; return new Response(null,{status:401}); }
  };
  assert.equal((await getData()).status,'ready');
  assert.equal(calls[1].headers.Authorization,'Bearer new-token');
  await assert.rejects(action({action:'next'}),{status:'auth'});
  assert.equal(writes().length,1);
  state.respond = () => new Response(null,{status:429,headers:{'Retry-After':'60'}});
  assert.equal((await getData()).status,'rate-limited');
  const count = calls.length;
  await assert.rejects(action({action:'play'}),{status:'rate-limited'});
  assert.equal(calls.length,count);
});

test('Spotify errors hide provider text, and failed playlist reads preserve valid playback',async t => {
  const {state,getData,action} = fixture(t);
  state.respond = c => c.path === 'playlists' ? new Response('private marker',{status:503}) : null;
  const data = await getData(library(0));
  assert.equal(data.status,'ready');
  assert.equal(data.playlistsUnavailable,true);
  assert.equal(data.title,'Synthetic track');
  state.respond = () => { throw new Error('private marker'); };
  const unavailable = await getData();
  assert.equal(unavailable.status,'offline');
  assert.doesNotMatch(JSON.stringify(unavailable),/private marker|synthetic-token/);
  await assert.rejects(action({action:'pause'}),error => !error.message.includes('private marker'));
});

test('Spotify rejects overlapping taps and releases the action lock after a failed command',async t => {
  const {state,action,writes} = fixture(t);
  state.respond = c => c.method === 'POST' ? new Response(null,{status:403}) : null;
  const first = action({action:'next'});
  await assert.rejects(action({action:'next'}),{status:'busy'});
  await assert.rejects(first,{status:'restricted'});
  state.respond = null;
  await action({action:'pause'});
  assert.deepEqual(writes().map(c => c.path),['player/next','player/pause']);
});
