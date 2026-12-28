// Settings for a hosted pilot. Anything missing, unknown or unsafe stops the start, with the setting's name.
// Secrets stay in their own files, so the settings file can be reviewed and shared.
import {readFileSync, statSync} from 'node:fs';
import {dirname, isAbsolute, resolve} from 'node:path';
import {ROLES} from './pilot-identity.mjs';

const wrong = (name, message) => { throw Object.assign(Error(`Setting "${name}": ${message}`), {expected:true}); };
function shape(value, name, required, optional = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) wrong(name, 'this must be a group of settings.');
  for (const key of required) if (value[key] === undefined) wrong(`${name}.${key}`, 'this is missing.');
  for (const key of Object.keys(value)) if (!required.includes(key) && !optional.includes(key)) wrong(`${name}.${key}`, 'this is not a known setting.');
  return value;
}
const word = (value, name) => typeof value === 'string' && value.trim() === value && value && value.length <= 500 ? value : wrong(name, 'this must be text.');
const words = (value, name) => Array.isArray(value) && value.length && new Set(value).size === value.length ? value.map(item => word(item, name)) : wrong(name, 'this must be a list with at least one entry and no repeats.');
const path = (value, name) => Array.isArray(value) ? words(value, name) : word(value, name);
const whole = (value, name, low, high) => Number.isInteger(value) && value >= low && value <= high ? value : wrong(name, `this must be a whole number from ${low} to ${high}.`);

function readText(file, name) {
  let text; try { text = readFileSync(file, 'utf8'); } catch { wrong(name, `the file cannot be read: ${file}`); }
  return text.trim() ? text : wrong(name, 'the file is empty.');
}
// On Linux and macOS, refuse a secret that every account on the server can open. Windows has no such mode bits.
export const openToAll = file => process.platform !== 'win32' && !!(statSync(file).mode & 0o007);
function readSecret(file, name) {
  const text = readText(file, name);
  return openToAll(file) ? wrong(name, 'other accounts on this server can open this file. Remove their access.') : text;
}

export function readHostedConfig(file) {
  let config; try { config = JSON.parse(readFileSync(file, 'utf8')); } catch { wrong('config', `the settings file is missing or is not valid JSON: ${file}`); }
  const place = (value, name) => { word(value, name); return isAbsolute(value) ? value : resolve(dirname(file), value); };
  shape(config, 'config', ['origin', 'listen', 'signIn'], ['session', 'rayPort']);
  const {listen, signIn, session = {}} = config;

  if (!URL.canParse(config.origin) || new URL(config.origin).origin !== config.origin || !config.origin.startsWith('https://')) wrong('origin', 'this must be the https address people open, such as https://pilot.agency.example, with nothing after it.');
  shape(listen, 'listen', ['host', 'port'], ['certificateFile', 'privateKeyFile']);
  word(listen.host, 'listen.host'); whole(listen.port, 'listen.port', 1, 65535);
  const secure = listen.certificateFile !== undefined || listen.privateKeyFile !== undefined;
  if (secure && !(listen.certificateFile && listen.privateKeyFile)) wrong('listen', 'give both certificateFile and privateKeyFile.');
  // Without a certificate, sign-in cookies would cross the network unprotected. A proxy on the same computer is the one exception.
  if (!secure && listen.host !== '127.0.0.1') wrong('listen', 'give certificateFile and privateKeyFile, or use host 127.0.0.1 behind an HTTPS proxy on the same computer.');

  shape(signIn, 'signIn', ['issuer', 'clientId', 'clientSecretFile', 'rolesClaim', 'roles', 'mfa'], ['caFile', 'scopes', 'usernameClaim', 'nameClaim']);
  if (!URL.canParse(signIn.issuer) || new URL(signIn.issuer).protocol !== 'https:' || /[?#]/.test(signIn.issuer)) wrong('signIn.issuer', 'this must be an https address.');
  shape(signIn.roles, 'signIn.roles', ROLES); shape(signIn.mfa, 'signIn.mfa', ['claim', 'values']);
  const roles = Object.fromEntries(ROLES.map(role => [role, words(signIn.roles[role], `signIn.roles.${role}`)])), groups = Object.values(roles).flat();
  if (new Set(groups).size !== groups.length) wrong('signIn.roles', 'one group cannot give two roles.');
  const scopes = signIn.scopes === undefined ? undefined : words(signIn.scopes, 'signIn.scopes');
  if (scopes && !scopes.includes('openid')) wrong('signIn.scopes', 'this must include openid.');
  shape(session, 'session', [], ['idleMinutes', 'totalMinutes']);

  return {
    origin:config.origin, rayPort:config.rayPort === undefined ? undefined : whole(config.rayPort, 'rayPort', 1024, 65535),
    listen:{host:listen.host, port:listen.port, ...(secure ? {cert:readText(place(listen.certificateFile, 'listen.certificateFile'), 'listen.certificateFile'), key:readSecret(place(listen.privateKeyFile, 'listen.privateKeyFile'), 'listen.privateKeyFile')} : {})},
    // Sessions can be made shorter than the pilot's own limits, never longer.
    session:{idleMinutes:session.idleMinutes === undefined ? 30 : whole(session.idleMinutes, 'session.idleMinutes', 5, 30), totalMinutes:session.totalMinutes === undefined ? 480 : whole(session.totalMinutes, 'session.totalMinutes', 15, 480)},
    signIn:{issuer:signIn.issuer, clientId:word(signIn.clientId, 'signIn.clientId'), clientSecret:readSecret(place(signIn.clientSecretFile, 'signIn.clientSecretFile'), 'signIn.clientSecretFile').trim(),
      ...(signIn.caFile === undefined ? {} : {ca:readText(place(signIn.caFile, 'signIn.caFile'), 'signIn.caFile')}), ...(scopes ? {scopes} : {}),
      ...(signIn.usernameClaim === undefined ? {} : {usernameClaim:path(signIn.usernameClaim, 'signIn.usernameClaim')}), ...(signIn.nameClaim === undefined ? {} : {nameClaim:path(signIn.nameClaim, 'signIn.nameClaim')}),
      rolesClaim:path(signIn.rolesClaim, 'signIn.rolesClaim'), roles, mfa:{claim:path(signIn.mfa.claim, 'signIn.mfa.claim'), values:words(signIn.mfa.values, 'signIn.mfa.values')}},
  };
}
