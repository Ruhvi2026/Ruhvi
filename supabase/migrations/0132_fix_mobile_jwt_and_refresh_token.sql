-- =============================================================================
-- Migration 0132: Fix RuhChat Mobile Staff JWT (Base64URL + Vault Secret)
--                 & Add WhatsApp-style Rotating Refresh Token Table
-- =============================================================================
-- Scope: RuhChat mobile staff authentication ONLY.
--        Web session auth, customer auth, checkout, and other portals unchanged.
-- =============================================================================

-- 1. Create revocable mobile refresh token store
CREATE TABLE IF NOT EXISTS public.staff_mobile_refresh_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  device_label text,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '180 days'),
  last_used_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_staff_mobile_refresh_user
  ON public.staff_mobile_refresh_tokens(user_id)
  WHERE revoked_at IS NULL;

ALTER TABLE public.staff_mobile_refresh_tokens ENABLE ROW LEVEL SECURITY;

-- 2. RFC 7519 Base64URL helper (replaces +, / and strips = and newlines)
CREATE OR REPLACE FUNCTION public._ruhvi_base64url_encode(p_data bytea)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT replace(
    replace(
      replace(
        replace(encode(p_data, 'base64'), E'\n', ''),
        '=', ''
      ),
      '+', '-'
    ),
    '/', '_'
  );
$$;

-- 3. Fix authenticate_staff_mobile: Base64URL JWT + Vault Secret + Refresh Token
CREATE OR REPLACE FUNCTION public.authenticate_staff_mobile(
  p_firebase_uid text,
  p_email text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_staff record;
  v_jwt_secret text;
  v_jwt text;
  v_header text;
  v_payload text;
  v_signature text;
  v_issued_at bigint;
  v_expires_at bigint;
  v_user_id uuid;
  v_refresh_token text;
  v_refresh_hash text;
BEGIN
  -- Resolve active staff profile first
  SELECT * INTO v_staff
  FROM public.staff_profiles
  WHERE (lower(work_email) = lower(p_email) OR phone = p_email)
    AND is_active = true
  LIMIT 1;

  -- Fallback to public.users
  IF v_staff IS NULL THEN
    SELECT id AS legacy_user_id, email AS work_email, role, department,
           (account_status = 'active') AS is_active, employee_id AS employee_code
    INTO v_staff
    FROM public.users
    WHERE lower(email) = lower(p_email)
      AND role NOT IN ('customer')
      AND account_status = 'active'
    LIMIT 1;
  END IF;

  IF v_staff IS NULL THEN
    RETURN jsonb_build_object(
      'error', 'Staff account not found or deactivated. Please contact management.'
    );
  END IF;

  -- Always bind `sub` to canonical public.users.id so /api/internal-chat/* and requireAdmin() match
  v_user_id := v_staff.legacy_user_id;
  IF v_user_id IS NULL THEN
    SELECT id INTO v_user_id
    FROM public.users
    WHERE lower(email) = lower(COALESCE(v_staff.work_email, p_email))
      AND account_status = 'active'
    LIMIT 1;
  END IF;
  v_user_id := COALESCE(v_user_id, v_staff.id);

  -- Read authoritative JWT secret from Supabase Vault (or Postgres setting)
  SELECT decrypted_secret INTO v_jwt_secret
  FROM vault.decrypted_secrets
  WHERE name = 'supabase_jwt_secret'
  LIMIT 1;

  IF v_jwt_secret IS NULL OR v_jwt_secret = '' THEN
    v_jwt_secret := current_setting('app.settings.jwt_secret', true);
  END IF;

  IF v_jwt_secret IS NULL OR v_jwt_secret = '' THEN
    RAISE EXCEPTION 'supabase_jwt_secret is not configured in Supabase Vault.';
  END IF;

  v_issued_at := extract(epoch FROM now())::bigint;
  v_expires_at := v_issued_at + (30 * 24 * 3600); -- 30-day access JWT (auto-refreshed via refreshToken)

  v_header := public._ruhvi_base64url_encode('{"alg":"HS256","typ":"JWT"}'::bytea);

  v_payload := public._ruhvi_base64url_encode(
    jsonb_build_object(
      'sub', v_user_id::text,
      'aud', 'authenticated',
      'role', 'authenticated',
      'context', 'staff',
      'staff_role', v_staff.role,
      'department', v_staff.department,
      'email', v_staff.work_email,
      'iat', v_issued_at,
      'exp', v_expires_at
    )::text::bytea
  );

  v_signature := public._ruhvi_base64url_encode(
    hmac(
      (v_header || '.' || v_payload)::bytea,
      v_jwt_secret::bytea,
      'sha256'
    )
  );

  v_jwt := v_header || '.' || v_payload || '.' || v_signature;

  -- Issue opaque rotating refresh token (180-day sliding window)
  v_refresh_token := 'ruhvi_mr_' || public._ruhvi_base64url_encode(gen_random_bytes(32));
  v_refresh_hash := encode(digest(v_refresh_token::bytea, 'sha256'), 'hex');

  INSERT INTO public.staff_mobile_refresh_tokens (user_id, token_hash)
  VALUES (v_user_id, v_refresh_hash);

  RETURN jsonb_build_object(
    'supabaseToken', v_jwt,
    'refreshToken', v_refresh_token,
    'supabaseUserId', v_user_id,
    'role', v_staff.role,
    'department', v_staff.department,
    'context', 'staff'
  );
END;
$$;
