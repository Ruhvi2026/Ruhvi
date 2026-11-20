import {
  upsertUserProfile,
  renewAuthSession,
  signInWithEmail,
  signUpWithEmail,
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
  uid: 'firebase_user_456',
  email: 'customer@ruhvi.in',
  displayName: 'Customer User',
  getIdToken: mockGetIdToken,
};

const mockCreateUserWithEmailAndPassword = jest
  .fn()
  .mockResolvedValue({ user: mockUser });
const mockSignInWithEmailAndPassword = jest
  .fn()
  .mockResolvedValue({ user: mockUser });

jest.mock('@/lib/firebase', () => ({
  auth: {
    currentUser: {
      uid: 'firebase_user_456',
      email: 'customer@ruhvi.in',
      getIdToken: jest.fn().mockResolvedValue('valid-firebase-id-token'),
    },
  },
}));

jest.mock('firebase/auth', () => ({
  createUserWithEmailAndPassword: (...args: any[]) =>
    mockCreateUserWithEmailAndPassword(...args),
  signInWithEmailAndPassword: (...args: any[]) =>
    mockSignInWithEmailAndPassword(...args),
  signInWithPopup: jest.fn(),
  signInWithPhoneNumber: jest.fn(),
  linkWithPopup: jest.fn(),
  linkWithCredential: jest.fn(),
  GoogleAuthProvider: jest.fn(),
  FacebookAuthProvider: jest.fn(),
  EmailAuthProvider: { credential: jest.fn() },
  RecaptchaVerifier: jest.fn(),
}));

describe('Phase 3 (F-04): Authentication Lifecycle, Loading Cleanup & Session Renewal', () => {
  const originalEnv = process.env;
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...originalEnv,
      NEXT_PUBLIC_FIREBASE_API_KEY: 'mock-firebase-key',
      NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'ruhvi-test-project',
      NEXT_PUBLIC_SUPABASE_URL: 'https://test.supabase.co',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'test-anon-key',
      SUPABASE_JWT_SECRET: 'test-secret-at-least-32-chars-long!',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
  });

  it('guarantees upsertUserProfile returns null and does not apply Supabase session if session cookie fails', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce({
      ok: false,
      status: 401,
      text: async () => 'Unauthorized ID token',
    } as any);

    const result = await upsertUserProfile(mockUser);
    expect(result).toBeNull();
    expect(mockSetSession).not.toHaveBeenCalled();
  });

  it('guarantees upsertUserProfile returns null if sync-token fails even when session cookie succeeds', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ status: 'success' }),
      } as any)
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        text: async () => 'Database sync failure',
      } as any);

    const result = await upsertUserProfile(mockUser);
    expect(result).toBeNull();
    expect(mockSetSession).not.toHaveBeenCalled();
  });

  it('reports isSynchronized: false on signInWithEmail when backend sync fails (no silent success)', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce({
      ok: false,
      status: 503,
      text: async () => 'Service unavailable',
    } as any);

    const res: any = await signInWithEmail('test@ruhvi.in', 'password123');
    expect(res).toBeDefined();
    expect(res.user).toBeDefined();
    expect(res.isSynchronized).toBe(false);
    expect(res.syncError).toMatch(/sync|fail/i);
  });

  it('reports isSynchronized: true and supabaseUserId on successful signInWithEmail', async () => {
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
          supabaseToken: 'valid-token',
          supabaseUserId: 'user-uuid-999',
        }),
      } as any);

    const res: any = await signInWithEmail('test@ruhvi.in', 'password123');
    expect(res).toBeDefined();
    expect(res.user).toBeDefined();
    expect(res.isSynchronized).toBe(true);
    expect(res.supabaseUserId).toBe('user-uuid-999');
  });

  it('renewAuthSession returns true when active currentUser exists and session sync passes', async () => {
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
          supabaseUserId: 'user-uuid-999',
        }),
      } as any);

    const renewed = await renewAuthSession();
    expect(renewed).toBe(true);
  });
});
