import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/require-admin';
import { checkOpenJarvisHealth } from '@/lib/openjarvis/client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Authenticated health probe for the Founder's OpenJarvis node.
 * Uses Ruhvi admin DB/session auth so no manual Cloudflare OTP is required.
 */
export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok || !auth.uid) {
    return NextResponse.json(
      { error: auth.error || 'Unauthorized' },
      { status: auth.status || 401 }
    );
  }

  const health = await checkOpenJarvisHealth();
  return NextResponse.json(health, { status: health.online ? 200 : 503 });
}
