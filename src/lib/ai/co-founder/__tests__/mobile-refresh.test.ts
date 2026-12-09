/**
 * Tests WhatsApp-style rotating refresh token flow for RuhChat mobile app.
 */
jest.mock('next/server', () => ({
  NextResponse: {
    json: (body: any, init?: { status?: number }) => ({
      status: init?.status ?? 200,
      json: async () => body,
    }),
  },
}));

const dbRows: {
  staff_mobile_refresh_tokens: any[];
  users: any[];
} = {
  staff_mobile_refresh_tokens: [],
  users: [],
};

function makeTable(table: keyof typeof dbRows) {
  const filters: Array<(r: any) => boolean> = [];
  let mode: 'select' | 'update' = 'select';
  let patch: any = null;

  const exec = async (singleMode?: 'maybeSingle') => {
    const rows = dbRows[table];
    if (mode === 'update') {
      const updated: any[] = [];
      for (let i = 0; i < rows.length; i++) {
        if (filters.every((fn) => fn(rows[i]))) {
          rows[i] = { ...rows[i], ...patch };
          updated.push(rows[i]);
        }
      }
      if (singleMode === 'maybeSingle') {
        return { data: updated[0] || null, error: null };
      }
      return { data: updated, error: null };
    }
    const matched = rows.filter((r) => filters.every((fn) => fn(r)));
    if (singleMode === 'maybeSingle') {
      return { data: matched[0] || null, error: null };
    }
    return { data: matched, error: null };
  };

  const chain: any = {
    select: () => chain,
    update: (p: any) => {
      mode = 'update';
      patch = p;
      return chain;
    },
    eq: (col: string, val: any) => {
      filters.push((r) => r?.[col] === val);
      return chain;
    },
    is: (col: string, val: any) => {
      filters.push((r) => (val === null ? r?.[col] == null : r?.[col] === val));
      return chain;
    },
    gt: (col: string, val: any) => {
      filters.push((r) => String(r?.[col] || '') > String(val));
      return chain;
    },
    maybeSingle: () => exec('maybeSingle'),
    then: (res: any, rej: any) => exec().then(res, rej),
  };
  return chain;
}

jest.mock('@/lib/supabase/service', () => ({
  getServiceClient: () => ({
    from: (t: keyof typeof dbRows) => makeTable(t),
  }),
}));

import { createHash } from 'crypto';
import { POST, DELETE } from '@/app/api/internal-chat/mobile-refresh/route';
import { verifySessionToken } from '@/lib/auth/verify-session';

describe('RuhChat Mobile Refresh Token Rotation', () => {
  const prevSecret = process.env.SUPABASE_JWT_SECRET;

  beforeEach(() => {
    process.env.SUPABASE_JWT_SECRET =
      'unit_test_super_secret_key_for_hs256_jwt_verification_123456';
    dbRows.staff_mobile_refresh_tokens = [];
    dbRows.users = [];
  });

  afterAll(() => {
    process.env.SUPABASE_JWT_SECRET = prevSecret;
  });

  it('exchanges a valid refresh token for a Base64URL JWT and rotates the refresh token', async () => {
    const rawToken = 'ruhvi_mr_test_initial_token_abc123';
    const hash = createHash('sha256').update(rawToken).digest('hex');

    dbRows.users.push({
      id: '2d0e30c6-37af-495b-b0b0-87f6bf552496',
      email: 'ruhvi.main@gmail.com',
      role: 'super_admin',
      department: 'Management',
      account_status: 'active',
    });

    dbRows.staff_mobile_refresh_tokens.push({
      id: 'rt_1',
      user_id: '2d0e30c6-37af-495b-b0b0-87f6bf552496',
      token_hash: hash,
      expires_at: new Date(Date.now() + 86400_000).toISOString(),
      revoked_at: null,
    });

    const req = {
      json: async () => ({ refreshToken: rawToken }),
      headers: new Headers(),
    } as any;

    const res = await POST(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.supabaseToken).toBeDefined();
    expect(body.supabaseToken).not.toMatch(/[+/=]/);
    expect(body.refreshToken).toMatch(/^ruhvi_mr_/);
    expect(body.refreshToken).not.toBe(rawToken);

    const verified = await verifySessionToken(body.supabaseToken);
    expect(verified?.sub).toBe('2d0e30c6-37af-495b-b0b0-87f6bf552496');

    // Old token cannot be replayed after rotation
    const replayRes = await POST(req);
    expect(replayRes.status).toBe(401);

    // Explicit logout revokes the rotated token
    const delReq = {
      json: async () => ({ refreshToken: body.refreshToken }),
      headers: new Headers(),
    } as any;
    const delRes = await DELETE(delReq);
    expect(delRes.status).toBe(200);
    expect(dbRows.staff_mobile_refresh_tokens[0].revoked_at).toBeTruthy();
  });
});
