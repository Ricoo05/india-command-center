// Commands for the agency pilot. It runs apart from the desktop app.
//   npm run pilot:setup -- --admin <username> --name "<full name>"
//   npm run pilot [-- --no-ray]
//   npm run pilot:backup -- --to <folder>
//   npm run pilot:restore -- --from <backup> --into <new folder> --admin <username>
//   npm run pilot:check-record [-- --log <file>] [-- --entry <number> --seal <seal>]
//   npm run pilot:reset-admin -- --admin <username>
//   npm run pilot:change-key -- --into <new folder> --new-key <new key file> --admin <username>
//   npm run pilot:retention [-- --backups <folder>] [--rule <file>] [--delete <code>]
// A pilot for an agency, on an approved server:
//   npm run pilot:setup -- --agency
//   npm run pilot:host -- --config <file>
// RUTHLESS_PILOT_DIR and RUTHLESS_PILOT_KEY_FILE choose other places for the data and the key.
// RUTHLESS_PILOT_PORT and RUTHLESS_PILOT_RAY_PORT choose other local ports.
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, join, relative, resolve, isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {DATABASE, applyRetention, changeKey, checkRecord, makeBackup, openPilotFolder, planRetention, restoreBackup} from '../backend/pilot-backup.mjs';
import {openToAll, readHostedConfig} from '../backend/pilot-config.mjs';
import {createAgencySignIn} from '../backend/pilot-identity.mjs';
import {createPilotServer} from '../backend/pilot-http.mjs';
import {createPilotAssets} from '../backend/pilot-static.mjs';
import {TEMPORARY_HOURS, openPilotStore} from '../backend/pilot-store.mjs';
import {feedReply, fetchRayFeed} from '../collection/ray-feed.mjs';

const home = join(homedir(), 'india-command-pilot'), here = process.env.INIT_CWD ?? process.cwd();
const place = value => resolve(here, value);
const dir = place(process.env.RUTHLESS_PILOT_DIR ?? join(home, 'data')), keyFile = place(process.env.RUTHLESS_PILOT_KEY_FILE ?? join(home, 'pilot.key'));
const inside = (child, parent) => { const path = relative(parent, child); return !path || !path.startsWith('..') && !isAbsolute(path); };
const stop = text => { throw Object.assign(Error(text), {expected:true}); };
const need = (options, name) => options[name] ? options[name] : stop(`Add --${name}. See the top of ruthless/scripts/pilot.mjs.`);
function port(name, fallback) {
  const value = Number(process.env[name] ?? fallback);
  return Number.isInteger(value) && value >= 1024 && value <= 65535 ? value : stop(`${name} must be a port from 1024 to 65535.`);
}
function readKey(file = keyFile) {
  if (!existsSync(file)) stop(`The key file is missing: ${file}`);
  const value = readFileSync(file, 'utf8').trim();
  return /^[a-f0-9]{64}$/.test(value) ? Buffer.from(value, 'hex') : stop('The key file is damaged.');
}
const keepApart = (folder, what, file = keyFile) => { if (inside(file, folder)) stop(`Keep the key file outside the ${what}.`); };
const newKey = file => writeFileSync(file, randomBytes(32).toString('hex') + '\n', {flag:'wx', mode:0o600});
const readJson = (name, file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return stop(`--${name} is missing or is not valid JSON: ${file}`); } };
const printAccess = people => { for (const person of people) console.log(`  ${person.username} (${person.role}) ${person.active ? 'on' : 'off'}${person.cases.map(item => `\n      ${item.id}  ${item.title}`).join('')}`); };

