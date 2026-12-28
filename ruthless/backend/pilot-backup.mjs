import {closeSync, copyFileSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync, backup} from 'node:sqlite';
import {createVault, randomId, sameText, sha256} from './pilot-crypto.mjs';
import {CONTRACT, SCHEMA, openPilotStore} from './pilot-store.mjs';

export const DATABASE = 'pilot.sqlite', MANIFEST = 'manifest.json', UNFINISHED = 'RESTORE-INCOMPLETE';
const FORMAT = 'ruthless-pilot-backup', DAY = 86_400_000;

function ready(dir) {
  if (existsSync(join(dir, UNFINISHED))) throw Error('A restore into this folder did not finish, so it cannot be used. Restore again into a new folder.');
  if (!existsSync(join(dir, DATABASE))) throw Error('There is no pilot database here. Run "npm run pilot:setup" first.');
}
export function openPilotFolder({dir, key, ...options}) {
  ready(dir);
  return openPilotStore({file:join(dir, DATABASE), key, ...options});
}
function sealed(vault, manifest) { const {seal, ...rest} = manifest; return vault.seal('manifest', rest); }
function matchesManifest(file, manifest) {
  const bytes = readFileSync(file);
  return bytes.length === manifest.file.bytes && sha256(bytes) === manifest.file.sha256;
}
function writeSafely(file, value) {
  writeFileSync(file, value, {flag:'wx'});
  const handle = openSync(file, 'r+'); fsyncSync(handle); closeSync(handle);
}

