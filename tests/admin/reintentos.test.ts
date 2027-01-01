import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  debeReintentar,
  esperaReintentoMs,
  parseRetryAfterMs,
  MAX_REINTENTOS_GET,
  TOPE_RETRY_AFTER_MS,
} from '../../lib/admin/errores';
import { adminGet, crearControlCarga, pedirCargaFresca } from '../../app/admin/cargar';
import {
  claveSesion,
  crearLockSincrono,
  debeEnfocarTrasCarga,
  estadoVisibleTrasCambioSesion,
  puedeAplicarRespuesta,
  puedeMoverFocoReintento,
  textoEsperaReintento,
  verifyListoParaToken,
} from '../../lib/admin/errores';

function hdrs(map: Record<string, string>) {
  return { get: (n: string) => map[n] ?? map[n.toLowerCase()] ?? null };
}

test('POST nunca se reintenta, tampoco news_create', () => {
  assert.equal(debeReintentar({ method: 'POST', status: 503, intento: 0 }), false);
  assert.equal(debeReintentar({ method: 'POST', status: 500, code: 'server_error', intento: 0 }), false);
  assert.equal(debeReintentar({ method: 'POST', status: null, networkError: true, intento: 0 }), false);
});

test('GET no reintenta 401 ni admin_forbidden', () => {
  assert.equal(debeReintentar({ method: 'GET', status: 401, code: 'unauthenticated', intento: 0 }), false);
  assert.equal(debeReintentar({ method: 'GET', status: 401, intento: 0 }), false);
  assert.equal(debeReintentar({ method: 'GET', status: 403, code: 'admin_forbidden', intento: 0 }), false);
});

test('GET reintenta 500/503, red y 403 de Vercel, máximo 2 veces', () => {
  assert.equal(MAX_REINTENTOS_GET, 2);
  assert.equal(debeReintentar({ method: 'GET', status: 503, code: 'auth_unavailable', intento: 0 }), true);
  assert.equal(debeReintentar({ method: 'GET', status: 500, code: 'db_timeout', intento: 1 }), true);
  assert.equal(debeReintentar({ method: 'GET', status: 500, code: 'db_timeout', intento: 2 }), false);
  assert.equal(debeReintentar({ method: 'GET', status: null, networkError: true, intento: 0 }), true);
  assert.equal(
    debeReintentar({
      method: 'GET',
      status: 403,
      headers: hdrs({ 'Retry-After': '30', 'x-vercel-mitigated': '1' }),
      intento: 0,
    }),
    true,
  );
});

test('espera ~5 s y ~15 s con jitter; Retry-After se respeta con tope 30 s', () => {
  const r0 = esperaReintentoMs(0, null, () => 0);
  const r0b = esperaReintentoMs(0, null, () => 0.999);
  assert.ok(r0 >= 5000 && r0 < 6000);
  assert.ok(r0b >= 5000 && r0b < 6000);
  const r1 = esperaReintentoMs(1, null, () => 0);
  const r1b = esperaReintentoMs(1, null, () => 0.999);
  assert.ok(r1 >= 15000 && r1 < 17000);
  assert.ok(r1b >= 15000 && r1b < 17000);

  assert.equal(esperaReintentoMs(0, 12_000, () => 0), 12_000);
  assert.equal(esperaReintentoMs(0, 90_000, () => 0), TOPE_RETRY_AFTER_MS);
  assert.equal(parseRetryAfterMs('30'), 30_000);
  assert.equal(parseRetryAfterMs('90'), 90_000);
});

test('adminGet reintenta GET 503 dos veces y respeta Retry-After', async () => {
  const calls: number[] = [];
  const sleeps: number[] = [];
  let n = 0;
  const fetchImpl = (async () => {
    n += 1;
    calls.push(n);
    return new Response(JSON.stringify({ code: 'auth_unavailable' }), {
      status: 503,
      headers: { 'Retry-After': '7', 'Content-Type': 'application/json' },
    });
  }) as unknown as typeof fetch;

  const r = await adminGet('/admin/api/verify', 'tok', {
    fetchImpl,
    sleepImpl: async (ms) => { sleeps.push(ms); },
    random: () => 0,
  });
  assert.equal(r.ok, false);
  assert.equal(calls.length, 3); // intento + 2 reintentos
  assert.deepEqual(sleeps, [7000, 7000]);
});

