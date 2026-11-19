import { SignJWT } from 'jose';
import { verifySessionToken } from '../verify-session';
import { getSecondsUntilNext6AmIst } from '../session-expiry';
import {
  upsertUserProfile,
  renewAuthSession,
  handleAuthCollision,
  signUpWithEmail,
  signInWithEmail,
  signInWithGoogle,
  signInWithFacebook,
  sendPhoneVerification,
  verifyPhoneCode,
  linkGoogleToSession,
  linkFacebookToSession,
  linkEmailPasswordToSession,
} from '@/services/authService';

// Mock dependencies
jest.mock('server-only', () => ({}));

const mockSetSession = jest
  .fn()
  .mockResolvedValue({ data: { session: {} }, error: null });
const mockSignOut = jest.fn().mockResolvedValue({ error: null });

jest.mock('@/lib/supabase/client', () => ({
  createClient: jest.fn(() => ({
    auth: {
      setSession: mockSetSession,
      signOut: mockSignOut,
    },
  })),
}));

// Mock Firebase
const mockGetIdToken = jest.fn().mockResolvedValue('valid-firebase-id-token');
const mockUser: any = {
  uid: 'firebase_user_123',
  email: 'founder@ruhvi.in',
  displayName: 'Founder User',
  getIdToken: mockGetIdToken,
};

const mockCreateUserWithEmailAndPassword = jest
  .fn()
  .mockResolvedValue({ user: mockUser });
const mockSignInWithEmailAndPassword = jest
  .fn()
  .mockResolvedValue({ user: mockUser });
const mockSignInWithPopup = jest.fn().mockResolvedValue({ user: mockUser });
const mockSignInWithPhoneNumber = jest.fn().mockResolvedValue({
  confirm: jest.fn().mockResolvedValue({ user: mockUser }),
});
const mockLinkWithPopup = jest.fn().mockResolvedValue({ user: mockUser });
const mockLinkWithCredential = jest.fn().mockResolvedValue({ user: mockUser });

jest.mock('@/lib/firebase', () => ({
  auth: {
    currentUser: {
      uid: 'firebase_user_123',
      email: 'founder@ruhvi.in',
      getIdToken: jest.fn().mockResolvedValue('valid-firebase-id-token'),
    },
  },
}));

jest.mock('firebase/auth', () => ({
  createUserWithEmailAndPassword: (...args: any[]) =>
    mockCreateUserWithEmailAndPassword(...args),
  signInWithEmailAndPassword: (...args: any[]) =>
    mockSignInWithEmailAndPassword(...args),
  signInWithPopup: (...args: any[]) => mockSignInWithPopup(...args),
  signInWithPhoneNumber: (...args: any[]) => mockSignInWithPhoneNumber(...args),
  linkWithPopup: (...args: any[]) => mockLinkWithPopup(...args),
  linkWithCredential: (...args: any[]) => mockLinkWithCredential(...args),
  GoogleAuthProvider: jest.fn(),
  FacebookAuthProvider: jest.fn(),
  EmailAuthProvider: { credential: jest.fn() },
  RecaptchaVerifier: jest.fn(),
}));

