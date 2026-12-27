import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {mapMetrics, validateMetricsRecipe, inlineMetrics} from '../src/core/recipes.js';
import {readTextFile} from '../src/core/providers.js';
import {writeConfigAtomic} from '../src/core/admin-config.js';
import {createNativeScenes} from '../src/core/native-scene.js';
import {createApp} from '../src/server.js';
import {roomSample, sampleName, maxAgeMs} from './room-sample.mjs';

const root = fileURLToPath(new URL('../',import.meta.url));
const reference = path.join(root,'examples/connectors/room-temperature');
const [command, ...args] = process.argv.slice(2);
const scenario = args[0] === '--state';
if (args.includes('--state') && (!scenario || !['simulate','preview','demo'].includes(command) || args.length !== 2 ||
    !['fresh','stale','unknown','missing'].includes(args[1]))) {
  throw new Error('Use --state fresh, stale, unknown or missing with the built-in room sample only.');
}
const [folder, input, transformFile] = scenario ? [] : args;
const directory = path.resolve(folder || reference);
const read = async (file, label = 'Input') => {
  const text = await readTextFile(file);
  try { return JSON.parse(text); }
  catch { throw new Error(label + ' contains invalid JSON. Check commas, quotes and brackets.'); }
};

if (command === 'create-connector') {
  if (!folder) throw new Error('Supply a new directory name');
  await fs.mkdir(directory);
  for (const name of ['recipe.json','fixture.json']) await fs.copyFile(path.join(reference,name),path.join(directory,name),fs.constants.COPYFILE_EXCL);
  console.log('Edit recipe.json and fixture.json in',directory);
} else {
  const recipe = await read(path.join(directory,'recipe.json'), 'recipe.json');
  const live = command === 'demo' && Boolean(input) && !transformFile;
  // A file producer may come online after the display. Let the polling
  // provider perform the first read just like every subsequent one.
  let payload, data;
  if (live) validateMetricsRecipe(recipe);
  else {
    payload = await read(input || path.join(directory,'fixture.json'));
    data = mapMetrics(recipe, payload);
  }
  if (transformFile) {
    const {transform}=await import('../src/core/transform.js');
    const file=await fs.open(transformFile);
    const bytes=Buffer.alloc(32769);
    try {
      const {bytesRead}=await file.read(bytes);
      const values=await transform(bytes.subarray(0,bytesRead),data.metrics.map(row=>row.value));
      values.forEach((value,i)=>{data.metrics[i].value=value;});
    } finally {await file.close();}
  }
  if (command === 'check-connector') console.log(JSON.stringify(data,null,2));
  else if (command === 'refresh-connector') {
    if (!folder || !input) throw new Error('Supply a recipe directory and input JSON file');
    const target = path.join(directory,'metrics.json');
    if (path.resolve(input) === target) throw new Error('Choose a separate input file');
    // A conversion is not a new sensor observation.
    const {updatedAt} = payload;
    if (updatedAt != null && (typeof updatedAt !== 'string' || updatedAt.length > 100 || !Number.isFinite(Date.parse(updatedAt)))) {
      throw new Error('Use a valid timestamp for updatedAt or omit it.');
    }
    await writeConfigAtomic(target, {...data, updatedAt:updatedAt ?? undefined, refreshedAt:new Date().toISOString()});
    console.log('Select Metrics → Local file (JSON) and use',target);
  } else if (['demo','preview','simulate'].includes(command)) {
    const temp = await fs.mkdtemp(path.join(os.tmpdir(),'castboard-preview-'));
    const configPath = path.join(temp,'castboard.config.json');
    const config = await read(path.join(root,'examples/ambient/castboard.config.json'));
    const sample = !folder ? await roomSample(temp, payload.room.temperature, scenario ? args[1] : 'fresh') : null;
    if (sample) {
      config.plugins.readings = {type:'metrics', provider:'file-json', path:sampleName, recipe, enabled:true, refreshSeconds:15, maxAgeMs};
    } else config.plugins.readings = live
      ? {type:'metrics',provider:'file-json',path:path.resolve(input),recipe,enabled:true,refreshSeconds:15}
      : {type:'metrics',provider:'inline',metrics:inlineMetrics(data.metrics),enabled:true,refreshSeconds:15};
    config.plugins.clock = {type:'clock', enabled:true, title:'Time', location:'UTC', timeZone:'UTC'};
    for (const [id,width,height] of [['office',1920,1080],['kitchen',1024,600],['small',320,240],['paper',400,300],['tiny',200,200]]) {
      const wide = id === 'office' || id === 'kitchen';
      const inset = wide ? (id === 'office' ? 24 : 14) : 2;
      const panels = [{
        id:'sensor', plugin:'readings', position:{column:1,row:1,width:wide ? 3 : 1,height:1},
        options:{
          title:'Readings', autoRotate:false, refreshSeconds:15, largeReadings:true,
          // A one-bit still frame has no way to activate a Next button.
          pageSize:['small','tiny'].includes(id) ? 1 : 2, showControls:!['paper','tiny'].includes(id)
        }
      }];
      if (wide) panels.push({id:'time', plugin:'clock', position:{column:4,row:1,width:2,height:1}});
      config.screens[id] = {
        title:id, path:'/screens/'+id, type:'grid', viewport:{width,height},
        layout:{columns:wide ? 5 : 1, rows:1, padding:inset, gap:inset}, panels,
        ...(wide ? {appearance:{panelPadding:inset * 2, fontScale:id === 'office' ? 160 : 120}} : {})
      };
    }
    config.screens.paper.appearance = {background:'#ffffff',panelBackground:'#ffffff',textColor:'#000000',mutedColor:'#000000',accent:'#000000',borderColor:'#000000'};
    config.screens.tiny.appearance = {...config.screens.paper.appearance, radius:0, borderWidth:0, shadow:'none'};
    config.screens.tiny.title = 'Tiny e-ink';
    await writeConfigAtomic(configPath,config);
    const app = await createApp({
      configPath, env:{},
      makerSample:command === 'demo' ? sample : null,
      makerFileHints:command === 'demo' && Boolean(sample || live)
    });
    const scenes = createNativeScenes({getConfig:()=>app.config,getPlugin:id=>app.plugins.find(p=>p.id===id),
      getScreenType:id=>app.screenTypes.find(t=>t.id===id),read:id=>app.plugins.find(p=>p.id===id).getData()});
    const scene = await scenes.scene('preview',{screenId:'small',width:320,height:240,refreshMs:30000,touch:false});
    if (command !== 'demo') console.log('Native 320 × 240',JSON.stringify(scene.panels));
    scenes.dispose();
    if (command==='simulate') {
      const {simulate}=await import('../services/frame-renderer/simulate.js');
      await simulate(app,path.join(temp,'renders'),scene);
      console.log('Simulator output',path.join(temp,'renders'));
    }
    if (command!=='demo') {
      await app.dispose();
      await fs.unlink(configPath);
      if (sample) await fs.unlink(path.join(temp,sampleName));
      if (command==='preview') await fs.rmdir(temp);
    }
    else {
      app.server.listen(0,'127.0.0.1',()=>{
        const base = 'http://127.0.0.1:'+app.server.address().port;
        if (sample) {
          console.log('Start here', base+'/admin/maker');
          console.log('Change the room temperature and compare Desktop, Kitchen and Tiny e-ink.');
          console.log('Temporary sample',path.join(temp,sampleName));
          console.log('Keep this file beside the config if you copy the gallery.');
        }
        if (live) {
          console.log('Reading JSON every 15 seconds from',path.resolve(input));
          if (scene.panels[0].state === 'unavailable') {
            console.log('Waiting for valid input. Fix the file while the gallery runs.');
          }
        }
        if (live || sample) console.log('Diagnostics',base+'/admin/inspector');
        console.log('Gallery',base,'\nEdit readings in',base+'/admin/plugins?plugin=readings');
        for (const id of ['office','kitchen','small','paper','tiny']) console.log(id,base+'/screens/'+id);
        console.log('Save a copy of this temporary config to keep edits:',configPath);
      });
    }
  } else throw new Error('Unknown maker command');
}