const commands = {
  async setup(options) {
    const [username, name] = options.agency ? [] : [need(options, 'admin'), need(options, 'name')];
    keepApart(dir, 'data folder');
    if (existsSync(join(dir, DATABASE))) stop(`There is already a pilot in ${dir}`);
    mkdirSync(dir, {recursive:true}); mkdirSync(dirname(keyFile), {recursive:true});
    if (!existsSync(keyFile)) newKey(keyFile);
    const store = openPilotStore({file:join(dir, DATABASE), key:readKey(), create:true});
    try {
      if (options.agency) return console.log(`The agency pilot is ready. It has no accounts yet: each one is made at the person's first agency sign-in.\n  Data:  ${dir}\n  Key:   ${keyFile}\n
Copy the key somewhere safe and separate. Without it, the data and every backup are unreadable.\nStart it with "npm run pilot:host -- --config <file>".`);
      const {person, temporaryPassword} = await store.createFirstAdmin({username, name});
      console.log(`The pilot is ready.\n  Data:  ${dir}\n  Key:   ${keyFile}\n\nCopy the key somewhere safe and separate. Without it, the data and every backup are unreadable.\n
First admin: ${person.username}\nTemporary password, shown once: ${temporaryPassword}\nIt works for ${TEMPORARY_HOURS} hours.\n\nStart the pilot with "npm run pilot".`);
    } finally { store.close(); }
  },
  async start(options) {
    const own = port('RUTHLESS_PILOT_PORT', 4291), ray = port('RUTHLESS_PILOT_RAY_PORT', 4273);
    if (own === ray) stop('The pilot and its Ray need different ports.');
    const store = openPilotFolder({dir, key:readKey()});
    const server = createPilotServer({store, serveAssets:createPilotAssets(), readFeed:async () => feedReply(await fetchRayFeed(ray), ray)});
    let child, stopping = false;
    const end = () => { if (stopping) return; stopping = true; child?.kill(); server.close(); server.closeAllConnections(); store.close(); process.exit(); };
    process.on('SIGINT', end); process.on('SIGTERM', end); process.on('disconnect', end);
    server.on('error', error => { console.error(error.code === 'EADDRINUSE' ? `Port ${own} is already in use. Close that program or set RUTHLESS_PILOT_PORT.` : 'The pilot server could not start.'); process.exitCode = 1; end(); });
    server.listen(own, '127.0.0.1', () => console.log(`The pilot is running at http://pilot.localhost:${own}/pilot/\nPress Ctrl+C to stop it.`));
    const folder = fileURLToPath(new URL('../../ray/', import.meta.url));
    if (options['no-ray']) return;
    if (!existsSync(folder + 'node_modules') || !existsSync(folder + 'dist/index.html')) return console.log('Ray is not set up here, so reports can only be added from a file. Run "npm run setup" to add it.');
    // This Ray has its own port and its own database. OpenAI stays off.
    const data = join(dirname(dir), 'ray'); mkdirSync(data, {recursive:true});
    const follow = 'data:text/javascript,process.on("disconnect",()=>process.exit())';
    child = spawn(process.execPath, ['--import', follow, '--import', 'tsx', 'server/index.ts'], {cwd:folder, windowsHide:true, stdio:['ignore', 'inherit', 'inherit', 'ipc'],
      env:{...process.env, PORT:String(ray), RAY_FEED_PORT:String(ray), RUTHLESS_PILOT_PORT:String(own), OMNIS_DATABASE_PATH:join(data, 'omnis.sqlite'), OPENAI_API_KEY:''}});
    child.on('exit', () => { if (!stopping) console.log('Ray stopped. The pilot still works, and reports can be added from a file.'); });
  },
  async host(options) {
    const config = readHostedConfig(place(need(options, 'config'))), {listen, origin, rayPort} = config;
    if (openToAll(keyFile)) stop('Other accounts on this server can open the key file. Remove their access.');
    keepApart(dir, 'data folder');
    // One line for each activity entry, without names. Send these to a log the pilot server cannot change.
    const store = openPilotFolder({dir, key:readKey(), agency:true, ...config.session, onActivity:entry => console.log(JSON.stringify({log:'pilot-activity', store:store.storeId, ...entry}))});
    const server = createPilotServer({store, serveAssets:createPilotAssets(), readFeed:async () => rayPort ? feedReply(await fetchRayFeed(rayPort), rayPort) : stop('No Ray is connected.'),
      agency:{origin, signIn:createAgencySignIn({origin, ...config.signIn}), tls:listen.cert && {cert:listen.cert, key:listen.key}}});
    let stopping = false;
    const end = () => { if (stopping) return; stopping = true; server.close(); server.closeAllConnections(); store.close(); process.exit(); };
    process.on('SIGINT', end); process.on('SIGTERM', end); process.on('disconnect', end);
    server.on('error', error => { console.error(`The pilot server could not start: ${error.code}`); process.exitCode = 1; end(); });
    server.listen(listen.port, listen.host, () => console.log(`The agency pilot is running for ${origin}/pilot/ on ${listen.host}:${listen.port}${listen.cert ? '' : ', behind a proxy on this computer'}.`));
  },
  async 'check-record'(options) {
    const kept = [];
    if (options.log) for (const line of readFileSync(place(options.log), 'utf8').split(/\r?\n/)) {
      // A log service may wrap the line or mix in others.
      const start = line.indexOf('{"log":"pilot-activity"'); if (start < 0) continue;
      let item; try { item = JSON.parse(line.slice(start, line.lastIndexOf('}') + 1)); } catch { stop('A line in the log is cut short.'); }
      delete item.log; kept.push(item);
    }
    if (options.log && !kept.length) stop('The log holds no activity entries.');
    if (!options.entry !== !options.seal) stop('Give both --entry and --seal.');
    if (options.entry) kept.push({seq:Number(options.entry), seal:options.seal});
    const {counts, lastEvent, checked, wrong} = checkRecord({dir, key:readKey(), kept});
    console.log(`Every check inside the database passed.\n  ${counts.cases} cases, ${counts.revisions} revisions, ${counts.reviews} reviews, ${counts.people} accounts, ${counts.events} activity entries\n  Last entry ${lastEvent.number}: ${lastEvent.seal}`);
    if (wrong.length) stop(`\nThe record does not match what was kept elsewhere. It may have been replaced by an older copy.\n  ${wrong.slice(0, 20).join('\n  ')}${wrong.length > 20 ? `\n  and ${wrong.length - 20} more` : ''}`);
    console.log(checked ? `All ${checked} entries kept elsewhere match.` : 'Nothing kept elsewhere was given, so this cannot show whether an older copy was put in place. Use --log, or --entry with --seal.');
  },
  async 'reset-admin'(options) {
    const admin = need(options, 'admin'), store = openPilotFolder({dir, key:readKey()});
    try { console.log(`Temporary password for ${admin}, shown once: ${await store.resetAdmin(admin)}\nIt works for ${TEMPORARY_HOURS} hours. Their other sessions ended.`); } finally { store.close(); }
  },
  async 'change-key'(options) {
    const into = place(need(options, 'into')), file = place(need(options, 'new-key')), admin = need(options, 'admin');
    if (inside(into, dir) || inside(dir, into)) stop('Choose a folder outside the data folder.');
    keepApart(into, 'data folder', file); keepApart(dir, 'data folder', file);
    if (existsSync(file)) stop(`There is already a file here: ${file}`);
    const key = readKey(); mkdirSync(dirname(file), {recursive:true}); newKey(file);
    let done; try { done = await changeKey({dir, key, into, newKey:readKey(file), admin}); } catch (error) { rmSync(file); throw error; }
    const {counts, people, temporaryPassword, oldEnd} = done;
    console.log(`The new folder is ready, and every check passed.\n  Data:  ${into}\n  Key:   ${file}\n  ${counts.cases} cases, ${counts.revisions} revisions, ${counts.reviews} reviews, ${counts.people} accounts, ${counts.events} activity entries\n  Last entry under the old key, ${oldEnd.number}: ${oldEnd.seal}\n
Access stayed the same, but every password has to be set again. Ask ${admin} to reset each one:`);
    printAccess(people);
    console.log(`\nTemporary password for ${admin}, shown once: ${temporaryPassword}\nIt works for ${TEMPORARY_HOURS} hours. A hosted pilot does not need passwords.\n
Keep the pilot stopped until RUTHLESS_PILOT_DIR and RUTHLESS_PILOT_KEY_FILE name the new folder and key. Then make a new backup.\nThe old key still opens the old folder and every older backup. Destroy it only after they are gone.`);
  },
  async retention(options) {
    const backups = options.backups && place(options.backups), key = readKey();
    if (backups && !existsSync(backups)) stop(`There is no backup folder here: ${backups}`);
    if (!options.rule) {
      if (options.delete) stop('Add --rule. Nothing can be deleted without an approved rule.');
      const {kept} = planRetention({dir, key, backups});
      console.log(`Kept now, and nothing is deleted:\n${kept.cases.map(row => `  ${row.count} cases ${row.state}, the oldest last changed ${row.oldest}`).join('\n') || '  No cases'}\n  ${kept.events} activity entries, which are never deleted\n  ${backups ? `${kept.backups.length} backups in ${backups}` : 'Add --backups <folder> to count the backups'}
Not counted: downloaded briefs, other copies of backups, and logs kept elsewhere.\n\nTo list what a rule would delete, add --rule <file>. The file needs: approvedBy, approvedOn, closedCasesDays, backupsDays, newestBackupsKept, holds.`);
      return;
    }
    const rule = readJson('rule', place(options.rule));
    if (options.delete) {
      const done = applyRetention({dir, key, backups, rule, code:options.delete});
      return console.log(`Deleted ${done.cases.length} closed cases and ${done.backups.length} backups. The activity record keeps an entry for each case.\nBackups made before now, and downloaded briefs, may still hold the deleted cases.`);
    }
    const plan = planRetention({dir, key, backups, rule});
    console.log(`This is only a list. Nothing was deleted.\n\nClosed cases that would be deleted for good: ${plan.cases.length}${plan.cases.map(item => `\n  ${item.id}  closed ${item.closed}  ${item.title}`).join('')}
\nBackups that would be deleted for good: ${plan.backups.length}${backups ? '' : ' (no --backups folder was given)'}${plan.backups.map(item => `\n  ${item.name}`).join('')}${plan.kept.other.length ? `\n\nLeft alone because these could not be verified as intact backups of this pilot with this key:${plan.kept.other.map(name => `\n  ${name}`).join('')}` : ''}
\nTo delete exactly this list, repeat the command with --delete ${plan.code}`);
  },
  async backup(options) {
    const to = place(need(options, 'to'));
    if (inside(to, dir)) stop('Choose a folder outside the data folder.');
    keepApart(to, 'backup folder');
    const {folder, manifest} = await makeBackup({dir, key:readKey(), to});
    const {counts, lastEvent} = manifest;
    console.log(`Backup complete: ${folder}\n  ${counts.cases} cases, ${counts.revisions} revisions, ${counts.reviews} reviews, ${counts.people} accounts, ${counts.events} activity entries\n
Write these down somewhere else. They show later whether an older copy was swapped in:\n  Entry ${lastEvent.number}: ${lastEvent.seal}`);
  },
  async restore(options) {
    const from = place(need(options, 'from')), into = place(need(options, 'into')), admin = need(options, 'admin');
    keepApart(into, 'data folder');
    const {manifest, people, temporaryPassword, seconds} = await restoreBackup({from, into, key:readKey(), admin});
    const {counts} = manifest;
    console.log(`Restore complete in ${seconds.toFixed(1)} seconds, and every check passed.\n  Backup made: ${manifest.madeAt}\n  ${counts.cases} cases, ${counts.revisions} revisions, ${counts.reviews} reviews, ${counts.people} accounts, ${counts.events} activity entries\n
Access as it was when the backup was made. Anything removed since then is back in this list, so check it:`);
    printAccess(people);
    console.log(`\nEveryone except ${admin} is off until an admin turns them back on.\nTemporary password for ${admin}, shown once: ${temporaryPassword}\nIt works for ${TEMPORARY_HOURS} hours. A hosted pilot does not need it, because ${admin} signs in through the agency.\n\nTo use this copy, set RUTHLESS_PILOT_DIR to ${into} and run "npm run pilot".`);
  },
};

try {
  const {values, positionals} = parseArgs({allowPositionals:true, options:{admin:{type:'string'}, name:{type:'string'}, to:{type:'string'}, from:{type:'string'}, into:{type:'string'}, 'no-ray':{type:'boolean'},
    agency:{type:'boolean'}, config:{type:'string'}, log:{type:'string'}, entry:{type:'string'}, seal:{type:'string'}, 'new-key':{type:'string'}, backups:{type:'string'}, rule:{type:'string'}, delete:{type:'string'}}});
  if (positionals.length !== 1 || !Object.hasOwn(commands, positionals[0])) stop(`Use one of: ${Object.keys(commands).join(', ')}.`);
  await commands[positionals[0]](values);
} catch (error) {
  console.error(error.message || 'The command failed.');
  process.exitCode = 1;
}
