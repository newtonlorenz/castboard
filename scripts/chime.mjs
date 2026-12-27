import {setTimeout as wait} from 'node:timers/promises';
import fs from 'node:fs/promises';
import path from 'node:path';
import {account} from '../src/core/oauth.js';
import {collectChimes} from '../src/core/chime.js';
import {writeConfigAtomic} from '../src/core/admin-config.js';

const [subscription,device,directory,consent]=process.argv.slice(2);
if (consent!=='--dedicated' || !directory) throw new Error('Use a dedicated subscription. See docs/MAKER.md');
const filename=path.resolve(directory,'last-chime.json');
const subscriber=account('pubsub');
async function save(event){
  try {
    const previous=JSON.parse(await fs.readFile(filename,'utf8'));
    if (Date.parse(previous.timestamp)>=Date.parse(event.timestamp)) return;
  } catch(error) { if (error.code!=='ENOENT') throw error; }
  await writeConfigAtomic(filename,event);
}
let delay=1000;
for (;;) {
  try {
    await collectChimes({subscription,device,save,token:await subscriber.access()});
    delay=1000;
  } catch {
    delay=Math.min(delay*2,60000);
    console.error('Subscription unavailable. Check authorization, subscription and output directory.');
  }
  await wait(delay);
}
