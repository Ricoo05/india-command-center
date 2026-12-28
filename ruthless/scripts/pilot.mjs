// Commands for the agency pilot. It runs apart from the desktop app.
//   npm run pilot:setup -- --admin <username> --name "<full name>"
//   npm run pilot [-- --no-ray]
//   npm run pilot:backup -- --to <folder>
//   npm run pilot:restore -- --from <backup> --into <new folder> --admin <username>
// RUTHLESS_PILOT_DIR and RUTHLESS_PILOT_KEY_FILE choose other places for the data and the key.
// RUTHLESS_PILOT_PORT and RUTHLESS_PILOT_RAY_PORT choose other local ports.
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, join, relative, resolve, isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {DATABASE, makeBackup, openPilotFolder, restoreBackup} from '../backend/pilot-backup.mjs';
import {createPilotServer} from '../backend/pilot-http.mjs';
import {createPilotAssets} from '../backend/pilot-static.mjs';
import {openPilotStore} from '../backend/pilot-store.mjs';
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
function readKey() {
  if (!existsSync(keyFile)) stop(`The key file is missing: ${keyFile}`);
  const value = readFileSync(keyFile, 'utf8').trim();
  return /^[a-f0-9]{64}$/.test(value) ? Buffer.from(value, 'hex') : stop('The key file is damaged.');
}
const keepApart = (folder, what) => { if (inside(keyFile, folder)) stop(`Keep the key file outside the ${what}.`); };

const commands = {
  async setup(options) {
    const username = need(options, 'admin'), name = need(options, 'name');
    keepApart(dir, 'data folder');
    if (existsSync(join(dir, DATABASE))) stop(`There is already a pilot in ${dir}`);
    mkdirSync(dir, {recursive:true}); mkdirSync(dirname(keyFile), {recursive:true});
    if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32).toString('hex') + '\n', {flag:'wx', mode:0o600});
    const store = openPilotStore({file:join(dir, DATABASE), key:readKey(), create:true});
    try {
      const {person, temporaryPassword} = await store.createFirstAdmin({username, name});
      console.log(`The pilot is ready.\n  Data:  ${dir}\n  Key:   ${keyFile}\n\nCopy the key somewhere safe and separate. Without it, the data and every backup are unreadable.\n
First admin: ${person.username}\nTemporary password, shown once: ${temporaryPassword}\n\nStart the pilot with "npm run pilot".`);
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
      env:{...process.env, PORT:String(ray), RAY_FEED_PORT:String(ray), RUTHLESS_RESEARCH_PORT:String(own), OMNIS_DATABASE_PATH:join(data, 'omnis.sqlite'), OPENAI_API_KEY:''}});
    child.on('exit', () => { if (!stopping) console.log('Ray stopped. The pilot still works, and reports can be added from a file.'); });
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
    for (const person of people) console.log(`  ${person.username} (${person.role}) ${person.active ? 'on' : 'off'}${person.cases.map(item => `\n      ${item.id}  ${item.title}`).join('')}`);
    console.log(`\nEveryone except ${admin} is off until an admin turns them back on.\nTemporary password for ${admin}, shown once: ${temporaryPassword}\n\nTo use this copy, set RUTHLESS_PILOT_DIR to ${into} and run "npm run pilot".`);
  },
};

try {
  const {values, positionals} = parseArgs({allowPositionals:true, options:{admin:{type:'string'}, name:{type:'string'}, to:{type:'string'}, from:{type:'string'}, into:{type:'string'}, 'no-ray':{type:'boolean'}}});
  if (positionals.length !== 1 || !Object.hasOwn(commands, positionals[0])) stop('Use setup, start, backup or restore.');
  await commands[positionals[0]](values);
} catch (error) {
  console.error(error.message || 'The command failed.');
  process.exitCode = 1;
}
