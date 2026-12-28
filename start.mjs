// Start Ray and RUTHLESS together. Ctrl+C stops both.
//   node start.mjs [--no-open]
// Set RAY_PORT or RUTHLESS_PORT to use other local ports.
import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const port = (name, fallback) => {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < 1024 || value > 65535) throw Error(`${name} must be a port from 1024 to 65535.`);
  return value;
};
const ray = port('RAY_PORT', 4173), ruthless = port('RUTHLESS_PORT', 4181);
if (ray === ruthless) throw Error('Ray and RUTHLESS need different ports.');
if (!existsSync(root + 'ray/node_modules') || !existsSync(root + 'ray/dist/index.html')) {
  console.error('Run "npm run setup" once first.');
  process.exit(1);
}
const apps = [
  {name:'Ray', url:`http://127.0.0.1:${ray}/`, folder:'ray', args:['--import', 'tsx', 'server/index.ts']},
  {name:'RUTHLESS', url:`http://127.0.0.1:${ruthless}/#ray`, folder:'ruthless', args:['scripts/serve-research.mjs']},
];
for (const app of apps) {
  if (await fetch(app.url).then(() => true, () => false)) {
    console.error(`${app.url} is already in use. Close that program or choose another port.`);
    process.exit(1);
  }
}
// Each app closes itself if this launcher disappears, for example when its window is closed.
const follow = 'data:text/javascript,process.on("disconnect",()=>process.exit())';
let stopping = false;
const children = apps.map(app => {
  const child = spawn(process.execPath, ['--import', follow, ...app.args], {cwd:root + app.folder, stdio:['inherit', 'inherit', 'inherit', 'ipc'],
    env:{...process.env, PORT:String(ray), RAY_FEED_PORT:String(ray), RUTHLESS_RESEARCH_PORT:String(ruthless)}});
  child.on('exit', code => { if (!stopping) { console.error(`${app.name} stopped.`); stop(code || 1); } });
  return child;
});
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
  process.exitCode = code;
}
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());

for (const app of apps) {
  const end = Date.now() + 30000;
  while (!stopping && !await fetch(app.url).then(response => response.ok, () => false)) {
    if (Date.now() > end) { console.error(`${app.name} did not start.`); stop(1); }
    await new Promise(next => setTimeout(next, 250));
  }
}
if (!stopping) {
  console.log(`\nIndia Command Center is ready.\n  Globe and news:       ${apps[0].url}\n  Review and briefing:  ${apps[1].url}\n`);
  if (!process.argv.includes('--no-open')) {
    const [command, ...args] = process.platform === 'win32' ? ['cmd', '/c', 'start', '', apps[0].url] :
      process.platform === 'darwin' ? ['open', apps[0].url] : ['xdg-open', apps[0].url];
    spawn(command, args, {stdio:'ignore', detached:true}).on('error', () => {}).unref();
  }
}
