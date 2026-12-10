#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAGIC = Buffer.from('RUHVI_ENC_V1', 'utf8'); // 12 bytes
const DEFAULT_KEY_FILE = path.join(
  os.homedir(),
  '.gemini',
  'config',
  'ruhvi-backup.key'
);

const [, , inputEnc, outputZip, keyArg] = process.argv;

if (!inputEnc || !outputZip) {
  console.error(
    'Usage: node scripts/restore-encrypted-backup.mjs <backup.zip.enc> <output.zip> [passphrase-or-keyfile]'
  );
  process.exit(1);
}

let passphrase = process.env.RUHVI_BACKUP_PASSPHRASE?.trim() || '';
if (!passphrase && keyArg) {
  passphrase = fs.existsSync(keyArg)
    ? fs.readFileSync(keyArg, 'utf8').trim()
    : keyArg.trim();
}
if (!passphrase && fs.existsSync(DEFAULT_KEY_FILE)) {
  passphrase = fs.readFileSync(DEFAULT_KEY_FILE, 'utf8').trim();
}
if (!passphrase) {
  console.error(
    `Missing passphrase. Pass as 3rd argument, set RUHVI_BACKUP_PASSPHRASE, or restore ${DEFAULT_KEY_FILE}`
  );
  process.exit(1);
}

const buf = fs.readFileSync(inputEnc);
if (buf.length < 56 || !buf.subarray(0, 12).equals(MAGIC)) {
  console.error('Invalid backup format: missing RUHVI_ENC_V1 header');
  process.exit(1);
}

const salt = buf.subarray(12, 28);
const iv = buf.subarray(28, 40);
const authTag = buf.subarray(40, 56);
const ciphertext = buf.subarray(56);

const key = crypto.scryptSync(passphrase, salt, 32, {
  N: 16384,
  r: 8,
  p: 1,
});
const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
decipher.setAuthTag(authTag);

const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
fs.writeFileSync(outputZip, plaintext);
console.log(`Decrypted ${plaintext.length} bytes to ${outputZip}`);
