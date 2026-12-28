// Agency sign-in: OpenID Connect, authorization code with PKCE. The agency's service checks the password
// and the second factor. This file checks its signed answer and turns the person's groups into one pilot role.
import https from 'node:https';
import {createHash, createPublicKey, randomBytes, verify as verifySignature} from 'node:crypto';
import {rootCertificates} from 'node:tls';
import {createVault, newToken, sameText} from './pilot-crypto.mjs';

const MINUTE = 60_000, SKEW = MINUTE, STARTED = 10 * MINUTE, KEEP = 60 * MINUTE, WAIT = 10_000, LARGEST = 1_000_000;
export const ROLES = ['analyst', 'reviewer', 'admin'];
// Why a sign-in was refused. The page has a message for each. The details go to the activity record or the server log.
export class SignInError extends Error { constructor(reason, detail, person) { super(detail); this.reason = reason; this.person = person; } }
const refuse = (reason, detail, person) => { throw new SignInError(reason, detail, person); };

const ALGORITHMS = {
  RS256:{type:'rsa', options:{}},
  PS256:{type:'rsa', options:{padding:6 /* RSA_PKCS1_PSS_PADDING */, saltLength:32}},
  ES256:{type:'ec', options:{dsaEncoding:'ieee-p1363'}},
};
const json = part => JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(Buffer.from(part, 'base64url')));
const list = value => value === undefined || value === null ? [] : Array.isArray(value) ? value : [value];
const claim = (claims, path) => [].concat(path).reduce((value, name) => value && typeof value === 'object' && Object.hasOwn(value, name) ? value[name] : undefined, claims);

function getJson(url, {ca, method = 'GET', headers = {}, body} = {}) {
  return new Promise((done, failed) => {
    const request = https.request(url, {method, ca, agent:false, signal:AbortSignal.timeout(WAIT), headers:{Accept:'application/json', ...(body ? {'Content-Length':Buffer.byteLength(body)} : {}), ...headers}}, reply => {
      const parts = []; let size = 0;
      reply.on('data', part => { size += part.length; if (size > LARGEST) request.destroy(Error('The reply was too large.')); else parts.push(part); });
      reply.on('error', failed).on('end', () => {
        // A redirect is an error here: these requests carry a secret, so they go only where discovery said.
        if (reply.statusCode !== 200) return failed(Error(`The reply was ${reply.statusCode}.`));
        try { done(JSON.parse(Buffer.concat(parts).toString('utf8'))); } catch { failed(Error('The reply was not JSON.')); }
      });
    });
    request.on('error', failed); request.end(body);
  });
}

