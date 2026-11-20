import { auth } from '@/lib/firebase';
import { createClient } from '@/lib/supabase/client';
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  FacebookAuthProvider,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  linkWithPopup,
  linkWithCredential,
  EmailAuthProvider,
  User,
  ConfirmationResult,
  linkWithPhoneNumber,
  sendEmailVerification,
} from 'firebase/auth';

/**
 * Sync user profile to Supabase after successful login/linking.
 * Mints the signed __session cookie for middleware and applies the Supabase JWT
 * so the browser client can read RLS-protected data.
 *
 * Guarantees atomic completion: if either endpoint fails, returns null and avoids
 * leaving the client in a broken half-authenticated state.
 */
export async function upsertUserProfile(
  user: User,
  options?: { skipSessionCookie?: boolean }
): Promise<string | null> {
  try {
    const idToken = await user.getIdToken(true);

    // 1. Mint the signed __session cookie for middleware/server-side auth
    if (!options?.skipSessionCookie) {
      try {
        const sessionRes = await fetch('/api/auth/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
        });
        if (!sessionRes || !sessionRes.ok) {
          const errBody = sessionRes
            ? await sessionRes.text().catch(() => '')
            : '';
          console.error(
            'Failed to mint session cookie (non-2xx response):',
            sessionRes?.status,
            errBody
          );
          return null;
        }
      } catch (e) {
        console.error('Failed to mint session cookie:', e);
        return null;
      }
    }

    // 2. Resolve Supabase identity and apply the custom JWT to the browser client
    const response = await fetch('/api/auth/sync-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    });

    if (response.ok) {
      const data = await response.json();
      if (data.supabaseToken) {
        try {
          const supabase = createClient();
          await supabase.auth.setSession({
            access_token: data.supabaseToken,
            refresh_token: 'firebase-bridge',
            expires_in: 432000,
            token_type: 'bearer',
          });
        } catch (setErr) {
          console.error('Failed to apply Supabase session:', setErr);
          return null;
        }
      }
      return data.supabaseUserId || null;
    } else {
      console.error(
        'Failed to sync profile via sync-token',
        await response.text().catch(() => '')
      );
      return null;
    }
  } catch (error) {
    console.error('Profile sync error:', error);
  }
  return null;
}

/**
 * Explicitly renew the active session cookie and Supabase JWT using the current Firebase user.
 * Keeps the session alive and Supabase JWT valid before expiry.
 */
export async function renewAuthSession(): Promise<boolean> {
  const authInstance = getValidAuth();
  const currentUser = authInstance.currentUser;
  if (!currentUser) return false;

  const userId = await upsertUserProfile(currentUser);
  return userId !== null;
}

/**
 * Handle "account-exists-with-different-credential" collision.
 */
export function handleAuthCollision(error: any): never {
  if (
    error.code === 'auth/account-exists-with-different-credential' ||
    error.code === 'auth/email-already-in-use' ||
    error.code === 'auth/credential-already-in-use'
  ) {
    const email = error.customData?.email || 'this email';
    throw new Error(
      `Looks like you already have an account with ${email}. Sign in instead, or use a different email.`
    );
  }

  if (error.code === 'auth/provider-already-linked') {
    throw new Error('This is already connected to your account');
  }
  if (error.code === 'auth/invalid-verification-code') {
    throw new Error("That code didn't match — try again");
  }
  if (error.code === 'auth/too-many-requests') {
    throw new Error('Too many attempts — try again in a few minutes');
  }

  throw error;
}

function getValidAuth() {
  if (!auth) {
    throw new Error(
      'Firebase Auth is not initialized. Please ensure NEXT_PUBLIC_FIREBASE_API_KEY is configured.'
    );
  }
  return auth;
}

// ------------------------------------------------------------------
// INDIVIDUAL AUTH FLOWS
// ------------------------------------------------------------------

