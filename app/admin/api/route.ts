/**
 * API del panel admin — /admin/api
 * Autoriza SOLO a los emails de ADMINS (verificando el JWT de Supabase del
 * usuario logueado) y devuelve los datos vía RPCs que solo son ejecutables
 * con service role (revocadas para anon/authenticated).
 *
 * GET           → { ...admin_panel_data(), lineup: admin_lineup() }
 *   El RPC conserva fechas, ranking y registrados, y suma ultimas12_confirmacion
 *   (solo match_confirmations status = confirmed). La pestaña Últimas 12 lee esa clave.
 * POST {accion} → gestiona cupos asegurados (guaranteed_spots)
 */
import { NextRequest, NextResponse } from 'next/server';
import { sancionHastaPagarActiva } from '../../../lib/mp/deudas';
import { supabase as service } from '../../../lib/supabase';
import { requireAdmin, respuestaErrorDb, simularFalloPreview } from '../../../lib/admin/require-admin';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const sim = simularFalloPreview(req);
  if (sim) return sim;

  const auth = await requireAdmin(req);
  if (auth.deny) return auth.deny;

  const cupos = Number(req.nextUrl.searchParams.get('cupos') || 12);

  const [panel, lineup, miembros] = await Promise.all([
    service.rpc('admin_panel_data'),
    service.rpc('admin_lineup', { p_cupos: cupos }),
    service.rpc('admin_lineup_members'),
  ]);

  if (panel.error) return respuestaErrorDb(panel.error);
  if (lineup.error) return respuestaErrorDb(lineup.error);

  // Los que se bajaron (declined): no son banca ni aseguran cupo.
  // Si members o bajados fallan, la lista queda vacía y Titulares sigue.
  const matchId = (lineup.data as any)?.match?.id;
  const baj = matchId
    ? await service.rpc('admin_lineup_bajados', { p_match_id: matchId })
    : { data: [], error: null };
  const miembrosFallo = Boolean(miembros.error);
  const bajadosFallo = Boolean(baj.error);

  return NextResponse.json({
    ...panel.data,
    sancion_hasta_pagar: sancionHastaPagarActiva(),
    lineup: { ...(lineup.data as any), bajados: bajadosFallo ? [] : (baj.data || []) },
    miembros: miembrosFallo ? [] : (miembros.data || []),
    listas_incompletas: miembrosFallo || bajadosFallo,
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth.deny) return auth.deny;

  const body = await req.json().catch(() => ({}));
  const { accion, user_id, hasta, reason, match_id, sancionar } = body as {
    accion?: string; user_id?: string; hasta?: string; reason?: string;
    match_id?: string; sancionar?: boolean;
  };

  // ── El jugador se bajó (avisó por fuera de la app) ──
  // Queda 'declined': no es banca ni asegura cupo. Si los titulares ya estaban
  // anunciados, pierde cupo la próxima fecha.
  if (accion === 'bajar') {
    if (!user_id || !match_id) return NextResponse.json({ error: 'faltan datos' }, { status: 400 });
    const { data, error } = await service.rpc('admin_drop_player', {
      p_match_id: match_id, p_user_id: user_id,
      p_sancionar: sancionar === undefined ? null : sancionar,
    });
    if (error) return respuestaErrorDb(error);
    return NextResponse.json(data);
  }

  if (accion === 'reincorporar') {
    if (!user_id || !match_id) return NextResponse.json({ error: 'faltan datos' }, { status: 400 });
    const { error } = await service.from('match_confirmations')
      .update({ status: 'confirmed', is_starter: null, bench_order: null })
      .eq('match_id', match_id).eq('user_id', user_id);
    if (error) return respuestaErrorDb(error);
    return NextResponse.json({ ok: true });
  }

  // Grupo del partido vigente (mismo criterio que admin_lineup)
  const { data: grupo } = await service
    .from('groups').select('id').order('member_count', { ascending: false }).limit(1).single();
  if (!grupo) return NextResponse.json({ code: 'server_error' }, { status: 500 });

  if (accion === 'agregar') {
    if (!user_id || !hasta) return NextResponse.json({ error: 'faltan datos' }, { status: 400 });
    // Agregar siempre levanta una exclusión previa (si el admin lo quitó por error)
    await service.from('guaranteed_spots')
      .delete().eq('group_id', grupo.id).eq('user_id', user_id).eq('reason', 'excluido');
    const { error } = await service.from('guaranteed_spots').upsert(
      { group_id: grupo.id, user_id, until_date: hasta, reason: reason || 'banca' },
      { onConflict: 'group_id,user_id,reason' }
    );
    if (error) return respuestaErrorDb(error);
    return NextResponse.json({ ok: true });
  }

  if (accion === 'quitar') {
    // Quitar un cupo: si es automático (banca detectada), se registra una exclusión.
    if (!user_id) return NextResponse.json({ error: 'faltan datos' }, { status: 400 });
    await service.from('guaranteed_spots')
      .delete().eq('group_id', grupo.id).eq('user_id', user_id).neq('reason', 'excluido');
    const { error } = await service.from('guaranteed_spots').upsert(
      { group_id: grupo.id, user_id, until_date: '2099-12-31', reason: 'excluido' },
      { onConflict: 'group_id,user_id,reason' }
    );
    if (error) return respuestaErrorDb(error);
    return NextResponse.json({ ok: true });
  }

  if (accion === 'restaurar') {
    if (!user_id) return NextResponse.json({ error: 'faltan datos' }, { status: 400 });
    const { error } = await service.from('guaranteed_spots')
      .delete().eq('group_id', grupo.id).eq('user_id', user_id).eq('reason', 'excluido');
    if (error) return respuestaErrorDb(error);
    return NextResponse.json({ ok: true });
  }

  // ── "Pierde cupo": sanción de UNA fecha (no pagó a tiempo / llegó tarde) ──
  if (accion === 'sancionar') {
    if (!user_id || !hasta) return NextResponse.json({ error: 'faltan datos' }, { status: 400 });
    const { error } = await service.from('player_sanctions').upsert(
      { group_id: grupo.id, user_id, applies_to: hasta, reason: reason || 'atraso' },
      { onConflict: 'group_id,user_id,applies_to' }
    );
    if (error) return respuestaErrorDb(error);
    return NextResponse.json({ ok: true });
  }

  if (accion === 'quitar_sancion') {
    if (!user_id || !hasta) return NextResponse.json({ error: 'faltan datos' }, { status: 400 });
    const { error } = await service.from('player_sanctions')
      .delete().eq('group_id', grupo.id).eq('user_id', user_id).eq('applies_to', hasta);
    if (error) return respuestaErrorDb(error);
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: 'acción desconocida' }, { status: 400 });
}