test('adminGet no reintenta 401 ni admin_forbidden', async () => {
  for (const [status, code] of [[401, 'unauthenticated'], [403, 'admin_forbidden']] as const) {
    let n = 0;
    const fetchImpl = (async () => {
      n += 1;
      return new Response(JSON.stringify({ code }), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;
    const r = await adminGet('/admin/api', 'tok', {
      fetchImpl,
      sleepImpl: async () => { throw new Error('no debió esperar'); },
    });
    assert.equal(r.ok, false);
    assert.equal(n, 1);
  }
});

test('adminGet no reintenta un POST (el helper de GET no se usa; la política lo niega)', () => {
  assert.equal(debeReintentar({ method: 'POST', status: 502, intento: 0 }), false);
});

test('el contador de espera dice intento X de 2', () => {
  assert.equal(textoEsperaReintento(5, 1), 'Volveremos a intentar en 5 segundos (intento 1 de 2).');
  assert.equal(textoEsperaReintento(15, 2), 'Volveremos a intentar en 15 segundos (intento 2 de 2).');
});

test('adminGet informa el intento durante la espera y no duplica requests', async () => {
  const progresos: { fase: string; intento: number }[] = [];
  let fetches = 0;
  let liberar: (() => void) | null = null;
  const fetchImpl = (async () => {
    fetches += 1;
    return new Response(JSON.stringify({ code: 'auth_unavailable' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as unknown as typeof fetch;

  const control = crearControlCarga();
  const p1 = adminGet('/admin/api/verify', 'tok', {
    fetchImpl,
    control,
    random: () => 0,
    onProgreso: (p) => { progresos.push({ fase: p.fase, intento: p.intento }); },
    sleepImpl: (ms) => new Promise((resolve) => {
      liberar = resolve;
      void ms;
    }),
  });

  await new Promise((r) => setTimeout(r, 20));
  assert.equal(fetches, 1);
  control.adelantar();
  assert.equal(fetches, 1);
  assert.equal(control.enCurso(), true);
  assert.ok(progresos.some((p) => p.fase === 'espera' && p.intento === 1));

  // Adelantar el reintento agendado: no abre una request paralela extra al toque,
  // pero sí dispara el siguiente intento de la misma carga.
  liberar?.();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(fetches, 2);
  control.adelantar();
  liberar?.();
  const fin = await p1;
  assert.equal(fin.ok, false);
  assert.equal(fetches, 3);
});

test('doble clic en Publicar: el lock sincrónico solo deja pasar uno', () => {
  const lock = crearLockSincrono();
  assert.equal(lock.tomar(), true);
  assert.equal(lock.tomar(), false);
  lock.soltar();
  assert.equal(lock.tomar(), true);
});

test('desde el primer fallo la espera informa intento 1 de 2 y la vista del error', async () => {
  const esperas: { intento: number; kind?: string }[] = [];
  const fetchImpl = (async () => new Response(JSON.stringify({ code: 'db_timeout' }), {
    status: 500,
    headers: { 'Content-Type': 'application/json' },
  })) as unknown as typeof fetch;

  const r = await adminGet('/admin/api?cupos=12', 'tok', {
    fetchImpl,
    random: () => 0,
    sleepImpl: async () => {},
    onProgreso: (p) => {
      if (p.fase === 'espera') esperas.push({ intento: p.intento, kind: p.vista?.kind });
    },
  });
  assert.equal(r.ok, false);
  assert.equal(esperas[0]?.intento, 1);
  assert.equal(esperas[0]?.kind, 'temporary');
  assert.equal(esperas[1]?.intento, 2);
});

test('la carga automática no mueve el foco; Reintentar o Publicar sí', () => {
  assert.equal(debeEnfocarTrasCarga('auto'), false);
  assert.equal(debeEnfocarTrasCarga('usuario'), true);
});

test('B1: si Novedades pide datos frescos durante la carga inicial, se relanza una sola vez al terminar', async () => {
  let fetches = 0;
  let liberar: (() => void) | null = null;
  const fetchImpl = (async () => {
    fetches += 1;
    const n = fetches;
    if (n === 1) await new Promise<void>((r) => { liberar = r; });
    return new Response(JSON.stringify({ noticias: [{ id: String(n) }], auspiciadores: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as unknown as typeof fetch;

  const control = crearControlCarga();
  const inicial = adminGet('/admin/api/novedades', 'tok', { fetchImpl, control });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(fetches, 1);
  const fresco = adminGet('/admin/api/novedades', 'tok', { fetchImpl, control });
  assert.equal(fetches, 1);
  liberar?.();
  const [a, b] = await Promise.all([inicial, fresco]);
  assert.equal(fetches, 2);
  assert.equal(a.data.noticias[0].id, '2');
  assert.equal(b.data.noticias[0].id, '2');
});

test('B2: bajar un jugador durante la carga de Titulares pide datos frescos una sola vez', async () => {
  let fetches = 0;
  let liberar: (() => void) | null = null;
  const fetchImpl = (async () => {
    fetches += 1;
    const n = fetches;
    if (n === 1) await new Promise<void>((r) => { liberar = r; });
    return new Response(JSON.stringify({ lineup: { gen: n } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as unknown as typeof fetch;

  const control = crearControlCarga();
  const carga = adminGet('/admin/api?cupos=12', 'tok', { fetchImpl, control });
  await new Promise((r) => setTimeout(r, 15));
  const trasBaja = adminGet('/admin/api?cupos=12', 'tok', { fetchImpl, control });
  const otra = adminGet('/admin/api?cupos=12', 'tok', { fetchImpl, control });
  liberar?.();
  const results = await Promise.all([carga, trasBaja, otra]);
  assert.equal(fetches, 2);
  for (const r of results) assert.equal(r.data.lineup.gen, 2);
});

test('cambiar de cuenta o hacer logout no deja datos de la sesión anterior', () => {
  const a = claveSesion({ user: { id: 'admin-a' }, access_token: 'tok-a' });
  const b = claveSesion({ user: { id: 'admin-b' }, access_token: 'tok-b' });
  assert.notEqual(a, b);
  assert.equal(claveSesion(null), null);

  const vacio = { data: null, mod: null, pagos: null, novedades: null };
  const deA = { data: 'titulares-A', mod: 'denuncias-A', pagos: 'pagos-A', novedades: 'news-A' };
  assert.deepEqual(estadoVisibleTrasCambioSesion(deA, a, b, vacio), vacio);
  assert.equal(puedeAplicarRespuesta('tok-a', 'tok-b'), false);

  const deB = { data: 'titulares-B', mod: 'denuncias-B', pagos: 'pagos-B', novedades: 'news-B' };
  assert.deepEqual(estadoVisibleTrasCambioSesion(deB, b, null, vacio), vacio);
  assert.equal(puedeAplicarRespuesta('tok-b', null), false);
});

test('no hay GET de datos del panel antes del verify OK de ese token', () => {
  assert.equal(verifyListoParaToken(null, 'tok-b'), false);
  assert.equal(verifyListoParaToken('tok-a', 'tok-b'), false);
  assert.equal(verifyListoParaToken('tok-b', 'tok-b'), true);
});

test('tras un reintento el foco solo se mueve si sigue en Reintentar o en el body', () => {
  const boton = { textContent: 'Reintentar' };
  const body = { textContent: '' };
  const campo = { textContent: 'Título de la noticia' };
  assert.equal(puedeMoverFocoReintento(boton, boton, body), true);
  assert.equal(puedeMoverFocoReintento(boton, null, body), true);
  assert.equal(puedeMoverFocoReintento(body, boton, body), true);
  assert.equal(puedeMoverFocoReintento(null, boton, body), true);
  assert.equal(puedeMoverFocoReintento(campo, boton, body), false);
  assert.equal(puedeMoverFocoReintento(campo, null, body), false);
});

test('un GET de otro token no reutiliza la respuesta de la sesión anterior', async () => {
  let liberar: (() => void) | null = null;
  const vistos: string[] = [];
  const fetchImpl = (async (_u: string, init: RequestInit) => {
    const auth = String((init.headers as { Authorization?: string }).Authorization || '');
    vistos.push(auth);
    if (auth.includes('tok-a')) await new Promise<void>((r) => { liberar = r; });
    return new Response(JSON.stringify({ quien: auth.includes('tok-b') ? 'B' : 'A' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  const control = crearControlCarga();
  const deA = adminGet('/admin/api', 'tok-a', { fetchImpl, control });
  await new Promise((r) => setTimeout(r, 15));
  const deB = adminGet('/admin/api', 'tok-b', { fetchImpl, control });
  liberar?.();
  const [a, b] = await Promise.all([deA, deB]);
  assert.equal(a.data.quien, 'A');
  assert.equal(b.data.quien, 'B');
  assert.deepEqual(vistos, ['Bearer tok-a', 'Bearer tok-b']);
});

test('cancelarPendiente evita la recarga extra al desmontar o cambiar de pestaña', async () => {
  let fetches = 0;
  let liberar: (() => void) | null = null;
  const fetchImpl = (async () => {
    fetches += 1;
    if (fetches === 1) await new Promise<void>((r) => { liberar = r; });
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as unknown as typeof fetch;
  const control = crearControlCarga();
  const primera = adminGet('/admin/api', 'tok', { fetchImpl, control });
  await new Promise((r) => setTimeout(r, 15));
  const segunda = adminGet('/admin/api', 'tok', { fetchImpl, control });
  control.cancelarPendiente();
  liberar?.();
  await Promise.all([primera, segunda]);
  assert.equal(fetches, 1);
});

test('verify se vuelve a pedir si cambia el token', async () => {
  const tokens: string[] = [];
  const fetchImpl = (async (_u: string, init: RequestInit) => {
    const auth = String((init.headers as any).Authorization || '');
    tokens.push(auth);
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as unknown as typeof fetch;
  const control = crearControlCarga();
  await adminGet('/admin/api/verify', 'tok-a', { fetchImpl, control });
  await adminGet('/admin/api/verify', 'tok-b', { fetchImpl, control });
  assert.deepEqual(tokens, ['Bearer tok-a', 'Bearer tok-b']);
  assert.equal(control._token, 'tok-b');
});