export function createAgencySignIn({origin, issuer, clientId, clientSecret, ca, scopes = ['openid', 'profile'], usernameClaim = 'preferred_username', nameClaim = 'name', rolesClaim, roles, mfa}, now = () => Date.now()) {
  const trust = ca ? [...rootCertificates, ca] : undefined, returnTo = `${origin}/api/pilot/sign-in/return`;
  // What a started sign-in needs later travels in the person's own cookie, sealed with a key that lives only in this process.
  const vault = createVault(randomBytes(32));
  let service, keys, keysAt = -Infinity;

  async function discover() {
    if (service && now() - service.at < KEEP) return service;
    const found = await getJson(`${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`, {ca:trust});
    if (found?.issuer !== issuer) throw Error('The sign-in service gave a different issuer.');
    for (const name of ['authorization_endpoint', 'token_endpoint', 'jwks_uri']) if (!URL.canParse(found[name]) || new URL(found[name]).protocol !== 'https:') throw Error(`The sign-in service gave no secure ${name}.`);
    return service = {at:now(), authorize:found.authorization_endpoint, token:found.token_endpoint, keys:found.jwks_uri};
  }
  async function keyFor(id) {
    const find = () => { const fit = (keys ?? []).filter(key => id === undefined || key.kid === id); return fit.length === 1 ? fit[0] : undefined; };
    // Fetch again when the keys are old, or for a new key name, but not more than once a minute.
    if (now() - keysAt > KEEP || !find() && now() - keysAt > MINUTE) {
      const {keys:url} = await discover(), found = await getJson(url, {ca:trust});
      if (!Array.isArray(found?.keys)) throw Error('The sign-in service gave no keys.');
      keys = found.keys.filter(key => key && typeof key === 'object' && (key.use === undefined || key.use === 'sig')); keysAt = now();
    }
    return find() ?? refuse('refused', 'The answer was signed with an unknown key.');
  }
  async function readToken(token) {
    const parts = typeof token === 'string' ? token.split('.') : [];
    let header, claims;
    try { if (parts.length !== 3) throw Error(); [header, claims] = [json(parts[0]), json(parts[1])]; } catch { refuse('refused', 'The answer could not be read.'); }
    const rule = Object.hasOwn(ALGORITHMS, header?.alg) ? ALGORITHMS[header.alg] : refuse('refused', 'The answer used a signature that is not allowed.');
    if (header.crit !== undefined || !claims || typeof claims !== 'object') refuse('refused', 'The answer could not be read.');
    const jwk = await keyFor(header.kid);
    let key; try { key = createPublicKey({key:jwk, format:'jwk'}); } catch { refuse('refused', 'The signing key could not be read.'); }
    const strong = rule.type === 'rsa' ? key.asymmetricKeyDetails.modulusLength >= 2048 : key.asymmetricKeyDetails.namedCurve === 'prime256v1';
    if (key.asymmetricKeyType !== rule.type || !strong || jwk.alg !== undefined && jwk.alg !== header.alg) refuse('refused', 'The signing key does not fit the signature.');
    if (!verifySignature('sha256', Buffer.from(`${parts[0]}.${parts[1]}`), {key, ...rule.options}, Buffer.from(parts[2], 'base64url'))) refuse('refused', 'The signature is wrong.');
    return claims;
  }
  function check(claims, started) {
    const at = now(), seconds = name => typeof claims[name] === 'number' && Number.isFinite(claims[name]) ? claims[name] * 1000 : undefined, audience = list(claims.aud);
    if (claims.iss !== issuer) refuse('refused', 'The answer came from another service.');
    if (!audience.includes(clientId) || (audience.length > 1 || claims.azp !== undefined) && claims.azp !== clientId) refuse('refused', 'The answer was meant for another program.');
    if (typeof claims.nonce !== 'string' || !sameText(claims.nonce, started.nonce)) refuse('refused', 'The answer belongs to another sign-in.');
    if (!(seconds('exp') > at - SKEW) || !(seconds('iat') <= at + SKEW) || seconds('iat') < started.at - SKEW || seconds('nbf') > at + SKEW) refuse('expired', 'The answer was out of date.');
    // The page asks for a fresh sign-in each time. An older one would let an unattended browser carry on.
    if (claims.auth_time !== undefined && !(seconds('auth_time') >= started.at - SKEW)) refuse('refused', 'The person was not asked to sign in again.');
    if (typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255) refuse('refused', 'The answer named nobody.');
    const person = {issuer, subject:claims.sub};
    if (!list(claim(claims, mfa.claim)).some(value => mfa.values.includes(value))) refuse('mfa_missing', 'No second factor was used.', person);
    const groups = list(claim(claims, rolesClaim)), found = ROLES.filter(role => roles[role].some(group => groups.includes(group)));
    if (!found.length) refuse('no_role', 'The person has no pilot role.', person);
    if (found.length > 1) refuse('two_roles', 'The person has more than one pilot role.', person);
    return {...person, username:claim(claims, usernameClaim), name:claim(claims, nameClaim), role:found[0]};
  }

  return {
    // Where to send the browser, and the sealed note it carries until it returns.
    // `previous` is the session this browser already has. The way back arrives without that cookie, so it travels in the note.
    async begin(previous) {
      let found; try { found = await discover(); } catch (error) { refuse('unavailable', `The sign-in service did not answer: ${error.code ?? error.message}`); }
      const started = {state:newToken(), nonce:newToken(), verifier:newToken(), at:now(), previous}, url = new URL(found.authorize);
      for (const [name, value] of Object.entries({response_type:'code', response_mode:'query', client_id:clientId, redirect_uri:returnTo, scope:scopes.join(' '), state:started.state, nonce:started.nonce,
        code_challenge:createHash('sha256').update(started.verifier).digest('base64url'), code_challenge_method:'S256', prompt:'login', ...(mfa.claim === 'acr' ? {acr_values:mfa.values.join(' ')} : {})})) url.searchParams.set(name, value);
      const {nonce, tag, ciphertext} = vault.encrypt('sign-in', started);
      return {url:url.href, note:Buffer.concat([nonce, tag, ciphertext]).toString('base64url'), seconds:STARTED / 1000};
    },
    async finish(note, query) {
      let started;
      try { const bytes = Buffer.from(note, 'base64url'); started = vault.decrypt('sign-in', {nonce:bytes.subarray(0, 12), tag:bytes.subarray(12, 28), ciphertext:bytes.subarray(28)}); } catch { refuse('expired', 'No sign-in was started in this browser.'); }
      if (now() - started.at > STARTED) refuse('expired', 'The sign-in took too long.');
      if (typeof query.state !== 'string' || !sameText(query.state, started.state)) refuse('expired', 'The answer belongs to another sign-in.');
      if (query.iss !== undefined && query.iss !== issuer) refuse('refused', 'The answer came from another service.');
      if (query.error !== undefined) refuse(query.error === 'access_denied' ? 'refused' : 'unavailable', 'The sign-in service refused the request.');
      if (typeof query.code !== 'string' || !query.code || query.code.length > 4096) refuse('refused', 'The answer had no code.');
      let reply;
      try {
        const {token} = await discover(), form = value => new URLSearchParams([['', value]]).toString().slice(1);
        reply = await getJson(token, {ca:trust, method:'POST', body:new URLSearchParams({grant_type:'authorization_code', code:query.code, redirect_uri:returnTo, code_verifier:started.verifier}).toString(),
          headers:{'Content-Type':'application/x-www-form-urlencoded', Authorization:'Basic ' + Buffer.from(`${form(clientId)}:${form(clientSecret)}`).toString('base64')}});
      } catch (error) { refuse('unavailable', `The sign-in service did not confirm the code: ${error.code ?? error.message}`); }
      let claims; try { claims = await readToken(reply?.id_token); } catch (error) { if (error instanceof SignInError) throw error; refuse('unavailable', `The sign-in keys could not be fetched: ${error.code ?? error.message}`); }
      return {...check(claims, started), previous:started.previous};
    },
  };
}
