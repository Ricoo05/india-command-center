import {closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync, backup} from 'node:sqlite';
import {createVault, randomId, sameText, sha256} from './pilot-crypto.mjs';
import {CONTRACT, SCHEMA, openPilotStore} from './pilot-store.mjs';

export const DATABASE = 'pilot.sqlite', MANIFEST = 'manifest.json', UNFINISHED = 'RESTORE-INCOMPLETE';
const FORMAT = 'ruthless-pilot-backup';

function ready(dir) {
  if (existsSync(join(dir, UNFINISHED))) throw Error('A restore into this folder did not finish, so it cannot be used. Restore again into a new folder.');
  if (!existsSync(join(dir, DATABASE))) throw Error('There is no pilot database here. Run "npm run pilot:setup" first.');
}
export function openPilotFolder({dir, key, ...options}) {
  ready(dir);
  return openPilotStore({file:join(dir, DATABASE), key, ...options});
}
function sealed(vault, manifest) { const {seal, ...rest} = manifest; return vault.seal('manifest', rest); }
function writeSafely(file, value) {
  writeFileSync(file, value, {flag:'wx'});
  const handle = openSync(file, 'r+'); fsyncSync(handle); closeSync(handle);
}

// Patience is how long, in milliseconds, to wait for a turn while the pilot is saving.
export async function makeBackup({dir, key, to, now = () => Date.now(), patience = 30_000}) {
  ready(dir);
  const id = randomId('backup-'), madeAt = new Date(now()).toISOString(), first = !existsSync(to);
  const partial = join(to, `.partial-${id}`), copy = join(partial, DATABASE);
  mkdirSync(partial, {recursive:true});
  let manifest;
  const vault = createVault(key);
  try {
    // One step copies every page at once, so the copy is the database at a single moment.
    const source = new DatabaseSync(join(dir, DATABASE), {readOnly:true, timeout:patience});
    try { await backup(source, copy, {rate:1_000_000}); } finally { source.close(); }
    // The copy gets the full check, so the live pilot is never held up by it.
    let store = openPilotStore({file:copy, key, now});
    try { store.stripCredentials(); } finally { store.close(); }
    store = openPilotStore({file:copy, key, now});
    const {lastSeal, ...counts} = store.verify(); store.close();
    const bytes = readFileSync(copy);
    manifest = {format:FORMAT, formatVersion:1, id, madeAt, contract:CONTRACT, databaseVersion:SCHEMA, keyId:vault.keyId,
      file:{name:DATABASE, bytes:bytes.length, sha256:sha256(bytes)}, counts, lastEvent:{number:counts.events, seal:lastSeal}};
    manifest.seal = sealed(vault, manifest);
    writeSafely(join(partial, MANIFEST), JSON.stringify(manifest, null, 2) + '\n');
  } catch (error) {
    rmSync(partial, {recursive:true, force:true});
    if (first) try { rmdirSync(to); } catch { /* It holds something else. */ }
    throw error;
  } finally { vault.close(); }
  const folder = join(to, `pilot-${madeAt.replace(/:/g, '-').replace(/\.\d+Z/, 'Z')}-${id.slice(7)}`);
  renameSync(partial, folder);
  try {
    const store = openPilotStore({file:join(dir, DATABASE), key, now, checked:true, patience});
    try { store.backupMade(id); } finally { store.close(); }
  } catch { throw Error(`The backup is complete and checked, but the pilot was too busy to note it in the activity record: ${folder}`); }
  return {folder, manifest};
}

export async function restoreBackup({from, into, key, admin, now = () => Date.now(), passwordCost}) {
  const started = performance.now();
  if (existsSync(into) && readdirSync(into).length) throw Error('The target folder is not empty. Choose a new folder.');
  if (!existsSync(join(from, MANIFEST))) throw Error('This backup has no manifest, so it is incomplete.');
  mkdirSync(into, {recursive:true});
  writeSafely(join(into, UNFINISHED), 'This restore has not finished. Do not use this folder.\n');
  const vault = createVault(key);
  try {
    let manifest;
    try { manifest = JSON.parse(readFileSync(join(from, MANIFEST), 'utf8')); } catch { throw Error('The manifest cannot be read.'); }
    if (manifest?.format !== FORMAT || manifest.formatVersion !== 1 || manifest.databaseVersion !== SCHEMA || manifest.contract !== CONTRACT) throw Error('This backup is from an unsupported version.');
    if (manifest.keyId !== vault.keyId) throw Error('This is not the key that was used for the backup.');
    if (!sameText(manifest.seal, sealed(vault, manifest))) throw Error('The manifest was changed after the backup was made.');
    const target = join(into, DATABASE);
    if (!existsSync(join(from, DATABASE))) throw Error('The database file is missing from the backup.');
    copyFileSync(join(from, DATABASE), target);
    const bytes = readFileSync(target);
    if (bytes.length !== manifest.file.bytes || sha256(bytes) !== manifest.file.sha256) throw Error('The database file is not the one the manifest describes.');
    const store = openPilotStore({file:target, key, now, passwordCost});
    let password, people;
    try {
      const {lastSeal, ...counts} = store.verify();
      if (JSON.stringify(counts) !== JSON.stringify(manifest.counts)) throw Error('The number of records differs from the manifest.');
      if (lastSeal !== manifest.lastEvent.seal || counts.events !== manifest.lastEvent.number) throw Error('The activity record does not end where the manifest says.');
      password = await store.restored({backupId:manifest.id, madeAt:manifest.madeAt, admin});
      store.verify();
      people = store.accessList();
    } finally { store.close(); }
    rmSync(join(into, UNFINISHED));
    return {manifest, people, temporaryPassword:password, seconds:(performance.now() - started) / 1000};
  } finally { vault.close(); }
}
