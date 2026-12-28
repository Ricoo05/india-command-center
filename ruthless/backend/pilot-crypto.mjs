import {createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, scrypt as scryptCallback, timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';

const scrypt = promisify(scryptCallback);
const sorted = value => Array.isArray(value) ? value.map(sorted) :
  value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])])) : value;

export const sha256 = value => createHash('sha256').update(value).digest('hex');
export const contentSha256 = ({brief, evidence}) => sha256(JSON.stringify(sorted({brief, evidence})));
export function sameText(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

// Everything secret comes from one 32-byte key. Each use gets its own derived key.
export function createVault(key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw Error('The pilot key must be 32 bytes.');
  const derive = use => Buffer.from(hkdfSync('sha256', key, 'ruthless-pilot', use, 32));
  const content = derive('content-v1'), sealing = derive('seal-v1');
  const seal = (use, value) => createHmac('sha256', sealing).update(JSON.stringify([use, value])).digest('hex');
  return {
    seal,
    keyId: seal('key-id', 1).slice(0, 16),
    // The label is authenticated too, so a stored row cannot be moved or relabelled.
    encrypt(label, value) {
      const nonce = randomBytes(12), cipher = createCipheriv('aes-256-gcm', content, nonce);
      cipher.setAAD(Buffer.from(JSON.stringify(label)));
      const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
      return {nonce, ciphertext, tag:cipher.getAuthTag()};
    },
    decrypt(label, row) {
      const decipher = createDecipheriv('aes-256-gcm', content, row.nonce, {authTagLength:16});
      decipher.setAAD(Buffer.from(JSON.stringify(label)));
      decipher.setAuthTag(row.tag);
      return JSON.parse(Buffer.concat([decipher.update(row.ciphertext), decipher.final()]).toString('utf8'));
    },
    close() { content.fill(0); sealing.fill(0); },
  };
}

// The password is mixed with the pilot key and the account first, so a copied
// database cannot be guessed offline and one account's entry does not fit another.
const mixed = (vault, personId, password) => vault.seal('password', [personId, password.normalize('NFKC')]);
export async function hashPassword(vault, personId, password, cost = 32768) {
  const salt = randomBytes(16);
  const hash = await scrypt(mixed(vault, personId, password), salt, 32, {N:cost, r:8, p:3, maxmem:256 * 1024 * 1024});
  return ['scrypt', cost, 8, 3, salt.toString('hex'), hash.toString('hex')].join('$');
}
export async function checkPassword(vault, personId, password, stored) {
  const [kind, N, r, p, salt, hash] = stored.split('$');
  if (kind !== 'scrypt') return false;
  const found = await scrypt(mixed(vault, personId, password), Buffer.from(salt, 'hex'), 32, {N:+N, r:+r, p:+p, maxmem:256 * 1024 * 1024});
  return timingSafeEqual(found, Buffer.from(hash, 'hex'));
}
export const temporaryPassword = () => randomBytes(15).toString('base64url');
export const randomId = (prefix, bytes = 6) => prefix + randomBytes(bytes).toString('hex');
export const newToken = () => randomBytes(32).toString('base64url');
