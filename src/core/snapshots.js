import fs from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {readTextFile} from './providers.js';

// Only opted-in normalized Metrics and Status Board rows are stored.
export function snapshots(dir, id, settings) {
  if (settings?.persistLastGood!==true || !settings.staleMs || !['metrics','status-board'].includes(settings.type || id)) return;
  const hash=createHash('sha256').update(JSON.stringify([id,settings])).digest('hex');
  const folder=path.join(dir,'.castboard-cache');
  const file=path.join(folder,hash+'.json');
  return {
    async save(value,success){
      const bytes=JSON.stringify({value,success,expires:success+settings.staleMs});
      if (Buffer.byteLength(bytes)>1048576) return;
      await fs.mkdir(folder,{recursive:true,mode:0o700});
      const tmp=file+'.'+randomUUID();
      await fs.writeFile(tmp,bytes,{flag:'wx',mode:0o600});
      await fs.rename(tmp,file);
    },
    async read(){
      const record=JSON.parse(await readTextFile(file));
      if (!Number.isSafeInteger(record.success) || record.success>Date.now() ||
          record.success+settings.staleMs<=Date.now()) return;
      return record;
    }
  };
}

export async function pruneSnapshots(dir) {
  const folder=path.join(dir,'.castboard-cache');
  const files=await fs.readdir(folder).catch(()=>[]);
  for (const name of files.filter(name=>/^[a-f0-9]{64}\.json$/.test(name))) {
    const file=path.join(folder,name);
    try {
      const record=JSON.parse(await readTextFile(file));
      if (record.expires<=Date.now()) await fs.unlink(file);
    } catch { /* Missing or unreadable cache entries must never block startup. */ }
  }
}
