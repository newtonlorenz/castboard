import {createPublicKey, verify} from 'node:crypto';
import {mapMetrics} from './recipes.js';

// Authenticate the exact bytes before parsing the catalog contents.
export function openCatalog(envelope, publicKey) {
  const key=createPublicKey(publicKey);
  const bytes=Buffer.from(envelope.payload,'base64');
  if (key.asymmetricKeyType!=='ed25519' || bytes.length>524288 ||
      !verify(null,bytes,key,Buffer.from(envelope.signature,'base64'))) throw new Error('Untrusted catalog signature');
  const catalog=JSON.parse(bytes.toString('utf8'));
  if (catalog.version!==1 || !Array.isArray(catalog.entries) || catalog.entries.length>200 ||
      new Set(catalog.entries.map(e=>e.id)).size!==catalog.entries.length) throw new Error('Invalid catalog');
  for(const entry of catalog.entries) {
    if (!/^[a-z][a-z0-9-]{0,62}$/.test(entry.id) || typeof entry.title!=='string' || entry.title.includes('${') || entry.title.length>100 || entry.permission!=='fixture-only') throw new Error('Unsupported catalog entry');
    mapMetrics(entry.recipe,entry.fixture);
  }
  return catalog.entries;
}
