/**
 * Verificación liviana de admin — GET /admin/api/verify
 * Solo requireAdmin: no llama RPC ni lee titulares, ranking ni registrados.
 */
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin, simularFalloPreview } from '../../../../lib/admin/require-admin';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const sim = simularFalloPreview(req);
  if (sim) return sim;
  const auth = await requireAdmin(req);
  if (auth.deny) return auth.deny;
  return NextResponse.json({ ok: true });
}
