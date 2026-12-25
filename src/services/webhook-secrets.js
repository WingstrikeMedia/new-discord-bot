import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

function deriveKey(secret) {
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('SESSION_SECRET must contain at least 32 characters to protect webhook credentials.');
  return createHash('sha256').update('community-bot:discord-webhook-token:v1:').update(secret).digest();
}

export function encryptWebhookToken(token, secret) {
  if (typeof token !== 'string' || !token) throw new Error('A webhook token is required.');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(secret), iv);
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return {
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64')
  };
}

export function decryptWebhookToken(record, secret) {
  const decipher = createDecipheriv('aes-256-gcm', deriveKey(secret), Buffer.from(record.token_iv, 'base64'));
  decipher.setAuthTag(Buffer.from(record.token_tag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(record.token_ciphertext, 'base64')),
    decipher.final()
  ]).toString('utf8');
}
