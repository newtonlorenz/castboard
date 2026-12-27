import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createApp} from '../src/server.js';
import {deviceTokenHash} from '../src/core/devices.js';
import {credentials} from '../src/core/oauth.js';
import {collectChimes} from '../src/core/chime.js';
import {openCatalog} from '../src/core/catalog.js';
import {transform} from '../src/core/transform.js';
import {snapshots,pruneSnapshots} from '../src/core/snapshots.js';

async function temporary(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cb-maker-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  return dir;
}
const execute=promisify(execFile);
const key='a'.repeat(43);
async function fixture(t,dir,env={}) {
  const configPath=path.join(dir,'castboard.config.json');
  const config={server:{host:'127.0.0.1',port:8787},branding:{timeZone:'UTC'},
    plugins:{sensor:{type:'metrics',provider:'file-json',path:'sample.json',persistLastGood:true,staleMs:30000},
      clock:{enabled:true},spotify:{provider:'demo'}},
    screens:{home:{path:'/',type:'single',panels:[{id:'sample',plugin:'sensor'}]},
      other:{path:'/other',type:'single',panels:[{id:'hidden',plugin:'spotify'}]}},
    devices:{desk:{name:'Desk',screenId:'home',mode:'native',width:320,height:240,refreshMs:5000,format:'rgb565',touch:false,allowActions:false,enabled:true,tokenHash:deviceTokenHash(key)}}};
  await fs.writeFile(configPath,JSON.stringify(config));
  const app=await createApp({configPath,env,logger:{error(){}}});
  app.server.listen(0,'127.0.0.1');
  await once(app.server,'listening');
  const close=async()=>{if(app.server.listening){app.server.close();app.server.closeAllConnections();}await app.dispose();};
  t.after(close);
  const base='http://127.0.0.1:'+app.server.address().port;
  return {app,base,close,get:(route,headers)=>fetch(base+route,{headers,redirect:'manual'}),
    post:(route,body,headers)=>fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)})};
}

test('pairing restricts configuration, actions, client reports and direct plugin reads, with logout and key rotation',async t=>{
  const dir=await temporary(t);
  const {app,get,post}=await fixture(t,dir,{CASTBOARD_PRIVATE_DISPLAYS:'1'});
  assert.equal((await get('/api/config')).status,401);
  assert.match(await (await get('/')).text(),/Pair this display/);
  const session='/api/view-session';
  assert.equal((await post(session,{display:'desk',key:'wrong'})).status,401);
  const login=async()=>{
    const result=await post(session,{display:'desk',key});
    assert.equal(result.status,200);
    const cookie=result.headers.get('set-cookie');
    assert.match(cookie,/HttpOnly; SameSite=Strict/);
    assert.ok(!cookie.includes(key));
    return {cookie:cookie.split(';')[0]};
  };
  const headers=await login();
  assert.deepEqual(Object.keys((await (await get('/api/config',headers)).json()).screens),['home']);
  assert.equal((await get('/other',headers)).status,302);
  assert.equal((await get('/api/plugins/spotify/data',headers)).status,403);
  assert.equal((await post('/api/plugins/spotify/action',{action:'next'},headers)).status,403);
  assert.equal((await post('/api/client-status',{screenId:'other',panels:[]},headers)).status,403);
  await post(session,{logout:true},headers);
  assert.equal((await get('/api/config',headers)).status,401);
  const renewed=await login();
  app.config.devices.desk.tokenHash=deviceTokenHash('b'.repeat(43));
  assert.equal((await get('/api/config',renewed)).status,401);
});

test('restart during outage retains timestamped data on native and browser, validates receipt and recovers',async t=>{
  const dir=await temporary(t);
  const file=path.join(dir,'sample.json');
  const write=value=>fs.writeFile(file,JSON.stringify({metrics:[{label:'Temp',value}]}));
  await write(0);
  const first=await fixture(t,dir);
  const data='/api/plugins/sensor/data';
  assert.equal((await first.get(data)).status,200);
  await first.close();
  await fs.unlink(file);
  const {get,post}=await fixture(t,dir);
  const saved=(await (await get(data)).json()).data;
  assert.equal(saved.stale,true);
  assert.equal(saved.metrics[0].value,0);
  const auth={Authorization:'Bearer '+key};
  const scene=await (await get('/api/devices/desk/scene',auth)).json();
  assert.equal(scene.panels[0].state,'stale');
  assert.match(scene.panels[0].lines[0].text,/Stale/);
  const ack='/api/devices/desk/ack';
  assert.equal((await post(ack,{revision:'old'},auth)).status,409);
  assert.equal((await post(ack,{revision:scene.sceneId},auth)).status,200);
  await get('/api/devices/desk/config',{...auth,'X-Castboard-Applied':scene.sceneId});
  const report=await (await get('/api/admin/devices')).json();
  assert.equal(report.devices[0].status.acknowledgedRevision,scene.sceneId);
  await write(23);
  assert.equal((await (await get(data)).json()).data.metrics[0].value,23);
});

