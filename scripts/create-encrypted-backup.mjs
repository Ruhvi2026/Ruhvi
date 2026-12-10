#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const DEFAULT_KEY_FILE = path.join(
  os.homedir(),
  '.gemini',
  'config',
  'ruhvi-backup.key'
);
const MAGIC = Buffer.from('RUHVI_ENC_V1', 'utf8'); // 12 bytes

function parseArgs(argv) {
  const args = {
    out: null,
    infraDir: null,
    keyFile: DEFAULT_KEY_FILE,
  };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--out' && argv[i + 1]) args.out = path.resolve(argv[++i]);
    else if (argv[i] === '--infra-dir' && argv[i + 1])
      args.infraDir = path.resolve(argv[++i]);
    else if (argv[i] === '--key-file' && argv[i + 1])
      args.keyFile = path.resolve(argv[++i]);
  }
  return args;
}

function getOrCreatePassphrase(keyFile) {
  if (process.env.RUHVI_BACKUP_PASSPHRASE?.trim()) {
    return process.env.RUHVI_BACKUP_PASSPHRASE.trim();
  }
  if (fs.existsSync(keyFile)) {
    const existing = fs.readFileSync(keyFile, 'utf8').trim();
    if (existing.length >= 32) return existing;
  }
  fs.mkdirSync(path.dirname(keyFile), { recursive: true });
  const generated = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(keyFile, generated + '\n', { encoding: 'utf8', mode: 0o600 });
  return generated;
}

function createZipWithPython(zipPath, infraDir) {
  const pyScript = `
import os, sys, zipfile
from pathlib import Path

root = Path(sys.argv[1])
zip_path = Path(sys.argv[2])
infra_dir = Path(sys.argv[3]) if len(sys.argv) > 3 and sys.argv[3] else None

EXCLUDED_DIRS = {
    "node_modules", ".next", ".expo", "playwright-report",
    "test-results", "__pycache__", ".pytest_cache"
}
EXCLUDED_PREFIXES = (
    "ruhvi-mobile_DO_NOT_DELETE/android/build",
    "ruhvi-mobile_DO_NOT_DELETE/android/.gradle",
    "ruhvi-mobile_DO_NOT_DELETE/android/app/build",
    "ruhvi-mobile_DO_NOT_DELETE/ios/build",
    "reports",
)

count = 0
with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
    for dp, dns, fns in os.walk(root):
        rel = Path(dp).relative_to(root).as_posix()
        dns[:] = [
            d for d in dns
            if d not in EXCLUDED_DIRS
            and not any((d if rel == "." else f"{rel}/{d}") == p or (d if rel == "." else f"{rel}/{d}").startswith(p + "/") for p in EXCLUDED_PREFIXES)
        ]
        for fn in fns:
            if fn.endswith((".tsbuildinfo", ".pyc")):
                continue
            fp = Path(dp) / fn
            arc = f"codebase/{fn}" if rel == "." else f"codebase/{rel}/{fn}"
            win_fp = "\\\\\\\\?\\\\" + str(fp) if os.name == "nt" and len(str(fp)) >= 240 else str(fp)
            try:
                zf.write(win_fp, arcname=arc)
                count += 1
            except Exception as e:
                print(f"WARN skipped {arc}: {e}", file=sys.stderr)

    if infra_dir and infra_dir.exists():
        for dp, _, fns in os.walk(infra_dir):
            rel = Path(dp).relative_to(infra_dir).as_posix()
            for fn in fns:
                fp = Path(dp) / fn
                arc = f"cloudflare-infra/{fn}" if rel == "." else f"cloudflare-infra/{rel}/{fn}"
                zf.write(fp, arcname=arc)
                count += 1

print(f"PACKED_FILES={count}")
`;
  const tempPy = path.join(os.tmpdir(), `ruhvi_zip_${Date.now()}.py`);
  fs.writeFileSync(tempPy, pyScript, 'utf8');
  try {
    const out = execFileSync(
      'python',
      [tempPy, ROOT, zipPath, infraDir || ''],
      { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 }
    );
    return out.trim();
  } finally {
    fs.rmSync(tempPy, { force: true });
  }
}

function encryptFileAes256Gcm(srcPath, destPath, passphrase) {
  const plaintext = fs.readFileSync(srcPath);
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(passphrase, salt, 32, {
    N: 16384,
    r: 8,
    p: 1,
  });
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const payload = Buffer.concat([MAGIC, salt, iv, authTag, ciphertext]);
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, payload);
  return {
    plainBytes: plaintext.length,
    encryptedBytes: payload.length,
    sha256: crypto.createHash('sha256').update(payload).digest('hex'),
  };
}

const opts = parseArgs(process.argv);
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ruhvi-backup-'));
const rawZip = path.join(workDir, 'ruhvi-master-backup.zip');
const outEnc =
  opts.out || path.join(os.tmpdir(), 'ruhvi-master-backup.zip.enc');

try {
  const passphrase = getOrCreatePassphrase(opts.keyFile);
  const packInfo = createZipWithPython(rawZip, opts.infraDir);
  const stats = encryptFileAes256Gcm(rawZip, outEnc, passphrase);
  console.log(
    JSON.stringify({
      ok: true,
      output: outEnc,
      keyFile: opts.keyFile,
      packInfo,
      ...stats,
    })
  );
} finally {
  fs.rmSync(workDir, { recursive: true, force: true });
}
