import { SignJWT } from 'jose';
import { verifySessionToken } from '../verify-session';
import { getSecondsUntilNext6AmIst, getNext6AmIst } from '../session-expiry';
import { buildScopesFromPermissions } from '../rbac';

describe('Phase 1 — Auth & Session Lifecycle Contract Safety Net', () => {
  const originalEnv = process.env;
  const TEST_JWT_SECRET = 'test-session-secret-key-at-least-32-chars-long!';

  beforeEach(() => {
    jest.resetModules();
    process.env = {
      ...originalEnv,
      SUPABASE_JWT_SECRET: TEST_JWT_SECRET,
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  describe('1. verifySessionToken', () => {
    it('returns null if sessionCookie is null, undefined, or empty', async () => {
      expect(await verifySessionToken(null)).toBeNull();
      expect(await verifySessionToken(undefined)).toBeNull();
      expect(await verifySessionToken('')).toBeNull();
    });

    it('returns null if SUPABASE_JWT_SECRET is missing', async () => {
      delete process.env.SUPABASE_JWT_SECRET;
      delete process.env.JWT_SECRET;

      const secret = new TextEncoder().encode('some-secret');
      const token = await new SignJWT({ sub: 'user_123', role: 'customer' })
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuedAt()
        .setExpirationTime('1h')
        .sign(secret);

      expect(await verifySessionToken(token)).toBeNull();
    });

    it('returns null if token is malformed or invalid', async () => {
      expect(await verifySessionToken('invalid.token.signature')).toBeNull();
    });

    it('returns null if token was signed with a different secret', async () => {
      const wrongSecret = new TextEncoder().encode(
        'wrong-secret-key-that-does-not-match!'
      );
      const token = await new SignJWT({ sub: 'user_123', role: 'customer' })
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuedAt()
        .setExpirationTime('1h')
        .sign(wrongSecret);

      expect(await verifySessionToken(token)).toBeNull();
    });

    it('returns null if token is expired', async () => {
      const secret = new TextEncoder().encode(TEST_JWT_SECRET);
      const token = await new SignJWT({ sub: 'user_123', role: 'customer' })
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
        .setExpirationTime(Math.floor(Date.now() / 1000) - 1800) // expired 30 mins ago
        .sign(secret);

      expect(await verifySessionToken(token)).toBeNull();
    });

    it('successfully verifies and returns valid payload for active session token', async () => {
      const secret = new TextEncoder().encode(TEST_JWT_SECRET);
      const token = await new SignJWT({
        sub: 'user_cust_456',
        email: 'customer@ruhvi.in',
        role: 'authenticated',
        user_role: 'customer',
      })
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuedAt()
        .setExpirationTime('2h')
        .sign(secret);

      const payload = await verifySessionToken(token);
      expect(payload).not.toBeNull();
      expect(payload?.sub).toBe('user_cust_456');
      expect(payload?.email).toBe('customer@ruhvi.in');
      expect(payload?.user_role).toBe('customer');
    });
  });

  describe('2. session-expiry (6:00 AM IST Rule)', () => {
    it('returns positive seconds until next 6:00 AM IST', () => {
      const seconds = getSecondsUntilNext6AmIst();
      expect(seconds).toBeGreaterThanOrEqual(60);
      expect(seconds).toBeLessThanOrEqual(24 * 60 * 60);
    });

    it('correctly calculates remaining seconds when logged in before 6:00 AM IST', () => {
      // 2:00 AM IST on Nov 20, 2026 -> 8:30 PM UTC on Nov 19, 2026
      const before6AmUtc = new Date(Date.UTC(2026, 10, 19, 20, 30, 0)); // 02:00 IST
      const seconds = getSecondsUntilNext6AmIst(before6AmUtc);
      // Expected: 4 hours = 14400 seconds
      expect(seconds).toBe(4 * 3600);

      const next6Am = getNext6AmIst(before6AmUtc);
      expect(next6Am.getTime()).toBe(before6AmUtc.getTime() + 14400 * 1000);
    });

    it('correctly calculates remaining seconds when logged in after 6:00 AM IST', () => {
      // 1:00 PM IST on Nov 20, 2026 -> 7:30 AM UTC on Nov 20, 2026
      const after6AmUtc = new Date(Date.UTC(2026, 10, 20, 7, 30, 0)); // 13:00 IST
      const seconds = getSecondsUntilNext6AmIst(after6AmUtc);
      // Expected: 17 hours = 61200 seconds until next day 06:00 IST
      expect(seconds).toBe(17 * 3600);
    });

    it('enforces a minimum duration of 60 seconds', () => {
      // Exactly 5:59:59 AM IST -> 1 second remaining, should be clamped to 60s
      const near6AmUtc = new Date(Date.UTC(2026, 10, 20, 0, 29, 59)); // 05:59:59 IST
      const seconds = getSecondsUntilNext6AmIst(near6AmUtc);
      expect(seconds).toBe(60);
    });
  });

  describe('3. buildScopesFromPermissions (RBAC)', () => {
    it('expands super-admin wildcard "*" to read and write scopes for all modules', () => {
      const scopes = buildScopesFromPermissions(['*']);
      expect(scopes).toContain('orders:read');
      expect(scopes).toContain('orders:write');
      expect(scopes).toContain('products:read');
      expect(scopes).toContain('products:write');
      expect(scopes).toContain('mcp_tools:read');
      expect(scopes).toContain('mcp_tools:write');
      expect(scopes.length).toBeGreaterThan(30);
    });

    it('expands module wildcard "module.*" to read and write for that module', () => {
      const scopes = buildScopesFromPermissions(['inventory.*']);
      expect(scopes).toContain('inventory:read');
      expect(scopes).toContain('inventory:write');
      expect(scopes).not.toContain('orders:read');
    });

    it('maps read-action suffixes correctly to :read', () => {
      const scopes = buildScopesFromPermissions([
        'support_ticket.view',
        'support_ticket.list',
      ]);
      expect(scopes).toContain('support_ticket:read');
      expect(scopes).not.toContain('support_ticket:write');
    });

    it('maps write-action suffixes correctly to :write', () => {
      const scopes = buildScopesFromPermissions([
        'products.create',
        'products.edit',
        'products.delete',
      ]);
      expect(scopes).toContain('products:write');
      expect(scopes).not.toContain('products:read');
    });

    it('handles invalid or empty permission items gracefully', () => {
      const scopes = buildScopesFromPermissions([
        '',
        'invalid_no_dot',
        'unknown_module.unknown_action',
      ]);
      expect(scopes).toEqual([]);
    });
  });
});
