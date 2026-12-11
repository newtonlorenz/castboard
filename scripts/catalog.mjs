import {readTextFile,fetchText} from '../src/core/providers.js';
import {openCatalog} from '../src/core/catalog.js';
import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const [operation='list',query='',folder]=process.argv.slice(2);
const root=fileURLToPath(new URL('../catalog/',import.meta.url));
const key=await readTextFile(path.join(root,'publisher.pub'));
const remote=process.env.CASTBOARD_CATALOG_URL;
let raw;
if (remote) {
  const url=new URL(remote);
  if (url.protocol!=='https:' || url.username || url.password) throw new Error('Use an HTTPS catalog');
  const result=await fetchText(url,{redirect:'error'});
  if (!result.response.ok) throw new Error('Catalog unavailable');
  raw=result.text;
} else raw=await readTextFile(path.join(root,'signed.json'));
const entries=openCatalog(JSON.parse(raw),key);
if (operation==='list') {
  for (const entry of entries.filter(e=>JSON.stringify([e.id,e.title,e.recipe.contract,e.permission]).toLowerCase().includes(query.toLowerCase()))) {
    console.log(entry.id,entry.title,entry.recipe.contract,entry.recipe.version,entry.permission);
  }
} else {
  const entry=entries.find(e=>e.id===query);
  if (!entry || !['preview','import'].includes(operation)) throw new Error('Use list, preview ID, or import ID DIRECTORY');
  console.log(JSON.stringify(entry,null,2));
  if (operation==='import') {
    if (!folder) throw new Error('Choose a new directory');
    await fs.mkdir(folder);
    for(const name of ['recipe','fixture']) await fs.writeFile(path.join(folder,name+'.json'),JSON.stringify(entry[name],null,2)+'\n',{flag:'wx'});
  }
}
