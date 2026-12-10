#!/usr/bin/env node
/**
 * Project Ruhvi — 24/7 Cloud Encrypted Weekly Backup (GitHub Actions)
 * Exports Cloudflare infra/D1/R2 + latest Supabase R2 dump + Git repo + optional B64 secrets,
 * encrypts with AES-256-GCM (RUHVI_ENC_V1), and updates rolling backup in R2 & Google Drive.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const MAGIC = Buffer.from('RUHVI_ENC_V1', 'utf8');

const CF_ACCOUNT_ID =
  process.env.CLOUDFLARE_ACCOUNT_ID || '73012e9170b1c74522222d12694ee063';
const CF_TOKEN = process.env.CLOUDFLARE_API_TOKEN || '';
const CF_ZONE_ID = '25d2a558fd9b757be9454bcff1e83514';
const GDRIVE_FILE_ID =
  process.env.GDRIVE_BACKUP_FILE_ID || '1ghJu1khj-1laF9K-kXlFJ6nrLoG_gE-s';
const GDRIVE_SA_RAW = process.env.GDRIVE_SERVICE_ACCOUNT_JSON || '';
const PASSPHRASE = process.env.BACKUP_ENCRYPTION_PASSPHRASE || '';
const R2_TARGET_BUCKET =
  process.env.R2_BACKUP_BUCKET || 'ruhvi-cofounder-artifacts';
const R2_TARGET_KEY = 'backups/ruhvi-weekly-cloud-backup.zip.enc';

if (!PASSPHRASE || PASSPHRASE.length < 16) {
  console.error('BACKUP_ENCRYPTION_PASSPHRASE must be set (>= 16 chars).');
  process.exit(1);
}

async function cfRequest(method, apiPath, body = null, isBinary = false) {
  const res = await fetch(`https://api.cloudflare.com/client/v4${apiPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${CF_TOKEN}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(`Cloudflare ${method} ${apiPath} -> ${res.status}: ${err}`);
  }
  if (isBinary) return Buffer.from(await res.arrayBuffer());
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) return res.json();
  return res.text();
}

async function safeCfGet(apiPath, isBinary = false) {
  try {
    const data = await cfRequest('GET', apiPath, null, isBinary);
    return { ok: true, data: data?.result ?? data };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function exportD1Database(dbId, outSqlPath) {
  let bookmark = undefined;
  for (let i = 0; i < 30; i++) {
    const payload = bookmark
      ? { output_format: 'polling', current_bookmark: bookmark }
      : { output_format: 'polling', dump_options: { compatibility: 'd1' } };
    const res = await cfRequest(
      'POST',
      `/accounts/${CF_ACCOUNT_ID}/d1/database/${dbId}/export`,
      payload
    );
    const r = res?.result;
    if (r?.status === 'complete' && r?.result?.signed_url) {
      const sqlRes = await fetch(r.result.signed_url);
      if (!sqlRes.ok) throw new Error(`D1 signed_url ${sqlRes.status}`);
      const buf = Buffer.from(await sqlRes.arrayBuffer());
      fs.writeFileSync(outSqlPath, buf);
      return { ok: true, bytes: buf.length };
    }
    if (r?.status === 'error') {
      throw new Error(r.error || 'D1 export failed');
    }
    bookmark = r?.at_bookmark || bookmark;
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error('D1 export timed out');
}

async function exportCloudflare(infraDir, supabaseDir) {
  if (!CF_TOKEN) {
    console.warn('CLOUDFLARE_API_TOKEN not set; skipping Cloudflare export.');
    return;
  }
  fs.mkdirSync(infraDir, { recursive: true });
  fs.mkdirSync(supabaseDir, { recursive: true });

  const [
    dnsBind,
    dnsJson,
    rulesets,
    ssl,
    httpsSetting,
    emailRules,
    emailCatchAll,
    tunnelCfg,
    accessApps,
    turnstile,
    queues,
    workerDomains,
    mailflareSettings,
    mailflareSchedules,
    cofounderSettings,
    mailflareScript,
  ] = await Promise.all([
    safeCfGet(`/zones/${CF_ZONE_ID}/dns_records/export`),
    safeCfGet(`/zones/${CF_ZONE_ID}/dns_records?per_page=100`),
    safeCfGet(`/zones/${CF_ZONE_ID}/rulesets`),
    safeCfGet(`/zones/${CF_ZONE_ID}/settings/ssl`),
    safeCfGet(`/zones/${CF_ZONE_ID}/settings/always_use_https`),
    safeCfGet(`/zones/${CF_ZONE_ID}/email/routing/rules`),
    safeCfGet(`/zones/${CF_ZONE_ID}/email/routing/rules/catch_all`),
    safeCfGet(
      `/accounts/${CF_ACCOUNT_ID}/cfd_tunnel/66370576-9a46-4087-9005-0b179ddbce43/configurations`
    ),
    safeCfGet(`/accounts/${CF_ACCOUNT_ID}/access/apps`),
    safeCfGet(`/accounts/${CF_ACCOUNT_ID}/challenges/widgets`),
    safeCfGet(`/accounts/${CF_ACCOUNT_ID}/queues`),
    safeCfGet(`/accounts/${CF_ACCOUNT_ID}/workers/domains/records`),
    safeCfGet(`/accounts/${CF_ACCOUNT_ID}/workers/scripts/mailflare/settings`),
    safeCfGet(
      `/accounts/${CF_ACCOUNT_ID}/workers/scripts/mailflare/schedules`
    ),
    safeCfGet(
      `/accounts/${CF_ACCOUNT_ID}/workers/scripts/ruhvi-cofounder-data-api/settings`
    ),
    safeCfGet(
      `/accounts/${CF_ACCOUNT_ID}/workers/scripts/mailflare/content/v2`
    ),
  ]);

  if (dnsBind.ok && typeof dnsBind.data === 'string') {
    fs.writeFileSync(path.join(infraDir, 'ruhvi.in.dns.zone.txt'), dnsBind.data);
  }
  if (mailflareScript.ok && mailflareScript.data) {
    fs.writeFileSync(
      path.join(infraDir, 'mailflare-deployed-worker.bundle'),
      String(mailflareScript.data)
    );
  }

  // Redact plain_text SSO secret if present
  try {
    for (const b of mailflareSettings?.data?.bindings || []) {
      if (b.name === 'RUHMAIL_SSO_SECRET' && b.text) {
        b.text = '[REDACTED]';
      }
    }
  } catch {}

  fs.writeFileSync(
    path.join(infraDir, 'cloudflare-infra-config.json'),
    JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        dnsJson,
        rulesets,
        ssl,
        httpsSetting,
        emailRules,
        emailCatchAll,
        tunnelCfg,
        accessApps,
        turnstile,
        queues,
        workerDomains,
        mailflareSettings,
        mailflareSchedules,
        cofounderSettings,
      },
      null,
      2
    )
  );

  // D1 full SQL exports
  for (const [name, id] of [
    ['mailflare', '72ace44e-4f70-4047-b00b-0d1e7adffda2'],
    ['ruhvi-cofounder-prod', '3d828d68-8e54-4f6d-b206-25c364592499'],
  ]) {
    try {
      const r = await exportD1Database(
        id,
        path.join(infraDir, `d1-full-${name}.sql`)
      );
      console.log(`D1 exported ${name}: ${r.bytes} B`);
    } catch (e) {
      console.warn(`WARN D1 export ${name}: ${e.message}`);
    }
  }

  // Export mailflare-raw R2 emails
  try {
    const rawList = await safeCfGet(
      `/accounts/${CF_ACCOUNT_ID}/r2/buckets/mailflare-raw/objects?per_page=100`
    );
    if (rawList.ok && Array.isArray(rawList.data)) {
      const rawDir = path.join(infraDir, 'mailflare-raw');
      fs.mkdirSync(rawDir, { recursive: true });
      for (const obj of rawList.data) {
        const keyPath = obj.key
          .split('/')
          .map((s) => encodeURIComponent(s))
          .join('/');
        const data = await safeCfGet(
          `/accounts/${CF_ACCOUNT_ID}/r2/buckets/mailflare-raw/objects/${keyPath}`,
          true
        );
        if (data.ok) {
          const dest = path.join(rawDir, obj.key);
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.writeFileSync(dest, data.data);
        }
      }
      console.log(`Exported ${rawList.data.length} mailflare-raw R2 objects`);
    }
  } catch (e) {
    console.warn(`WARN mailflare-raw export: ${e.message}`);
  }

  // Mirror latest Supabase backup from R2 supabase-backup
  try {
    let all = [];
    let cursor = undefined;
    do {
      const q = cursor ? `?per_page=100&cursor=${encodeURIComponent(cursor)}` : '?per_page=100';
      const page = await cfRequest(
        'GET',
        `/accounts/${CF_ACCOUNT_ID}/r2/buckets/supabase-backup/objects${q}`
      );
      all.push(...(page.result || []));
      cursor = page.result_info?.is_truncated ? page.result_info.cursor : undefined;
    } while (cursor);

    const tars = all
      .filter((o) => o.key.endsWith('.tar.gz'))
      .sort((a, b) => new Date(b.last_modified) - new Date(a.last_modified));
    if (tars.length > 0) {
      const latest = tars[0];
      for (const key of [latest.key, `${latest.key}.sha256`]) {
        const encKey = key.split('/').map(encodeURIComponent).join('/');
        const obj = await safeCfGet(
          `/accounts/${CF_ACCOUNT_ID}/r2/buckets/supabase-backup/objects/${encKey}`,
          true
        );
        if (obj.ok) {
          fs.writeFileSync(path.join(supabaseDir, path.basename(key)), obj.data);
        }
      }
      console.log(`Mirrored latest Supabase dump: ${latest.key}`);
    }
  } catch (e) {
    console.warn(`WARN Supabase R2 mirror: ${e.message}`);
  }
}

function writeOptionalSecrets(secretsDir) {
  const map = [
    ['ENV_LOCAL_B64', '.env.local'],
    ['VERCEL_ENV_B64', 'vercel.env'],
    ['DOT_ENV_B64', '.env'],
    ['SENTRY_ENV_B64', '.env.sentry-build-plugin'],
    ['ANDROID_KEYSTORE_B64', 'release.keystore'],
    ['MOBILE_CREDS_B64', 'credentials.json'],
    ['MOBILE_GOOGLE_SERVICES_B64', 'google-services.json'],
  ];
  let written = 0;
  fs.mkdirSync(secretsDir, { recursive: true });
  for (const [envName, fileName] of map) {
    const val = process.env[envName]?.trim();
    if (val) {
      fs.writeFileSync(path.join(secretsDir, fileName), Buffer.from(val, 'base64'));
      written++;
    }
  }
  console.log(`Decoded ${written} optional secret backup files from CI Secrets.`);
}

function buildZip(workDir, zipPath) {
  const py = `
import os, sys, zipfile
from pathlib import Path
root = Path(sys.argv[1])
work = Path(sys.argv[2])
out_zip = Path(sys.argv[3])
SKIP = {"node_modules", ".next", ".expo", "playwright-report", "test-results", "__pycache__", "reports"}
count = 0
with zipfile.ZipFile(out_zip, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
    for dp, dns, fns in os.walk(root):
        rel = Path(dp).relative_to(root).as_posix()
        dns[:] = [d for d in dns if d not in SKIP]
        for fn in fns:
            if fn.endswith((".tsbuildinfo", ".pyc")): continue
            fp = Path(dp) / fn
            arc = f"codebase/{fn}" if rel == "." else f"codebase/{rel}/{fn}"
            zf.write(fp, arcname=arc)
            count += 1
    for sub in ("cloudflare-infra", "supabase-latest", "secrets-backup"):
        sd = work / sub
        if sd.exists():
            for dp, _, fns in os.walk(sd):
                rel = Path(dp).relative_to(sd).as_posix()
                for fn in fns:
                    fp = Path(dp) / fn
                    arc = f"{sub}/{fn}" if rel == "." else f"{sub}/{rel}/{fn}"
                    zf.write(fp, arcname=arc)
                    count += 1
print(f"Packed {count} files into {out_zip.stat().st_size} bytes")
`;
  const tmpPy = path.join(workDir, 'pack.py');
  fs.writeFileSync(tmpPy, py);
  const out = execFileSync('python3', [tmpPy, ROOT, workDir, zipPath], {
    encoding: 'utf8',
  });
  console.log(out.trim());
}

function encryptAes256Gcm(srcZip, destEnc, passphrase) {
  const plaintext = fs.readFileSync(srcZip);
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(passphrase, salt, 32, {
    N: 16384,
    r: 8,
    p: 1,
  });
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const payload = Buffer.concat([
    MAGIC,
    salt,
    iv,
    cipher.getAuthTag(),
    ciphertext,
  ]);
  fs.writeFileSync(destEnc, payload);
  console.log(
    `Encrypted: ${payload.length} bytes (SHA256: ${crypto
      .createHash('sha256')
      .update(payload)
      .digest('hex')})`
  );
}

async function uploadToR2(encPath) {
  if (!CF_TOKEN) return;
  const buf = fs.readFileSync(encPath);
  const keyPath = R2_TARGET_KEY.split('/').map(encodeURIComponent).join('/');
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/r2/buckets/${R2_TARGET_BUCKET}/objects/${keyPath}`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${CF_TOKEN}`,
        'Content-Type': 'application/octet-stream',
      },
      body: buf,
    }
  );
  if (!res.ok) {
    throw new Error(`R2 upload failed: ${res.status} ${await res.text()}`);
  }
  console.log(`Uploaded to Cloudflare R2: ${R2_TARGET_BUCKET}/${R2_TARGET_KEY}`);
}

async function getGoogleAccessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', typ: 'JWT' })
  ).toString('base64url');
  const claim = Buffer.from(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/drive',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    })
  ).toString('base64url');
  const sig = crypto
    .sign('RSA-SHA256', Buffer.from(`${header}.${claim}`), sa.private_key)
    .toString('base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claim}.${sig}`,
    }),
  });
  const json = await res.json();
  if (!res.ok || !json.access_token) {
    throw new Error(`Google OAuth failed: ${JSON.stringify(json)}`);
  }
  return json.access_token;
}

async function uploadToGoogleDrive(encPath) {
  if (!GDRIVE_SA_RAW || !GDRIVE_FILE_ID) {
    console.warn('GDRIVE_SERVICE_ACCOUNT_JSON not set; skipping Drive upload.');
    return;
  }
  const sa = JSON.parse(GDRIVE_SA_RAW);
  const token = await getGoogleAccessToken(sa);
  const buf = fs.readFileSync(encPath);

  // Resumable update on existing user-owned file (preserves owner quota & version history)
  const initRes = await fetch(
    `https://www.googleapis.com/upload/drive/v3/files/${GDRIVE_FILE_ID}?uploadType=resumable`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': 'application/octet-stream',
        'X-Upload-Content-Length': String(buf.length),
      },
      body: JSON.stringify({
        description: `Automated encrypted weekly backup (${new Date().toISOString()})`,
      }),
    }
  );
  if (!initRes.ok) {
    throw new Error(
      `Drive resumable init failed: ${initRes.status} ${await initRes.text()}`
    );
  }
  const uploadUrl = initRes.headers.get('location');
  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      'Content-Length': String(buf.length),
      'Content-Type': 'application/octet-stream',
    },
    body: buf,
  });
  if (!putRes.ok) {
    throw new Error(`Drive upload failed: ${putRes.status} ${await putRes.text()}`);
  }
  const meta = await putRes.json();
  console.log(`Updated Google Drive file: ${meta.name} (${meta.id})`);
}

(async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ruhvi-ci-backup-'));
  try {
    await exportCloudflare(
      path.join(workDir, 'cloudflare-infra'),
      path.join(workDir, 'supabase-latest')
    );
    writeOptionalSecrets(path.join(workDir, 'secrets-backup'));
    const rawZip = path.join(workDir, 'raw.zip');
    const encZip = path.join(workDir, 'ruhvi-weekly-cloud-backup.zip.enc');
    buildZip(workDir, rawZip);
    encryptAes256Gcm(rawZip, encZip, PASSPHRASE);
    await uploadToR2(encZip);
    await uploadToGoogleDrive(encZip);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
})();
