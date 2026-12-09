import { createHash, randomBytes } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { SignJWT } from 'jose';
import { getServiceClient } from '@/lib/supabase/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

function generateRefreshToken(): string {
  return `ruhvi_mr_${randomBytes(32).toString('base64url')}`;
}

/**
 * POST /api/internal-chat/mobile-refresh
 * Exchanges a valid, non-revoked RuhChat mobile refresh token for a fresh
 * 30-day Base64URL access JWT and rotates the refresh token (180-day sliding window).
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const rawRefreshToken =
      typeof body?.refreshToken === 'string'
        ? body.refreshToken.trim()
        : (req.headers.get('x-refresh-token') || '').trim();

    if (!rawRefreshToken || !rawRefreshToken.startsWith('ruhvi_mr_')) {
      return NextResponse.json(
        { error: 'Valid refreshToken is required' },
        { status: 400 }
      );
    }

    const jwtSecret = process.env.SUPABASE_JWT_SECRET || process.env.JWT_SECRET;
    if (!jwtSecret) {
      return NextResponse.json(
        { error: 'Server JWT configuration missing' },
        { status: 500 }
      );
    }

    const supabase = getServiceClient();
    const tokenHash = hashToken(rawRefreshToken);
    const nowIso = new Date().toISOString();

    const { data: tokenRow, error: lookupErr } = await supabase
      .from('staff_mobile_refresh_tokens')
      .select('id, user_id, expires_at, revoked_at')
      .eq('token_hash', tokenHash)
      .is('revoked_at', null)
      .gt('expires_at', nowIso)
      .maybeSingle();

    if (lookupErr || !tokenRow) {
      return NextResponse.json(
        { error: 'Refresh token expired or revoked. Please re-login.' },
        { status: 401 }
      );
    }

    const { data: staffUser, error: userErr } = await supabase
      .from('users')
      .select('id, email, role, department, account_status')
      .eq('id', tokenRow.user_id)
      .maybeSingle();

    if (
      userErr ||
      !staffUser ||
      staffUser.account_status !== 'active' ||
      staffUser.role === 'customer'
    ) {
      await supabase
        .from('staff_mobile_refresh_tokens')
        .update({ revoked_at: nowIso })
        .eq('id', tokenRow.id);
      return NextResponse.json(
        { error: 'Staff account is inactive or unauthorized' },
        { status: 403 }
      );
    }

    // Rotate refresh token atomically (CAS on prior token_hash)
    const nextRefreshToken = generateRefreshToken();
    const nextRefreshHash = hashToken(nextRefreshToken);
    const nextRefreshExpiry = new Date(
      Date.now() + 180 * 24 * 60 * 60 * 1000
    ).toISOString();

    const { data: rotated, error: rotateErr } = await supabase
      .from('staff_mobile_refresh_tokens')
      .update({
        token_hash: nextRefreshHash,
        last_used_at: nowIso,
        expires_at: nextRefreshExpiry,
      })
      .eq('id', tokenRow.id)
      .eq('token_hash', tokenHash)
      .is('revoked_at', null)
      .select('id')
      .maybeSingle();

    if (rotateErr || !rotated) {
      return NextResponse.json(
        { error: 'Token refresh conflict; please retry.' },
        { status: 409 }
      );
    }

    const secretBytes = new TextEncoder().encode(jwtSecret);
    const supabaseToken = await new SignJWT({
      sub: staffUser.id,
      aud: 'authenticated',
      role: 'authenticated',
      context: 'staff',
      staff_role: staffUser.role,
      department: staffUser.department || null,
      email: staffUser.email || '',
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuedAt()
      .setExpirationTime('30d')
      .sign(secretBytes);

    return NextResponse.json({
      success: true,
      supabaseToken,
      refreshToken: nextRefreshToken,
      supabaseUserId: staffUser.id,
      role: staffUser.role,
      department: staffUser.department || null,
    });
  } catch (err: any) {
    console.error('[Mobile Refresh Error]', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to refresh mobile session' },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/internal-chat/mobile-refresh
 * Revokes the mobile refresh token cleanly upon explicit logout.
 */
export async function DELETE(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const rawRefreshToken =
      typeof body?.refreshToken === 'string'
        ? body.refreshToken.trim()
        : (req.headers.get('x-refresh-token') || '').trim();

    if (!rawRefreshToken) {
      return NextResponse.json({ success: true });
    }

    const supabase = getServiceClient();
    await supabase
      .from('staff_mobile_refresh_tokens')
      .update({ revoked_at: new Date().toISOString() })
      .eq('token_hash', hashToken(rawRefreshToken))
      .is('revoked_at', null);

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ success: true });
  }
}
