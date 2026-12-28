import http from 'node:http';
import https from 'node:https';
import {PilotError, fail, invalid} from './pilot-rules.mjs';
import {exportMarkdown, exportName} from './pilot-export.mjs';
import {SignInError} from './pilot-identity.mjs';
import {MAX_FILE_BYTES, UPLOAD_WRAPPER_BYTES} from '../dist/pilot/pilot-core.mjs';

const LIMIT = 16 * 1024, BRIEF = 256 * 1024, FILE = MAX_FILE_BYTES + UPLOAD_WRAPPER_BYTES;
const base = {
  'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', 'Cross-Origin-Resource-Policy':'same-origin',
  'Referrer-Policy':'no-referrer', 'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
const once = (req, name) => (req.headersDistinct[name]?.length ?? 0) <= 1;

// `agency` turns this into a hosted pilot: {origin, signIn, tls}. Without `tls` it expects an HTTPS proxy on the same computer.
export function createPilotServer({store, readFeed, serveAssets = async () => false, report = text => console.error(text), agency}) {
  const id = '([a-zA-Z0-9_-]{1,60})';
  const caseReply = result => ({status:200, body:result, tag:result.case?.version ?? result.version});
  const reply = body => ({status:200, body}), created = body => ({status:201, body, tag:body.case?.version});
  const signedIn = ({token, view}) => ({status:200, body:view, token});
  const routes = [
    ['GET', '/session', ({token}) => { const body = {...store.session(token), ...(agency ? {signIn:'agency'} : {})}; return {status:200, body, clear:!!token && !body.signedIn}; }],
    ...(agency ? [
      ['GET', '/sign-in', async ({token}) => {
        try { const {url, note, seconds} = await agency.signIn.begin(token); return {to:url, note, seconds}; } catch (error) { return refusedSignIn(error); }
      }],
      ['GET', '/sign-in/return', async ({token, query, note}) => {
        let person; try { person = await agency.signIn.finish(note ?? '', query); } catch (error) { return refusedSignIn(error); }
        const result = store.agencySignIn(person.previous ?? token, person);
        return result.refused ? back(result.refused) : {to:'/pilot/', token:result.token, note:''};
      }, 'return'],
    ] : []),
    ['POST', '/session', async ({token, body}) => signedIn(await store.signIn(token, body))],
    ['DELETE', '/session', ({token}) => ({status:200, body:store.signOut(token), clear:true})],
    ['POST', '/password', async ({token, body}) => signedIn(await store.changePassword(token, body))],
    // A hosted pilot keeps its Ray to itself, so the page gets no address for it.
    ['GET', '/ray/feed', async ({token}) => { store.mayReadRay(token); const body = await feed(); return reply(agency ? {...body, port:undefined} : body); }],
    ['GET', '/cases', ({token}) => reply(store.listCases(token))],
    ['POST', '/cases', ({token, body}) => created(store.createCase(token, body))],
    ['GET', `/cases/${id}`, ({token, ids}) => caseReply(store.readCase(token, ...ids))],
    ['PUT', `/cases/${id}/brief`, ({token, ids, sent, body}) => caseReply(store.saveBrief(token, ...ids, sent, body)), BRIEF],
    ['POST', `/cases/${id}/evidence/file`, ({token, ids, sent, body}) => caseReply(store.addFile(token, ...ids, sent, body)), FILE],
    ['POST', `/cases/${id}/evidence/ray`, async ({token, ids, sent, body}) => {
      store.prepareRay(token, ...ids, sent, body);
      return caseReply(store.addFromRay(token, ...ids, sent, body, (await feed()).records));
    }],
    ['POST', `/cases/${id}/evidence/${id}/corrections`, ({token, ids, sent, body}) => caseReply(store.correctEvidence(token, ...ids, sent, body))],
    ['POST', `/cases/${id}/submit`, ({token, ids, sent, body}) => caseReply(store.submit(token, ...ids, sent, body))],
    ['POST', `/cases/${id}/withdraw`, ({token, ids, sent, body}) => caseReply(store.withdraw(token, ...ids, sent, body))],
    ['POST', `/cases/${id}/reviews`, ({token, ids, sent, body}) => caseReply(store.review(token, ...ids, sent, body))],
    ['POST', `/cases/${id}/reopen`, ({token, ids, sent, body}) => caseReply(store.reopen(token, ...ids, sent, body))],
    ['GET', `/cases/${id}/revisions`, ({token, ids}) => reply(store.revisions(token, ...ids))],
    ['GET', `/cases/${id}/revisions/${id}`, ({token, ids}) => reply(store.revision(token, ...ids))],
    ['GET', `/cases/${id}/activity`, ({token, ids, query}) => reply(store.caseActivity(token, ...ids, query)), 'query'],
    ['GET', `/cases/${id}/export`, ({token, ids, query}) => { const file = store.exportRevision(token, ...ids, query); return {status:200, file, format:query.format}; }, 'query'],
    ['PUT', `/cases/${id}/members/${id}`, ({token, ids, body}) => caseReply(store.addMember(token, ...ids, body))],
    ['DELETE', `/cases/${id}/members/${id}`, ({token, ids, body}) => caseReply(store.removeMember(token, ...ids, body))],
    ['GET', '/people', ({token}) => reply(store.listPeople(token))],
    ['POST', '/people', async ({token, body}) => created(await store.createPerson(token, body))],
    ['PATCH', `/people/${id}`, async ({token, ids, body}) => reply(await store.changePerson(token, ...ids, body))],
    ['POST', `/people/${id}/password`, async ({token, ids, body}) => reply(await store.resetPassword(token, ...ids, body))],
    ['GET', '/activity', ({token, query}) => reply(store.allActivity(token, query)), 'query'],
  ].map(([method, path, run, option]) => ({method, path:new RegExp(`^/api/pilot${path}$`), run, query:option === 'query', returning:option === 'return', limit:typeof option === 'number' ? option : LIMIT}));

  const back = reason => ({to:`/pilot/?sign-in=${reason}`, note:''});
  function refusedSignIn(error) {
    if (!(error instanceof SignInError)) throw error;
    if (error.reason === 'unavailable') report(`Agency sign-in failed: ${error.message}`);
    else if (error.reason !== 'expired') store.agencyRefused(error.person, error.message);
    return back(error.reason);
  }
  async function feed() {
    try { return await readFeed(); }
    catch { return fail(503, 'ray_unavailable', 'Ray is not responding. Start Ray, or add a file downloaded from Ray.'); }
  }
  async function readBody(req, limit) {
    if (req.headers['content-type'] !== 'application/json' || req.headers['content-encoding']) fail(415, 'json_required', 'Send JSON.');
    const tooLarge = () => fail(413, 'too_large', 'This is too large to send.');
    if (Number(req.headers['content-length'] ?? 0) > limit) tooLarge();
    const parts = []; let size = 0;
    for await (const part of req) { size += part.length; if (size > limit) tooLarge(); parts.push(part); }
    try { return JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(Buffer.concat(parts))); }
    catch { return invalid('body', 'This is not valid JSON.'); }
  }

  const cookiesNamed = (req, name) => (req.headers.cookie ?? '').split(';').map(part => part.trim()).filter(part => part.startsWith(name + '=')).map(part => part.slice(name.length + 1));
  const answer = async (req, res) => {
    const port = server.address()?.port, origin = agency?.origin ?? `http://pilot.localhost:${port}`, host = new URL(origin).host;
    // Browsers accept a __Host- cookie only over HTTPS and from this exact host, so nothing nearby can plant one.
    const cookie = agency ? '__Host-ruthless_pilot' : `ruthless_pilot_${port}`, noteCookie = '__Host-ruthless_pilot_sign_in';
    const attributes = `Path=${agency ? '/' : '/api/pilot'}; HttpOnly; Secure; SameSite=Strict`;
    if (agency) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    const send = (status, body, headers = {}) => {
      const raw = typeof body === 'string';
      res.writeHead(status, {'Content-Type':'application/json; charset=utf-8', ...base, ...headers});
      res.end(raw ? body : JSON.stringify(body));
    };
    try {
      const elsewhere = () => fail(403, 'origin_rejected', 'This request did not come from the pilot page.');
      const api = req.url === '/api' || req.url.startsWith('/api/'), writes = !['GET', 'HEAD'].includes(req.method);
      if (!agency?.tls && (req.socket.localAddress !== '127.0.0.1' || req.socket.remoteAddress !== '127.0.0.1') || req.headers.host !== host || !once(req, 'host')) elsewhere();
      if (!api) {
        if (await serveAssets(req, res)) return;
        fail(404, 'route_not_found', 'There is nothing here.');
      }
      const [path, search = ''] = req.url.split(/\?(.*)/s), route = routes.find(item => item.method === req.method && item.path.test(path));
      // Only the way back from agency sign-in may arrive from another site. It proves itself with its sealed cookie.
      if (!route?.returning && !['same-origin', 'none', undefined].includes(req.headers['sec-fetch-site']) || !once(req, 'origin') || !once(req, 'sec-fetch-site') ||
        (writes || req.headers.origin !== undefined) && req.headers.origin !== origin || writes && req.headers['x-ruthless-pilot'] !== '1') elsewhere();
      if (!route) fail(404, 'route_not_found', 'There is nothing here.');
      const query = Object.create(null);
      for (const [name, value] of new URLSearchParams(search)) {
        // A sign-in service may add names of its own on the way back. A repeated one is never trusted.
        if (!route.query && !route.returning || name in query) invalid(name, 'This is not used here.');
        query[name] = value;
      }
      const body = writes ? await readBody(req, route.limit) : undefined;
      const cookies = cookiesNamed(req, cookie), notes = route.returning ? cookiesNamed(req, noteCookie) : [];
      // Two cookies with this name mean something else set one. Neither is trusted.
      const token = cookies.length === 1 && /^[\w-]{43}$/.test(cookies[0]) ? cookies[0] : cookies.length ? 'unknown' : undefined;
      const result = await route.run({token, body, query, note:notes.length === 1 ? notes[0] : undefined, ids:route.path.exec(path).slice(1), sent:once(req, 'if-match') ? req.headers['if-match'] : undefined});
      if (result.to) {
        const set = [`${noteCookie}=${result.note}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${result.seconds ?? 0}`, ...(result.token ? [`${cookie}=${result.token}; ${attributes}`] : [])];
        return res.writeHead(302, {...base, Location:result.to, 'Set-Cookie':set}).end();
      }
      if (result.file) return send(200, result.format === 'json' ? result.file : exportMarkdown(result.file), {
        'Content-Type':(result.format === 'json' ? 'application/json' : 'text/markdown') + '; charset=utf-8',
        'Content-Disposition':`attachment; filename="${exportName(result.file, result.format)}"`});
      send(result.status, result.body, {...(result.tag ? {ETag:`"${result.tag}"`} : {}),
        ...(result.token ? {'Set-Cookie':`${cookie}=${result.token}; ${attributes}`} : result.clear ? {'Set-Cookie':`${cookie}=; ${attributes}; Max-Age=0`} : {})});
    } catch (error) {
      if (res.headersSent) return res.destroy();
      // The visitor left before the request was complete. Nobody is waiting for an answer, and the server is not at fault.
      if (req.destroyed && !req.complete) return;
      if (!(error instanceof PilotError)) {
        // Names and codes only: a message could repeat what someone typed.
        report(`Pilot request failed: ${error.name}${error.code ? ` ${error.code}` : ''}${error.errcode ? ` ${error.errcode}` : ''}`);
        error = new PilotError(503, 'pilot_unavailable', 'The pilot server has a problem. Nothing was changed.');
      }
      if (!req.complete) res.setHeader('Connection', 'close');
      send(error.status, {error:error.code, message:error.message, ...error.more}, {
        ...(error.code === 'session_ended' ? {'Set-Cookie':`${cookie}=; ${attributes}; Max-Age=0`} : {}),
        ...(error.code === 'too_many_attempts' ? {'Retry-After':String(error.more.retryAfterSeconds)} : {})});
    }
  };
  const server = agency?.tls ? https.createServer({...agency.tls, minVersion:'TLSv1.2'}, answer) : http.createServer(answer);
  server.headersTimeout = 5_000; server.requestTimeout = 15_000; server.timeout = 60_000; server.maxHeadersCount = 60;
  return server;
}