test('snapshots expire, isolate reconfigured sources and never persist camera or cloud data',async t=>{
  const dir=await temporary(t);
  const settings={type:'metrics',persistLastGood:true,staleMs:1000};
  for (const type of ['camera','cloud-metrics','spotify']) assert.equal(snapshots(dir,'a',{...settings,type}),undefined);
  const cache=snapshots(dir,'a',settings);
  await cache.save({metrics:[]},Date.now()-2000);
  assert.equal(await cache.read(),undefined);
  await pruneSnapshots(dir);
  assert.deepEqual(await fs.readdir(path.join(dir,'.castboard-cache')),[]);
  await cache.save({metrics:[]},Date.now());
  await assert.rejects(snapshots(dir,'a',{...settings,path:'other'}).read());
});

test('local OAuth uses state and PKCE, single-use callbacks and rotating refresh credentials',async t=>{
  const dir=await temporary(t);
  const env={CASTBOARD_ACCOUNT_DIR:dir,CASTBOARD_SPOTIFY_CLIENT_ID:'fixture-client'};
  const client=credentials('spotify',env);
  const flow=client.login();
  assert.equal(flow.url.searchParams.get('scope'),'user-read-currently-playing');
  await assert.rejects(flow.complete(new URLSearchParams('code=test&state=old')));
  let calls=0;
  t.mock.method(globalThis,'fetch',async(url,{body,redirect})=>{
    assert.equal(url,'https://accounts.spotify.com/api/token');
    assert.equal(redirect,'error');
    if (!calls) assert.ok(body.get('code_verifier'));
    else assert.equal(body.get('refresh_token'),'fixture-1');
    calls++;
    return Response.json({access_token:'access-'+calls,refresh_token:'fixture-'+calls,expires_in:3600});
  });
  const params=new URLSearchParams({code:'test',state:flow.url.searchParams.get('state')});
  await flow.complete(params);
  await assert.rejects(flow.complete(params));
  assert.equal(await client.access(),'access-1');
  const next=credentials('spotify',env);
  assert.deepEqual(await Promise.all([next.access(),next.access()]),['access-2','access-2']);
  const file=path.join(dir,'spotify.json');
  assert.equal(JSON.parse(await fs.readFile(file)).refresh,'fixture-2');
  if (process.platform!=='win32') assert.equal((await fs.stat(file)).mode&0o077,0);
  await next.forget();
  await assert.rejects(next.access());
});

test('Pub/Sub keeps only newest matching press, acknowledges after storage and retries failed saves',async()=>{
  const device='enterprises/example/devices/door';
  const actions=[];
  const request=async(url,{body})=>{
    if (url.endsWith(':pull')) return {receivedMessages:[1,3,2,4].map(n=>({ackId:String(n),message:{data:Buffer.from(JSON.stringify({
      timestamp:'2024-01-0'+n+'T00:00:00Z',resourceUpdate:{name:n===4?'other':device,events:{'sdm.devices.events.DoorbellChime.Chime':{id:'hidden'}}}
    })).toString('base64')}}))};
    actions.push(JSON.parse(body));
  };
  const options={device,subscription:'projects/test/subscriptions/dedicated',request,token:'fixture'};
  await assert.rejects(collectChimes({...options,save:async()=>{throw new Error('disk full');}}));
  assert.equal(actions.length,0);
  await collectChimes({...options,save:async event=>actions.push(event)});
  assert.equal(actions[0].timestamp,'2024-01-03T00:00:00.000Z');
  assert.doesNotMatch(JSON.stringify(actions),/hidden/);
  assert.deepEqual(actions[1].ackIds,['1','3','2','4']);
});

