// Release helper. The private key stays outside the checkout.
import fs from 'node:fs/promises';
import {createPrivateKey,createPublicKey,sign} from 'node:crypto';
import {openCatalog} from '../src/core/catalog.js';
const key=createPrivateKey(await fs.readFile(process.argv[2]));
const pub=createPublicKey(key).export({format:'pem',type:'spki'});
const data=await fs.readFile('catalog/recipes.json');
const envelope={payload:data.toString('base64'),signature:sign(null,data,key).toString('base64')};
openCatalog(envelope,pub);
await fs.writeFile('catalog/signed.json',JSON.stringify(envelope)+'\n');
await fs.writeFile('catalog/publisher.pub',pub);
