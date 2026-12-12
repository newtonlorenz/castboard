import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/server.js';

const args = process.argv.slice(2);
if (args.length > 1 || (args.length && args[0] !== '--recovery')) {
  throw new Error('Try npm run demo:spotify or npm run demo:spotify -- --recovery');
}
const recovery = args[0] === '--recovery';
const temp = await fs.mkdtemp(path.join(os.tmpdir(),'castboard-spotify-'));
const configPath = path.join(temp,'castboard.config.json');
const sample = JSON.parse(await fs.readFile(new URL('../examples/embedded/spotify.config.json',import.meta.url),'utf8'));
if (recovery) sample.plugins.spotify.demoRecovery = true;
await fs.writeFile(configPath,JSON.stringify(sample));
const app = await createApp({configPath,env:{}});
async function close() {
  app.server.close();
  app.server.closeAllConnections();
  await app.dispose();
  await fs.rm(temp,{recursive:true,force:true});
}
process.once('SIGINT',close);
process.once('SIGTERM',close);
app.server.listen(0,'127.0.0.1',() => {
  console.log('Spotify touch demo http://127.0.0.1:' + app.server.address().port);
  console.log('Tap the Spotify tile. Sample playback stays on this computer and makes no sound.');
  if (recovery) console.log('Tap Check again twice to simulate signing in and finding the speaker. No account needed.');
  else console.log('Try a missing speaker with npm run demo:spotify -- --recovery');
});
