import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {mapMetrics} from '../src/core/recipes.js';
import {readTextFile} from '../src/core/providers.js';
import {writeConfigAtomic} from '../src/core/admin-config.js';
import {createNativeScenes} from '../src/core/native-scene.js';
import {createApp} from '../src/server.js';

const root = fileURLToPath(new URL('../',import.meta.url));
const reference = path.join(root,'examples/connectors/room-temperature');
const [command, folder, input, transformFile] = process.argv.slice(2);
const directory = path.resolve(folder || reference);
const read = async file => JSON.parse(await readTextFile(file));

if (command === 'create-connector') {
  if (!folder) throw new Error('Supply a new directory name');
  await fs.mkdir(directory);
  for (const name of ['recipe.json','fixture.json']) await fs.copyFile(path.join(reference,name),path.join(directory,name),fs.constants.COPYFILE_EXCL);
  console.log('Edit recipe.json and fixture.json in',directory);
} else {
  const recipe = await read(path.join(directory,'recipe.json'));
  const data = mapMetrics(recipe,await read(input || path.join(directory,'fixture.json')));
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
    await writeConfigAtomic(target,{...data,updatedAt:new Date().toISOString()});
    console.log('Select Metrics → Local file (JSON) and use',target);
  } else if (['demo','preview','simulate'].includes(command)) {
    const temp = await fs.mkdtemp(path.join(os.tmpdir(),'castboard-preview-'));
    const configPath = path.join(temp,'castboard.config.json');
    const config = await read(path.join(root,'examples/ambient/castboard.config.json'));
    const live = command==='demo' && input && !transformFile;
    config.plugins.readings = live
      ? {type:'metrics',provider:'file-json',path:path.resolve(input),recipe,enabled:true,refreshSeconds:15}
      : {type:'metrics',provider:'inline',metrics:data.metrics,enabled:true,refreshSeconds:15};
    for (const [id,width,height] of [['office',1920,1080],['kitchen',1024,600],['small',320,240],['paper',400,300]]) {
      const panels = [{id:'sensor',plugin:'readings',position:{column:1,row:1,width:1,height:1},options:{title:'Room',autoRotate:false,refreshSeconds:15}}];
      if (id==='office'||id==='kitchen') panels.push({id:'time',plugin:'ambient-clock',position:{column:id==='office'?2:1,row:id==='office'?1:2,width:1,height:1}});
      config.screens[id]={title:id,path:'/screens/'+id,type:'grid',viewport:{width,height},layout:{columns:id==='office'?2:1,rows:id==='kitchen'?2:1,padding:2,gap:2},panels};
    }
    config.screens.paper.appearance = {background:'#ffffff',panelBackground:'#ffffff',textColor:'#000000',mutedColor:'#000000',accent:'#000000',borderColor:'#000000'};
    await writeConfigAtomic(configPath,config);
    const app = await createApp({configPath,env:{}});
    const scenes = createNativeScenes({getConfig:()=>app.config,getPlugin:id=>app.plugins.find(p=>p.id===id),
      getScreenType:id=>app.screenTypes.find(t=>t.id===id),read:id=>app.plugins.find(p=>p.id===id).getData()});
    const scene = await scenes.scene('preview',{screenId:'small',width:320,height:240,refreshMs:30000,touch:false});
    console.log('Native 320 × 240',JSON.stringify(scene.panels));
    scenes.dispose();
    if (command==='simulate') {
      const {simulate}=await import('../services/frame-renderer/simulate.js');
      await simulate(app,path.join(temp,'renders'),scene);
      console.log('Simulator output',path.join(temp,'renders'));
    }
    if (command!=='demo') {
      await app.dispose();
      await fs.unlink(configPath);
      if (command==='preview') await fs.rmdir(temp);
    }
    else {
      app.server.listen(0,'127.0.0.1',()=>{
        const base = 'http://127.0.0.1:'+app.server.address().port;
        if (live) console.log('Reading JSON every 15 seconds from',path.resolve(input));
        console.log('Gallery',base,'\nEdit readings in',base+'/admin/plugins?plugin=readings');
        for (const id of ['office','kitchen','small','paper']) console.log(id,base+'/screens/'+id);
        console.log('Save a copy of this temporary config to keep edits:',configPath);
      });
    }
  } else throw new Error('Unknown maker command');
}
