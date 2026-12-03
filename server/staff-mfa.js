const { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } = require('node:crypto');

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const roles = ['admin', 'editor', 'viewer'];

// The deployment key must remain stable across restarts or encrypted seeds
// could no longer be decrypted.
function provisioningKey() {
  const value = process.env.STAFF_MFA_KEY;
  if (!/^[a-fA-F0-9]{64}$/.test(value || '')) throw new Error('Set STAFF_MFA_KEY to a 64-character hexadecimal key.');
  return Buffer.from(value, 'hex');
}

function generateSecret() {
  // Encode cryptographically random bytes as the base32 seed expected by TOTP.
  const bytes = randomBytes(20);
  const bits = Array.from(bytes, byte => byte.toString(2).padStart(8, '0')).join('');
  return bits.match(/.{5}/g).map(group => alphabet[parseInt(group, 2)]).join('');
}

function authenticatorUri(email, secret, issuer = 'SR&C') {
  const label = encodeURIComponent(issuer) + ':' + encodeURIComponent(email);
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(issuer)}`;
}

function encryptSecret(secret, key, email) {
  // Authenticate the email as metadata so ciphertext cannot be moved between accounts.
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(email));
  const encrypted = Buffer.concat([cipher.update(secret, 'ascii'), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map(part => part.toString('hex')).join(':');
}

function decryptSecret(value, key, email) {
  const [iv, tag, encrypted] = value.split(':').map(part => Buffer.from(part, 'hex'));
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(email));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('ascii');
}

function authenticatorCode(secret, step) {
  // Calculate the six-digit HMAC code for one 30-second time step.
  const bits = Array.from(secret, char => alphabet.indexOf(char).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map(group => parseInt(group, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', key).update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, '0');
}

function matchStep(secret, code, now = Date.now()) {
  // Allow one adjacent time step for clock drift and return the match for replay checks.
  if (typeof code !== 'string') return null;
  const digits = code.replace(/[\s-]/g, '');
  if (!/^\d{6}$/.test(digits)) return null;
  const current = Math.floor(now / 30000);
  return [current, current - 1, current + 1].find(step =>
    step >= 0 && timingSafeEqual(Buffer.from(authenticatorCode(secret, step)), Buffer.from(digits))
  ) ?? null;
}

module.exports = { roles, provisioningKey, generateSecret, authenticatorUri, encryptSecret, decryptSecret, authenticatorCode, matchStep };
