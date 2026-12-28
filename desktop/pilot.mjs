// Start the agency pilot beside the desktop app. It keeps its own sign-in, accounts and database.
import {spawn} from 'node:child_process';
import {get} from 'node:http';
import {fileURLToPath} from 'node:url';

const answers = port => new Promise(done => {
  const ask = get({host:'127.0.0.1', port, path:'/pilot/', headers:{host:`pilot.localhost:${port}`}, timeout:2000}, reply => {
    let page = '';
    reply.setEncoding('utf8').on('data', text => { page += text; }).on('error', () => done(false))
      .on('end', () => done(reply.statusCode === 200 && page.includes('Agency Pilot')));
  });
  ask.on('timeout', () => ask.destroy()).on('error', () => done(false));
});

// `reason` says why the pilot is off. The desktop app works without it.
export async function startPilot({port, ray, wait = 10000}) {
  // A pilot already started from a terminal is linked and left running.
  if (await answers(port)) return {on:true, stop() {}};
  let text = '', gone = false;
  // The app's own Ray supplies the reports, so the pilot does not start another one.
  const child = spawn(process.execPath, [fileURLToPath(new URL('../ruthless/scripts/pilot.mjs', import.meta.url)), 'start', '--no-ray'],
    {windowsHide:true, stdio:['ignore', 'pipe', 'pipe', 'ipc'], env:{...process.env, RUTHLESS_PILOT_PORT:String(port), RUTHLESS_PILOT_RAY_PORT:String(ray)}});
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { text = (text + chunk).slice(-2000); });
  child.on('error', error => { text = error.message; gone = true; }).on('exit', () => { gone = true; });
  // The pilot closes its database and stops when this connection ends.
  const stop = () => { if (child.connected) child.disconnect(); };
  const end = Date.now() + wait;
  while (!gone && Date.now() < end) {
    if (await answers(port)) return {on:true, stop};
    await new Promise(next => setTimeout(next, 100));
  }
  stop();
  return {on:false, reason:text.trim() || 'It did not answer in time.', stop};
}
