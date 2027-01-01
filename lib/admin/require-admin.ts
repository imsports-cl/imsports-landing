/**
 * Autorización compartida de /admin/api/*.
 * Allowlist intacta. Distingue token inválido, cuenta fuera de lista y Auth caído.
 */
import { NextRequest, NextResponse } from 'next/server';
import { createClient, type User } from '@supabase/supabase-js';
import { clasificarAuth, type CodigoAdmin } from './errores';

const ANON_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndoeHVmbXVha3BtdXlpYXRmdHRyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQ1NDgxOTEsImV4cCI6MjA5MDEyNDE5MX0.TB5FXT570-RyM8rW56Gsxj92LoXOhs_DtypZiZP1xiY';

export function jsonCodigo(code: CodigoAdmin, status: number) {
  return NextResponse.json({ code }, { status });
}

export function respuestaErrorDb(err: { code?: string | number | null } | null | undefined) {
  const code = String(err?.code ?? '') === '57014' ? 'db_timeout' : 'server_error';
  return NextResponse.json({ code }, { status: 500 });
}

/** Simulación de fallos solo fuera de producción (preview / local). */
export function simularFalloPreview(req: NextRequest): NextResponse | null {
  if (process.env.VERCEL_ENV === 'production') return null;
  const sim = (req.nextUrl.searchParams.get('sim') || '').toLowerCase();
  if (!sim) return null;
  if (sim === '503' || sim === 'auth_unavailable') {
    return jsonCodigo('auth_unavailable', 503);
  }
  if (sim === '57014' || sim === 'db_timeout') {
    return jsonCodigo('db_timeout', 500);
  }
  if (sim === '401' || sim === 'unauthenticated') {
    return jsonCodigo('unauthenticated', 401);
  }
  if (sim === 'forbidden' || sim === 'admin_forbidden') {
    return jsonCodigo('admin_forbidden', 403);
  }
  if (sim === 'vercel403' || sim === '429') {
    return new NextResponse('Forbidden', {
      status: sim === '429' ? 429 : 403,
      headers: {
        'Retry-After': '30',
        'x-vercel-mitigated': '1',
        'Content-Type': 'text/plain',
      },
    });
  }
  return null;
}

export async function requireAdmin(req: NextRequest): Promise<
  { user: User; deny?: undefined } | { user?: undefined; deny: NextResponse }
> {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return { deny: jsonCodigo('unauthenticated', 401) };

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url) return { deny: jsonCodigo('auth_unavailable', 503) };

  try {
    const anon = createClient(url, ANON_KEY);
    const { data: { user }, error } = await anon.auth.getUser(token);
    const r = clasificarAuth({ token, error, user });
    if (r.ok === false) return { deny: jsonCodigo(r.code, r.status) };
    return { user: user! };
  } catch {
    return { deny: jsonCodigo('auth_unavailable', 503) };
  }
}