test('signed catalog matches reviewed source, rejects changes, imports without overwrite and previews offline',async t=>{
  const pub=await fs.readFile('catalog/publisher.pub');
  const signed=JSON.parse(await fs.readFile('catalog/signed.json'));
  assert.deepEqual(Buffer.from(signed.payload,'base64'),await fs.readFile('catalog/recipes.json'));
  assert.equal(openCatalog(signed,pub).length,10);
  assert.throws(()=>openCatalog({...signed,payload:'e30='},pub),/signature/);
  const dir=path.join(await temporary(t),'sample');
  const run=(...args)=>execute(process.execPath,args);
  await run('scripts/catalog.mjs','import','room-temperature',dir);
  await assert.rejects(run('scripts/catalog.mjs','import','room-temperature',dir));
  assert.match((await run('scripts/maker.mjs','preview',dir)).stdout,/21.5/);
  await run('scripts/maker.mjs','refresh-connector',dir,path.join(dir,'fixture.json'));
  assert.equal(JSON.parse(await fs.readFile(path.join(dir,'metrics.json'))).metrics[0].value,21.5);
});

test('numeric worker permits a pure transform and rejects memory and unbounded work',async()=>{
  const module=Buffer.from('0061736d0100000001060160017c017c03020100070b0107636f6e766572740000','hex');
  const body=hex=>Buffer.concat([module,Buffer.from(hex,'hex')]);
  assert.deepEqual(await transform(body('0a0601040020000b'),[12,null,0]),[12,null,0]);
  assert.throws(()=>transform(body('0503010001'),[1]),/Only function/);
  await assert.rejects(transform(body('0a0b01090003400c000b20000b'),[1]),/timed out/);
});

test('file recipe maps live input and flags stale or missing observation times',async t=>{
  const dir=await temporary(t);
  const {createPlugin}=await import('../plugins/metrics/plugin.js');
  const recipe=JSON.parse(await fs.readFile('examples/connectors/room-temperature/recipe.json'));
  const source=createPlugin({config:{provider:'file-json',path:'input.json',maxAgeMs:30000,recipe},context:{configDir:dir}});
  for (const updatedAt of [new Date(0).toISOString(),undefined,new Date().toISOString()]) {
    await fs.writeFile(path.join(dir,'input.json'),JSON.stringify({room:{temperature:0},updatedAt}));
    const data=await source.getData();
    assert.equal(data.metrics[0].value,0);
    assert.equal(Boolean(data.stale),!updatedAt || Date.parse(updatedAt)===0);
  }
});

test('maker demo reads subsequent local edits, reports malformed input and recovers without restart', {timeout:15000},async t=>{
  const dir=await temporary(t);
  const target=path.join(dir,'source');
  const input=path.join(target,'fixture.json');
  await execute(process.execPath,['scripts/maker.mjs','create-connector',target]);
  await fs.unlink(input); // Producer has not started yet.
  const child=execFile(process.execPath,['scripts/maker.mjs','demo',target,input],{env:{...process.env,TMPDIR:dir}});
  t.after(()=>child.kill());
  let log='';
  for await (const chunk of child.stdout) {
    log+=chunk;
    if(log.includes('Save a copy')) break;
  }
  const base=/Gallery (http:\/\/127\.0\.0\.1:\d+)/.exec(log)?.[1];
  assert.ok(base,log);
  const read=()=>fetch(base+'/api/plugins/readings/data');
  assert.match(log, /Waiting for valid input/);
  assert.doesNotMatch(log, /Start here/);
  assert.equal((await fetch(base + '/admin/maker')).status, 404);
  assert.equal((await fetch(base + '/api/admin/maker', {method:'POST'})).status, 404);
  const failure = async () => {
    const {sources} = await (await fetch(base + '/api/admin/health')).json();
    return sources.find(source => source.id === 'readings').failure;
  };
  const expectFailure = async code => {
    const response = await read();
    assert.equal(response.status,502);
    const body = await response.json();
    assert.equal(body.error.code,code);
    assert.doesNotMatch(JSON.stringify(body),/private-marker|fixture\.json|cb-maker-|quotes and brackets|read permissions/);
  };
  await expectFailure('SOURCE_FILE_UNAVAILABLE');
  assert.match(await failure(), /read permissions/);
  await fs.writeFile(input, '{"private-marker"');
  await expectFailure('INVALID_SOURCE_JSON');
  assert.match(await failure(), /Invalid JSON/);
  const check = await fetch(base + '/api/admin/setup/test-plugin', {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({pluginId:'readings'})
  });
  assert.equal(check.status, 200);
  const result = await check.json();
  assert.equal(result.ok, false);
  assert.match(result.message, /invalid JSON/);
  assert.doesNotMatch(result.message, /private-marker/);
  await fs.writeFile(input,'{"room":{"temperature":0}}');
  assert.equal((await (await read()).json()).data.metrics[0].value,0);
  await fs.writeFile(input,'{}');
  await expectFailure('PROVIDER_ERROR');
  assert.match(await failure(), /field 1.*missing/);
  await fs.writeFile(input, '{"room":{"temperature":"private-marker"}}');
  assert.ok((await read()).status >= 400);
  assert.match(await failure(), /field 1.*number or null/);
  assert.doesNotMatch(await failure(), /private-marker|Room temperature/);
  await fs.writeFile(input,'{"room":{"temperature":23}}');
  assert.equal((await (await read()).json()).data.metrics[0].value,23);
  assert.equal(await failure(), null);
});