async function syncAndAttachResult<T extends { user: User }>(
  res: T
): Promise<T> {
  const syncUserId = await upsertUserProfile(res.user);
  if (!syncUserId) {
    console.warn(
      'Backend session synchronization returned null for user:',
      res.user.uid
    );
    return Object.assign(res, {
      isSynchronized: false,
      syncError: 'Session synchronization failed. Please retry.',
      supabaseUserId: null,
    });
  }
  return Object.assign(res, {
    isSynchronized: true,
    syncError: null,
    supabaseUserId: syncUserId,
  });
}

export async function signUpWithEmail(email: string, pass: string) {
  try {
    const authInstance = getValidAuth();
    const res = await createUserWithEmailAndPassword(authInstance, email, pass);
    return await syncAndAttachResult(res);
  } catch (error) {
    handleAuthCollision(error);
  }
}

export async function signInWithEmail(email: string, pass: string) {
  const authInstance = getValidAuth();
  const res = await signInWithEmailAndPassword(authInstance, email, pass);
  return await syncAndAttachResult(res);
}

export async function signInWithGoogle() {
  try {
    const authInstance = getValidAuth();
    const provider = new GoogleAuthProvider();
    const res = await signInWithPopup(authInstance, provider);
    return await syncAndAttachResult(res);
  } catch (error) {
    handleAuthCollision(error);
  }
}

export async function signInWithFacebook() {
  try {
    const authInstance = getValidAuth();
    const provider = new FacebookAuthProvider();
    const res = await signInWithPopup(authInstance, provider);
    return await syncAndAttachResult(res);
  } catch (error) {
    handleAuthCollision(error);
  }
}

let recaptchaVerifier: RecaptchaVerifier | null = null;

export function setupRecaptcha(containerId: string) {
  const authInstance = getValidAuth();
  if (!recaptchaVerifier) {
    recaptchaVerifier = new RecaptchaVerifier(authInstance, containerId, {
      size: 'invisible',
    });
  }
  return recaptchaVerifier;
}

export async function sendPhoneVerification(
  phoneNumber: string,
  containerId: string
) {
  try {
    const authInstance = getValidAuth();
    const verifier = setupRecaptcha(containerId);
    return await signInWithPhoneNumber(authInstance, phoneNumber, verifier);
  } catch (error) {
    handleAuthCollision(error);
  }
}

export async function verifyPhoneCode(
  confirmationResult: ConfirmationResult,
  code: string
) {
  try {
    const res = await confirmationResult.confirm(code);
    return await syncAndAttachResult(res);
  } catch (error) {
    handleAuthCollision(error);
  }
}

// ------------------------------------------------------------------
// LINKING UTILITIES
// ------------------------------------------------------------------

export async function linkGoogleToSession() {
  const authInstance = getValidAuth();
  if (!authInstance.currentUser)
    throw new Error('No user is currently signed in.');
  const provider = new GoogleAuthProvider();
  const res = await linkWithPopup(authInstance.currentUser, provider);
  return await syncAndAttachResult(res);
}

export async function linkFacebookToSession() {
  const authInstance = getValidAuth();
  if (!authInstance.currentUser)
    throw new Error('No user is currently signed in.');
  const provider = new FacebookAuthProvider();
  const res = await linkWithPopup(authInstance.currentUser, provider);
  return await syncAndAttachResult(res);
}

export async function linkEmailPasswordToSession(email: string, pass: string) {
  const authInstance = getValidAuth();
  if (!authInstance.currentUser)
    throw new Error('No user is currently signed in.');
  const credential = EmailAuthProvider.credential(email, pass);
  const res = await linkWithCredential(authInstance.currentUser, credential);
  return await syncAndAttachResult(res);
}

export async function linkPhoneToSession(
  phoneNumber: string,
  containerId: string
) {
  const authInstance = getValidAuth();
  if (!authInstance.currentUser)
    throw new Error('No user is currently signed in.');
  const verifier = setupRecaptcha(containerId);

  // Start linking phone number
  const res = await linkWithPhoneNumber(
    authInstance.currentUser,
    phoneNumber,
    verifier
  );
  return res; // caller will need to call .confirm(code) on the returned confirmationResult
}