// One step copies every page at once, so the copy is the database at a single moment.
async function copyDatabase(dir, target, timeout) {
  const source = new DatabaseSync(join(dir, DATABASE), {readOnly:true, timeout});
  try { await backup(source, target, {rate:1_000_000}); } finally { source.close(); }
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
    await copyDatabase(dir, copy, patience);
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
    if (!matchesManifest(target, manifest)) throw Error('The database file is not the one the manifest describes.');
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

// Write the whole pilot into a new folder under a new key. The old folder and key are only read.
export async function changeKey({dir, key, into, newKey, admin, now = () => Date.now(), patience = 30_000, passwordCost}) {
  ready(dir);
  if (existsSync(into) && readdirSync(into).length) throw Error('The target folder is not empty. Choose a new folder.');
  mkdirSync(into, {recursive:true});
  writeSafely(join(into, UNFINISHED), 'This key change has not finished. Do not use this folder.\n');
  const target = join(into, DATABASE);
  await copyDatabase(dir, target, patience);
  let store = openPilotStore({file:target, key, now, passwordCost}), before, password;
  try { before = store.verify(); password = await store.changeKey(newKey, admin); } finally { store.close(); }
  // Nothing readable under the old key may stay behind in unused pages.
  const db = new DatabaseSync(target); try { db.exec('PRAGMA secure_delete=ON; VACUUM'); } finally { db.close(); }
  store = openPilotStore({file:target, key:newKey, now});
  let counts, people;
  try { counts = store.verify(); people = store.accessList(); } finally { store.close(); }
  for (const name of ['people', 'cases', 'revisions', 'submissions', 'reviews']) if (counts[name] !== before[name]) throw Error('The number of records changed.');
  // Anything saved in the old folder meanwhile would be lost without a word.
  store = openPilotStore({file:join(dir, DATABASE), key, now, checked:true, patience});
  try { if (store.entry(before.events + 1)) throw Error('The pilot was used during the key change. Stop it and start again with a new folder.'); } finally { store.close(); }
  rmSync(join(into, UNFINISHED));
  return {counts, people, temporaryPassword:password, oldEnd:{number:before.events, seal:before.lastSeal}};
}

// Compare the pilot with entries that were kept somewhere else. A record swapped for an older one cannot pass this.
export function checkRecord({dir, key, kept = [], now}) {
  const store = openPilotFolder({dir, key, ...(now ? {now} : {})});
  try {
    const {lastSeal, ...counts} = store.verify(), wrong = [];
    for (const item of kept) {
      const found = store.entry(item.seq);
      // A key change seals every entry again. Entries noted under an older key are compared by their facts.
      const names = item.key && found && item.key !== found.key ? ['at', 'action', 'person', 'case', 'revision'] : Object.keys(item).filter(name => name !== 'store');
      if (!found) wrong.push(`Entry ${item.seq} is missing.`);
      else if (item.store && item.store !== store.storeId) wrong.push(`Entry ${item.seq} belongs to another pilot.`);
      else if (names.some(name => found[name] !== item[name])) wrong.push(`Entry ${item.seq} is not the one that was noted.`);
    }
    return {counts, lastEvent:{number:counts.events, seal:lastSeal}, checked:kept.length, wrong};
  } finally { store.close(); }
}

// ---- Keeping and deleting. Nothing is deleted without a rule the agency approved and the code of the list it was shown.
const RULE = ['approvedBy', 'approvedOn', 'closedCasesDays', 'backupsDays', 'newestBackupsKept', 'holds'];
export function readRule(value) {
  const wrong = [], given = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const days = (name, low) => { if (!Number.isInteger(given[name]) || given[name] < low || given[name] > 36_500) wrong.push(`${name}: a whole number, ${low} or more`); };
  if (typeof given.approvedBy !== 'string' || !given.approvedBy.trim() || given.approvedBy.length > 80 || /[\0-\x1f\x7f]/.test(given.approvedBy)) wrong.push('approvedBy: who approved this rule');
  if (typeof given.approvedOn !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(given.approvedOn) || !Number.isFinite(Date.parse(given.approvedOn)) || new Date(given.approvedOn).toISOString().slice(0, 10) !== given.approvedOn) wrong.push('approvedOn: the date it was approved, as YYYY-MM-DD');
  days('closedCasesDays', 1); days('backupsDays', 1); days('newestBackupsKept', 1);
  if (!Array.isArray(given.holds) || given.holds.some(id => typeof id !== 'string')) wrong.push('holds: a list of case IDs that must not be deleted, or []');
  for (const name of Object.keys(given)) if (!RULE.includes(name)) wrong.push(`${name}: not a known setting`);
  if (wrong.length) throw Error(`The retention rule is not complete:\n  ${wrong.join('\n  ')}`);
  return given;
}
function belongsToPilot(file, storeId) {
  // Existing manifests identify the key. The verified database identifies the pilot.
  const db = new DatabaseSync(file, {readOnly:true});
  try { return db.prepare("SELECT value FROM meta WHERE key='id'").get()?.value === storeId; }
  finally { db.close(); }
}
function listBackups(vault, folder, storeId) {
  const found = [], other = [];
  for (const name of folder && existsSync(folder) ? readdirSync(folder).sort() : []) {
    const dir = join(folder, name);
    const files = lstatSync(dir).isDirectory() ? readdirSync(dir, {withFileTypes:true}) : [];
    if (files.length !== 2 || !files.every(file => file.isFile() && [MANIFEST, DATABASE].includes(file.name))) {
      other.push(name);
      continue;
    }
    let manifest;
    try { manifest = JSON.parse(readFileSync(join(dir, MANIFEST), 'utf8')); } catch { /* Incomplete manifest. */ }
    // Only an intact copy can count towards the number the owner asked to keep.
    const file = join(dir, DATABASE);
    const ours = manifest?.format === FORMAT && manifest.keyId === vault.keyId && sameText(manifest.seal, sealed(vault, manifest)) &&
      matchesManifest(file, manifest) && belongsToPilot(file, storeId);
    if (ours) found.push({name, id:manifest.id, madeAt:manifest.madeAt}); else other.push(name);
  }
  return {found:found.sort((a, b) => a.madeAt < b.madeAt ? 1 : -1), other};
}
// Without a rule this only says what is kept. With one it also lists what the rule would delete.
export function planRetention({dir, key, backups, rule, now = () => Date.now()}) {
  const at = now(), vault = createVault(key), store = openPilotFolder({dir, key, now});
  try {
    const {found, other} = listBackups(vault, backups, store.storeId), {events} = store.verify(), kept = {cases:store.caseCounts(), events, backups:found, other};
    if (!rule) return {kept};
    readRule(rule);
    const unknown = rule.holds.filter(id => !store.hasCase(id));
    if (unknown.length) throw Error(`The retention rule holds a case that is not here: ${unknown.join(', ')}`);
    const before = at - rule.closedCasesDays * DAY, cases = store.closedCases(before).filter(item => !rule.holds.includes(item.id));
    const old = found.slice(rule.newestBackupsKept).filter(item => Date.parse(item.madeAt) < at - rule.backupsDays * DAY);
    const targets = old.map(item => [item.id, realpathSync(join(backups, item.name))]);
    const code = sha256(JSON.stringify([store.storeId, RULE.map(name => rule[name]), cases.map(item => [item.id, item.version]), targets])).slice(0, 12);
    return {kept, cases, backups:old, before, code};
  } finally { store.close(); vault.close(); }
}
export function applyRetention({dir, key, backups, rule, code, now = () => Date.now(), patience = 30_000}) {
  const plan = planRetention({dir, key, backups, rule:readRule(rule), now});
  if (!code || code !== plan.code) throw Error('This is not the code of the current list, so nothing was deleted. Look at the list again.');
  if (plan.cases.length) {
    const store = openPilotStore({file:join(dir, DATABASE), key, now, checked:true, patience});
    try { store.deleteCases(plan.cases, plan.before, rule); store.verify(); } finally { store.close(); }
  }
  for (const {name} of plan.backups) {
    // The manifest goes first, so a deletion that is cut short leaves something restore refuses.
    rmSync(join(backups, name, MANIFEST));
    rmSync(join(backups, name, DATABASE));
    rmdirSync(join(backups, name));
  }
  return plan;
}
