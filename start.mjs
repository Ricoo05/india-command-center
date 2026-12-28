// Start Ray and RUTHLESS together. Ctrl+C stops both.
//   node start.mjs [--no-open]
//   node start.mjs --app    show them in their own window, and stop both when it closes
// The agency pilot starts too once "npm run pilot:setup" has been run.
// Set RAY_PORT, RUTHLESS_PORT or RUTHLESS_PILOT_PORT to use other local ports.
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, openSync} from 'node:fs';
import {connect, createServer} from 'node:net';
import {fileURLToPath} from 'node:url';
import {startPilot} from './desktop/pilot.mjs';
import {createWindow} from './desktop/window.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const port = (name, fallback) => {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < 1024 || value > 65535) throw Error(`${name} must be a port from 1024 to 65535.`);
  return value;
};
const ray = port('RAY_PORT', 4173), ruthless = port('RUTHLESS_PORT', 4181), pilotPort = port('RUTHLESS_PILOT_PORT', 4291);
if (new Set([ray, ruthless, pilotPort]).size < 3) throw Error('Ray, RUTHLESS and the pilot need different ports.');
const apps = [
  {name:'Ray', url:`http://127.0.0.1:${ray}/`, folder:'ray', args:['--import', 'tsx', 'server/index.ts']},
  {name:'RUTHLESS', url:`http://127.0.0.1:${ruthless}/#ray`, folder:'ruthless', args:['scripts/serve-research.mjs']},
];
const appMode = process.argv.includes('--app'), own = root + '.app/';
if (appMode) mkdirSync(own, {recursive:true});
const view = appMode && createWindow(own);
let ready = false;

// Opening the icon twice shows the running app again instead of starting a second one.
if (appMode && process.platform === 'win32') {
  const name = `\\\\.\\pipe\\india-command-center-${ray}`;
  const first = await new Promise(done => {
    const lock = createServer(other => { other.on('error', () => {}).end(); if (ready) view.raise(apps[0].url); });
    lock.on('error', () => connect(name).on('error', () => done(false)).on('close', () => done(false)));
    lock.listen(name, () => { lock.unref(); done(true); });
  });
  if (!first) process.exit(0);
}


let stopping = false, pilot;
const children = [];
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
  pilot?.stop();
  process.exitCode = code;
}
async function fail(text) {
  if (stopping) return;
  stop(1);
  console.error(text);
  if (appMode) await view.message(text);
  process.exit(1);
}
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());

if (!existsSync(root + 'ray/node_modules') || !existsSync(root + 'ray/dist/index.html')) await fail('Run "npm run setup" once first.');
const isFree = number => new Promise(done => {
  const probe = createServer().on('error', () => done(false));
  probe.listen(number, '127.0.0.1', () => probe.close(() => done(true)));
});
for (const app of apps) if (!await isFree(Number(new URL(app.url).port)))
  await fail(`${app.url} is already in use. Close that program or choose another port.`);

pilot = await startPilot({port:pilotPort, ray});
if (stopping) { pilot.stop(); process.exit(); }

// Each app closes itself if this launcher disappears, for example when its window is closed.
const follow = 'data:text/javascript,process.on("disconnect",()=>process.exit())';
const output = appMode ? openSync(own + 'log.txt', 'w') : 'inherit';
for (const app of apps) {
  const child = spawn(process.execPath, ['--import', follow, ...app.args], {cwd:root + app.folder, windowsHide:true,
    stdio:[appMode ? 'ignore' : 'inherit', output, output, 'ipc'],
    env:{...process.env, PORT:String(ray), RAY_FEED_PORT:String(ray), RUTHLESS_RESEARCH_PORT:String(ruthless),
      RUTHLESS_PILOT_PORT:'', DESKTOP_PILOT_PORT:pilot.on ? String(pilotPort) : ''}});
  child.on('exit', () => void fail(`${app.name} stopped.${appMode ? ` The reason is in ${own}log.txt` : ''}`));
  children.push(child);
}
for (const app of apps) {
  const end = Date.now() + 30000;
  while (!stopping && !await fetch(app.url).then(response => response.ok, () => false)) {
    if (Date.now() > end) await fail(`${app.name} did not start.`);
    await new Promise(next => setTimeout(next, 250));
  }
}
if (!stopping) {
  ready = true;
  console.log(`\nIndia Command Center is ready.\n  Globe and news:       ${apps[0].url}\n  Review and briefing:  ${apps[1].url}\n  Agency pilot:         ${pilot.on ? `http://pilot.localhost:${pilotPort}/pilot/` : 'off. ' + pilot.reason}\n`);
  if (appMode) {
    await view.show(apps[0].url);
    stop();
    process.exit();
  } else if (!process.argv.includes('--no-open')) {
    const [command, ...args] = process.platform === 'win32' ? ['cmd', '/c', 'start', '', apps[0].url] :
      process.platform === 'darwin' ? ['open', apps[0].url] : ['xdg-open', apps[0].url];
    spawn(command, args, {stdio:'ignore', detached:true}).on('error', () => {}).unref();
  }
}