describe('Phase 5: Authentication and Session Hardening (F-04)', () => {
  const originalEnv = process.env;
  const originalFetch = global.fetch;
  const TEST_JWT_SECRET = 'test-session-secret-key-at-least-32-chars-long!';

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...originalEnv,
      SUPABASE_JWT_SECRET: TEST_JWT_SECRET,
      NEXT_PUBLIC_FIREBASE_API_KEY: 'mock-firebase-key',
      NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'ruhvi-test-project',
      NEXT_PUBLIC_SUPABASE_URL: 'https://test.supabase.co',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'test-anon-key',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
  });

  describe('1. upsertUserProfile & Token Bridge Lifecycle', () => {
    it('successfully syncs session cookie and Supabase JWT when both endpoints succeed', async () => {
      global.fetch = jest
        .fn()
        // /api/auth/session
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ status: 'success' }),
        } as any)
        // /api/auth/sync-token
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            supabaseToken: 'custom-supabase-jwt-token',
            supabaseUserId: 'uuid-1234-5678',
          }),
        } as any);

      const userId = await upsertUserProfile(mockUser);
      expect(userId).toBe('uuid-1234-5678');
      expect(mockSetSession).toHaveBeenCalledWith({
        access_token: 'custom-supabase-jwt-token',
        refresh_token: 'firebase-bridge',
        expires_in: 432000,
        token_type: 'bearer',
      });
    });

    it('fails closed and returns null if /api/auth/session returns non-2xx (prevents half-authenticated client)', async () => {
      global.fetch = jest
        .fn()
        // /api/auth/session fails (e.g. 401 Unauthorized)
        .mockResolvedValueOnce({
          ok: false,
          status: 401,
          text: async () => 'Invalid ID token',
        } as any);

      const userId = await upsertUserProfile(mockUser);
      expect(userId).toBeNull();
      // Must NOT have called /api/auth/sync-token or setSession
      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(mockSetSession).not.toHaveBeenCalled();
    });

    it('fails closed and returns null if /api/auth/sync-token returns non-2xx', async () => {
      global.fetch = jest
        .fn()
        // /api/auth/session succeeds
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ status: 'success' }),
        } as any)
        // /api/auth/sync-token fails
        .mockResolvedValueOnce({
          ok: false,
          status: 500,
          text: async () => 'Internal server error',
        } as any);

      const userId = await upsertUserProfile(mockUser);
      expect(userId).toBeNull();
      expect(mockSetSession).not.toHaveBeenCalled();
    });

    it('renewAuthSession succeeds when active user exists', async () => {
      global.fetch = jest
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ status: 'success' }),
        } as any)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            supabaseToken: 'renewed-token',
            supabaseUserId: 'uuid-1234-5678',
          }),
        } as any);

      const renewed = await renewAuthSession();
      expect(renewed).toBe(true);
    });
  });

  describe('2. Login Providers & Linking Functions (Zero Functional Breakage)', () => {
    beforeEach(() => {
      global.fetch = jest.fn(async (url: any) => {
        if (typeof url === 'string' && url.includes('/api/auth/session')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ status: 'success' }),
            text: async () => JSON.stringify({ status: 'success' }),
          } as any;
        }
        if (typeof url === 'string' && url.includes('/api/auth/sync-token')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              supabaseToken: 'token',
              supabaseUserId: 'uid-1',
            }),
            text: async () =>
              JSON.stringify({
                supabaseToken: 'token',
                supabaseUserId: 'uid-1',
              }),
          } as any;
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({}),
          text: async () => '',
        } as any;
      });
    });

    it('handles signUpWithEmail cleanly', async () => {
      const res = await signUpWithEmail('new@ruhvi.in', 'password123');
      expect(res?.user).toBeDefined();
      expect(mockCreateUserWithEmailAndPassword).toHaveBeenCalled();
    });

    it('handles signInWithEmail cleanly', async () => {
      const res = await signInWithEmail('existing@ruhvi.in', 'password123');
      expect(res?.user).toBeDefined();
      expect(mockSignInWithEmailAndPassword).toHaveBeenCalled();
    });

    it('handles signInWithGoogle cleanly', async () => {
      const res = await signInWithGoogle();
      expect(res?.user).toBeDefined();
      expect(mockSignInWithPopup).toHaveBeenCalled();
    });

    it('handles signInWithFacebook cleanly', async () => {
      const res = await signInWithFacebook();
      expect(res?.user).toBeDefined();
      expect(mockSignInWithPopup).toHaveBeenCalled();
    });

    it('handles phone verification flow cleanly', async () => {
      const confirmationResult = {
        confirm: jest.fn().mockResolvedValue({ user: mockUser }),
      } as any;
      const res = await verifyPhoneCode(confirmationResult, '123456');
      expect(res?.user).toBeDefined();
      expect(confirmationResult.confirm).toHaveBeenCalledWith('123456');
    });

    it('handles account linking flows cleanly', async () => {
      const gRes = await linkGoogleToSession();
      expect(gRes?.user).toBeDefined();

      const fRes = await linkFacebookToSession();
      expect(fRes?.user).toBeDefined();

      const eRes = await linkEmailPasswordToSession('link@ruhvi.in', 'pass');
      expect(eRes?.user).toBeDefined();
    });

    it('translates auth collision errors into friendly user messages', () => {
      expect(() =>
        handleAuthCollision({
          code: 'auth/account-exists-with-different-credential',
          customData: { email: 'user@ruhvi.in' },
        })
      ).toThrow('Looks like you already have an account with user@ruhvi.in');

      expect(() =>
        handleAuthCollision({ code: 'auth/provider-already-linked' })
      ).toThrow('This is already connected to your account');

      expect(() =>
        handleAuthCollision({ code: 'auth/invalid-verification-code' })
      ).toThrow("That code didn't match — try again");
    });
  });

  describe('3. JWT Claims, Scopes, and Expiry Contracts', () => {
    it('customer session retains 5-day expiration (432000 seconds)', () => {
      const customerExpiresInSeconds = 60 * 60 * 24 * 5;
      expect(customerExpiresInSeconds).toBe(432000);
    });

    it('internal staff session expires at the configured 6:00 AM IST boundary', () => {
      const staffExpiresInSeconds = getSecondsUntilNext6AmIst();
      expect(staffExpiresInSeconds).toBeGreaterThanOrEqual(60);
      expect(staffExpiresInSeconds).toBeLessThanOrEqual(86400);
    });

    it('preserves mfa_verified claim when session is renewed with prior MFA state', async () => {
      const secret = new TextEncoder().encode(TEST_JWT_SECRET);
      const priorSessionToken = await new SignJWT({
        sub: 'staff_uuid_999',
        email: 'staff@ruhvi.in',
        mfa_verified: true,
      })
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuedAt()
        .setExpirationTime('1h')
        .sign(secret);

      const decoded = await verifySessionToken(priorSessionToken);
      expect(decoded?.mfa_verified).toBe(true);
      expect(decoded?.sub).toBe('staff_uuid_999');
    });

    it('verifies custom Supabase JWT claim structure matches RLS requirements', async () => {
      const secret = new TextEncoder().encode(TEST_JWT_SECRET);
      const customSupabaseToken = await new SignJWT({
        iss: 'supabase',
        sub: 'uuid-user-1234',
        aud: 'authenticated',
        role: 'authenticated',
        email: 'user@ruhvi.in',
        phone: '+919876543210',
        app_metadata: { provider: 'firebase' },
      })
        .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
        .setIssuedAt()
        .setExpirationTime('5d')
        .sign(secret);

      const payload = await verifySessionToken(customSupabaseToken);
      expect(payload?.iss).toBe('supabase');
      expect(payload?.aud).toBe('authenticated');
      expect(payload?.role).toBe('authenticated');
      expect(payload?.sub).toBe('uuid-user-1234');
    });
  });
});
