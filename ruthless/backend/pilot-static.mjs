import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const types = {html:'text/html; charset=utf-8', css:'text/css; charset=utf-8', mjs:'text/javascript; charset=utf-8', json:'application/json; charset=utf-8', png:'image/png'};
// The pilot page, plus the only two files it shares with the rest of RUTHLESS.
const shared = ['/tactical-hud.css', '/assets/ruthless-divine-sovereign-v3.png'];
const page = /^\/pilot\/(?:[a-zA-Z0-9_-]+\.(?:html|css|mjs|json)|assets\/[a-zA-Z0-9_-]+\.png)$/;
export const pageHeaders = {'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer', 'Cross-Origin-Resource-Policy':'same-origin',
  'Cross-Origin-Opener-Policy':'same-origin', 'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"};

export function createPilotAssets(root = dist) {
  return async function servePilot(req, res) {
    if (!['GET', 'HEAD'].includes(req.method)) return false;
    const path = req.url.split('?')[0];
    if (path === '/' || path === '/pilot') { res.writeHead(302, {...pageHeaders, Location:'/pilot/'}).end(); return true; }
    const name = path === '/pilot/' ? '/pilot/index.html' : path;
    if (!page.test(name) && !shared.includes(name)) return false;
    let data;
    try { data = await readFile(root + name.slice(1)); } catch {
      if (path !== '/pilot/') return false;
      res.writeHead(404, {...pageHeaders, 'Content-Type':'text/plain; charset=utf-8'}).end('The pilot page is not installed yet. The pilot server is running.');
      return true;
    }
    res.writeHead(200, {...pageHeaders, 'Content-Type':types[name.split('.').pop()]});
    res.end(req.method === 'HEAD' ? undefined : data);
    return true;
  };
}