test('invalid Metrics recipes leave the saved configuration, revision and native reading intact', async t => {
  const dir = await temporary(t);
  const {app, get, post, base} = await fixture(t, dir);
  await fs.writeFile(path.join(dir, 'sample.json'), JSON.stringify({room:{temperature:0}}));
  const recipe = JSON.parse(await fs.readFile('examples/connectors/room-temperature/recipe.json'));
  const api = '/api/admin/plugins';
  const revision = async () => (await (await get(api)).json()).revision;
  const configure = async settings => post(api, {revision:await revision(), action:'configure', id:'sensor', settings});
  assert.equal((await configure({recipe})).status, 200);
  const saved = await fs.readFile(app.configPath, 'utf8');
  const current = await revision();
  const invalid = {...recipe, fields:[...recipe.fields, {label:'Private sample', path:'room..temperature'}]};
  const rejected = await configure({recipe:invalid, displayName:'Do not apply'});
  assert.equal(rejected.status, 422);
  const {error} = await rejected.json();
  assert.match(error.message, /recipe.*field 2.*path/i);
  assert.doesNotMatch(error.message, /Private sample|room\.\.temperature/);

  for (const dryRun of [true, false]) {
    const response = await fetch(base + '/api/admin/configuration', {
      method:'PATCH', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({revision:current, dryRun, operations:[
        {op:'set', path:'/plugins/sensor/recipe/version', value:'2.0.0'}
      ]})
    });
    assert.equal(response.status, 422);
    assert.match((await response.json()).error.message, /1\.x\.x/);
  }
  assert.equal(await revision(), current);
  assert.equal(await fs.readFile(app.configPath, 'utf8'), saved);
  const scene = await (await get('/api/devices/desk/scene', {Authorization:'Bearer '+key})).json();
  assert.equal(scene.panels[0].state, 'live');
  assert.match(scene.panels[0].lines[0].text, /Room temperature: 0\.0/);

  // Configuration validation must work offline. Test connection reads the payload separately.
  await fs.unlink(path.join(dir, 'sample.json'));
  assert.equal((await configure({recipe:{...recipe, version:'1.1.0'}})).status, 200);
  assert.equal((await post(api, {revision:await revision(), action:'configure', id:'sensor', clear:['recipe']})).status, 200);
  await fs.writeFile(path.join(dir, 'sample.json'), JSON.stringify({metrics:[{label:'Direct', value:1}]}));
  assert.equal((await (await get('/api/plugins/sensor/data')).json()).data.metrics[0].value, 1);
});

test('refresh preserves observation age and keeps the previous export on failure', async t => {
  const dir = await temporary(t);
  const target = path.join(dir,'source');
  const input = path.join(target,'fixture.json');
  const output = path.join(target,'metrics.json');
  await execute(process.execPath,['scripts/maker.mjs','create-connector',target]);
  const {createPlugin} = await import('../plugins/metrics/plugin.js');
  const reader = createPlugin({
    config:{provider:'file-json', path:output, maxAgeMs:60000}, context:{configDir:dir}
  });
  const refresh = async updatedAt => {
    await fs.writeFile(input,JSON.stringify({room:{temperature:0},updatedAt}));
    await execute(process.execPath,['scripts/maker.mjs','refresh-connector',target,input]);
    return JSON.parse(await fs.readFile(output));
  };
  for (const updatedAt of ['2000-01-01T00:00:00Z', undefined, new Date().toISOString()]) {
    const result = await refresh(updatedAt);
    assert.equal(result.updatedAt, updatedAt);
    assert.ok(Number.isFinite(Date.parse(result.refreshedAt)));
    assert.equal(Boolean((await reader.getData()).stale), !updatedAt || updatedAt.startsWith('2000'));
  }
  const saved = await fs.readFile(output);
  await assert.rejects(refresh('invalid'), /valid timestamp/);
  assert.deepEqual(await fs.readFile(output), saved);
});

