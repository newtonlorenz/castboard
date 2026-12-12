import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/server.js';

const temp = await fs.mkdtemp(path.join(os.tmpdir(),'castboard-spotify-'));
const configPath = path.join(temp,'castboard.config.json');
await fs.copyFile(new URL('../examples/embedded/spotify.config.json',import.meta.url),configPath);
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
});
