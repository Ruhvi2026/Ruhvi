import AsyncStorage from '@react-native-async-storage/async-storage';
import { setSupabaseToken } from './supabase';

const REFRESH_ENDPOINTS = [
  'https://ruhvi.in/api/internal-chat/mobile-refresh',
  'https://admin.ruhvi.in/api/internal-chat/mobile-refresh',
];

let refreshInFlight: Promise<string | null> | null = null;

/**
 * Exchanges stored `ruhvi_mobile_refresh_token` for a fresh access JWT
 * using single-flight deduplication so parallel 401s rotate only once.
 */
export async function refreshMobileJwt(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    try {
      const refreshToken = await AsyncStorage.getItem('ruhvi_mobile_refresh_token');
      if (!refreshToken) return null;

      for (const url of REFRESH_ENDPOINTS) {
        try {
          const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ refreshToken }),
          });
          if (!res.ok) continue;

          const data = await res.json();
          if (data?.supabaseToken) {
            setSupabaseToken(data.supabaseToken);
            await AsyncStorage.setItem('ruhvi_mobile_jwt', data.supabaseToken);
            if (data.refreshToken) {
              await AsyncStorage.setItem('ruhvi_mobile_refresh_token', data.refreshToken);
            }
            return data.supabaseToken as string;
          }
        } catch {
          // Try next endpoint
        }
      }
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

/**
 * Calls RuhChat endpoints with stored mobile JWT and transparently retries
 * once after rotating tokens via `refreshMobileJwt()` if a 401 is returned.
 */
export async function fetchMobileAuthed(
  endpoints: string[],
  init: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> }
): Promise<Response | null> {
  let token = await AsyncStorage.getItem('ruhvi_mobile_jwt');
  let refreshedAlready = false;

  for (const endpoint of endpoints) {
    try {
      let res = await fetch(endpoint, {
        ...init,
        headers: {
          ...(init.headers || {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });

      if (res.status === 401 && !refreshedAlready) {
        refreshedAlready = true;
        const freshToken = await refreshMobileJwt();
        if (freshToken) {
          token = freshToken;
          res = await fetch(endpoint, {
            ...init,
            headers: {
              ...(init.headers || {}),
              Authorization: `Bearer ${freshToken}`,
            },
          });
        }
      }

      if (res.ok || res.status === 401 || res.status === 403 || res.status === 400) {
        return res;
      }
    } catch (err) {
      console.warn(`Endpoint ${endpoint} failed:`, err);
    }
  }

  return null;
}

/**
 * Best-effort server revocation of the refresh token on explicit logout.
 */
export async function revokeMobileRefreshToken(): Promise<void> {
  try {
    const refreshToken = await AsyncStorage.getItem('ruhvi_mobile_refresh_token');
    if (refreshToken) {
      await fetch(REFRESH_ENDPOINTS[0], {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      }).catch(() => {});
    }
    await AsyncStorage.removeItem('ruhvi_mobile_refresh_token');
  } catch {}
}