test('the room sample is temporary, bounded and only writable from the demo origin', {timeout:15000},async t => {
  const dir = await temporary(t);
  const normal = await fixture(t,dir);
  const unreadable = await normal.get('/api/plugins/sensor/data');
  assert.equal((await unreadable.json()).error.code,'PROVIDER_ERROR');
  for (const route of ['/admin/maker','/admin/maker.js','/admin/maker.css','/api/admin/maker']) {
    assert.equal((await normal.get(route)).status,404,route);
  }
  await normal.close();
  const child = execFile(process.execPath,['scripts/maker.mjs','demo'],{env:{...process.env,TMPDIR:dir,TMP:dir,TEMP:dir}});
  t.after(() => child.kill());
  let log = '';
  for await (const chunk of child.stdout) {
    log += chunk;
    if (log.includes('Save a copy')) break;
  }
  const base = /^Start here (http:\/\/127\.0\.0\.1:\d+)\/admin\/maker$/m.exec(log)?.[1];
  assert.ok(base,log);
  const file = /^Temporary sample (.+)$/m.exec(log)[1];
  assert.equal(path.dirname(path.dirname(file)),dir);
  const sample = async () => JSON.parse(await fs.readFile(file,'utf8'));
  const api = base + '/api/admin/maker';
  const send = (payload, headers = {}) => fetch(api,{
    method:'POST', headers:{Origin:base,'Content-Type':'application/json',...headers}, body:JSON.stringify(payload)
  });
  const start = await sample();
  assert.equal(start.room.temperature,21.5);
  const valid = {temperature:0,state:'fresh'};
  assert.equal((await send(valid,{Origin:'https://example.invalid'})).status,403);
  assert.equal((await send(valid,{'Content-Type':'text/plain'})).status,415);
  assert.equal((await send({...valid,junk:'x'.repeat(300)})).status,413);
  for (const change of [{path:'other.json'},{temperature:100},{temperature:1.02},{temperature:null},{state:'other'}]) {
    assert.equal((await send({...valid,...change})).status,422);
  }
  assert.deepEqual(await sample(), start);
  const readings = () => fetch(base + '/api/plugins/readings/data');
  for (const state of ['fresh','stale','missing','unknown','fresh']) {
    const response = await send({...valid,state});
    assert.equal(response.status,200);
    const {updatedAt} = await response.json();
    const {room} = await sample();
    const result = await readings();
    if (state === 'missing') {
      assert.deepEqual(room,{});
      assert.ok(!result.ok);
    } else {
      const {data} = await result.json();
      assert.equal(data.observedAt,updatedAt);
      assert.equal(data.metrics[0].value,state === 'unknown' ? null : 0);
      assert.equal(Boolean(data.stale),state === 'stale');
    }
  }
  const plugins = base + '/api/admin/plugins';
  const {revision} = await (await fetch(plugins)).json();
  const changed = await fetch(plugins, {
    method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({revision,action:'configure',id:'readings',settings:{path:'new-sample.json'}})
  });
  assert.equal(changed.status,200);
  const before = await sample();
  assert.equal((await send({...valid,temperature:9})).status,409);
  assert.deepEqual(await sample(),before);
  await assert.rejects(fs.stat(path.join(path.dirname(file),'new-sample.json')), {code:'ENOENT'});
});

test('native room preview selects a scenario without changing explicit recipe inputs', async () => {
  const run = (...args) => execute(process.execPath,['scripts/maker.mjs','preview',...args]);
  const {stdout} = await run('--state','unknown');
  assert.match(stdout,/Room temperature: Unknown/);
  await assert.rejects(run('--state','invalid'), /Use --state/);
  await assert.rejects(run('--state','missing','examples/connectors/printer-job'), /Use --state/);
});
