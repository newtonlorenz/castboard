import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {mapMetrics} from '../src/core/recipes.js';
import {createPlugin} from '../plugins/cloud-metrics/plugin.js';
import {testPluginConnection} from '../src/core/setup.js';
import {createApp} from '../src/server.js';

test('recipes preserve zero and unknown, reject missing, extra permissions and unsupported versions',()=>{
  const recipe = {contract:'metrics@1',version:'1.0.0',fields:[{path:'room.temp',label:'Room'}]};
  for (const temp of [0,null,-1]) assert.equal(mapMetrics(recipe,{room:{temp}}).metrics[0].value,temp);
  for (const data of [{},{room:{temp:'0'}},{room:{temp:Infinity}}]) assert.throws(()=>mapMetrics(recipe,data));
  for (const extra of [{url:'unused'},{version:'2.0.0'},{contract:'metrics@2'}]) assert.throws(()=>mapMetrics({...recipe,...extra},{room:{temp:0}}));
});

test('recipe shape errors identify the field before trying to read source data', () => {
  const valid = {path:'room.temp', label:'Temperature'};
  const recipe = {contract:'metrics@1', version:'1.0.0', fields:[valid]};
  for (const [invalid, reason] of [
    [{path:'room..temp'}, /field 2.*path/], [{unit:12}, /field 2.*unit/],
    [{label:' '}, /field 2.*label/], [{label:'${SAMPLE}'}, /field 2.*label/],
    [{provider:'inline'}, /field 2.*only/]
  ]) {
    assert.throws(() => mapMetrics({...recipe, fields:[valid, {...valid, ...invalid}]}, {}), reason);
  }
  assert.throws(() => mapMetrics({...recipe, version:['1.0.0']}, {}), /version/);
  assert.throws(() => mapMetrics({...recipe, fields:Array(13).fill(valid)}, {}), /1–12/);
  assert.throws(() => mapMetrics(null, {}), /recipe/);
});

test('connection tests validate output without disclosing raw values',async()=>{
  const result=await testPluginConnection([{id:'sample',getData:()=>({secret:'private'}),dataSchema:{type:'object',required:['metrics']}}],'sample');
  assert.equal(result.ok,false);
  assert.match(result.message,/schema/);
  assert.doesNotMatch(JSON.stringify(result),/private/);
});

test('cloud metrics use separate credentials and fixed read endpoints',async t=>{
  const config={channelId:'test',propertyId:'123',apiKey:'sample',analyticsToken:'a',spotifyToken:'b'};
  const values=[
    ['youtube','www.googleapis.com',{items:[{statistics:{viewCount:'0',hiddenSubscriberCount:true}}]},0],
    ['ga4','analyticsdata.googleapis.com',{rows:[{metricValues:[{value:'12'}]}]},12],
    ['spotify-state','api.spotify.com',{is_playing:false},0]
  ];
  for (const [provider,host,payload,expected] of values) {
    const stub=t.mock.method(globalThis,'fetch',async(url,options)=>{
      assert.equal(new URL(url).hostname,host);
      assert.equal(options.redirect,'error');
      assert.equal(options.headers.Authorization,provider==='youtube'?undefined:provider==='ga4'?'Bearer a':'Bearer b');
      return Response.json(payload);
    });
    const data=await createPlugin({config:{...config,provider}}).getData();
    assert.deepEqual(data.metrics.map(m=>m.value),[expected]);
    stub.mock.restore();
  }
  assert.throws(()=>createPlugin({config:{provider:'ga4',propertyId:'123',spotifyToken:'b'}}));
});

test('file metrics retain an opt-in stale value and recover, restricted browser routes stay closed',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'maker-test-'));
  const configPath=path.join(dir,'castboard.config.json');
  const config=JSON.parse(await fs.readFile('castboard.config.example.json'));
  config.plugins.sensor={type:'metrics',provider:'file-json',path:'sample.json',staleMs:30000};
  config.plugins.spotify.browserGrants=['data'];
  await fs.writeFile(configPath,JSON.stringify(config));
  const app=await createApp({configPath,env:{},logger:{error(){}}});
  t.after(async()=>{app.server.close();await app.dispose();await fs.rm(dir,{recursive:true});});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+app.server.address().port;
  const read=async value=>{
    await fs.writeFile(path.join(dir,'sample.json'),JSON.stringify({metrics:[{label:'temp',value}]}));
    return (await (await fetch(base+'/api/plugins/sensor/data')).json()).data;
  };
  assert.equal((await read(0)).metrics[0].value,0);
  assert.equal((await read('bad')).stale,true);
  assert.equal((await read(3)).metrics[0].value,3);
  assert.equal((await fetch(base+'/api/plugins/spotify/action',{method:'POST'})).status,403);
  const health=await (await fetch(base+'/api/admin/health')).json();
  assert.equal(health.sources.find(s=>s.id==='sensor').failure,null);
  assert.equal((await fetch(base+'/admin/inspector')).status,200);
});

test('SDM event file exposes only a press and time',async t=>{
  const configDir=await fs.mkdtemp(path.join(os.tmpdir(),'chime-'));
  t.after(()=>fs.rm(configDir,{recursive:true}));
  const plugin=createPlugin({config:{provider:'nest-chime',path:'last.json'},context:{configDir}});
  const file=path.join(configDir,'last.json');
  await fs.writeFile(file,'{}');
  await assert.rejects(plugin.getData(),/chime/);
  const event={timestamp:'2025-01-02T03:04:00Z',resourceUpdate:{events:{'sdm.devices.events.DoorbellChime.Chime':{eventId:'private-id'}}}};
  await fs.writeFile(file,JSON.stringify(event));
  const result=await plugin.getData();
  assert.match(result.metrics[0].label,/2025-01-02 03:04 UTC/);
  assert.doesNotMatch(JSON.stringify(result),/private-id/);
});
