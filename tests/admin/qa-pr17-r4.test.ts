import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adminGet, crearControlCarga } from '../../app/admin/cargar';
import {
  aplicarSiVigente,
  crearGeneracionSesion,
  puedeAplicarPedido,
  seguirSiVigente,
} from '../../lib/admin/sesion';

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function espera(ms = 20) {
  return new Promise((r) => setTimeout(r, ms));
}

test('R4-1: un 403 tardío del token anterior no deja a la cuenta nueva en sin acceso', async () => {
  const sesion = crearGeneracionSesion();
  sesion.cambiar('tok-a');
  const pedidoA = sesion.pedido()!;

  let denied = false;
  let authOk = false;
  let datos: string | null = null;

  let liberarA: (() => void) | null = null;
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    const auth = String((init.headers as { Authorization?: string }).Authorization || '');
    if (auth.includes('tok-a')) {
      await new Promise<void>((r) => { liberarA = r; });
      return json({ code: 'admin_forbidden' }, 403);
    }
    return json({ ok: true, quien: 'B' }, 200);
  }) as unknown as typeof fetch;

  const verifyA = adminGet('/admin/api/verify', 'tok-a', { fetchImpl });
  await espera();
  assert.equal(typeof liberarA, 'function');

  sesion.cambiar('tok-b');
  denied = false;
  authOk = true;
  datos = 'panel-B';

  liberarA?.();
  const tardeA = await verifyA;
  assert.equal(tardeA.ok, false);
  assert.equal(tardeA.vista.kind, 'forbidden');

  const aplicadoFallo = aplicarSiVigente(pedidoA, sesion.actual(), () => {
    denied = true;
    authOk = false;
    datos = null;
  });
  assert.equal(aplicadoFallo, undefined);
  assert.equal(puedeAplicarPedido(pedidoA, sesion.actual()), false);
  assert.equal(denied, false);
  assert.equal(authOk, true);
  assert.equal(datos, 'panel-B');

  const pedidoB = sesion.pedido()!;
  const verifyB = await adminGet('/admin/api/verify', 'tok-b', { fetchImpl });
  aplicarSiVigente(pedidoB, sesion.actual(), () => {
    if (verifyB.ok) {
      denied = false;
      authOk = true;
    } else if (verifyB.vista.kind === 'forbidden') {
      denied = true;
      authOk = false;
    }
  });
  assert.equal(verifyB.ok, true);
  assert.equal(denied, false);
  assert.equal(authOk, true);
});

test('R4-1: un éxito tardío del token anterior tampoco pisa el panel de la cuenta nueva', async () => {
  const sesion = crearGeneracionSesion();
  sesion.cambiar('tok-a');
  const pedidoA = sesion.pedido()!;
  let datos = 'vacio';

  let liberarA: (() => void) | null = null;
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    const auth = String((init.headers as { Authorization?: string }).Authorization || '');
    if (auth.includes('tok-a')) {
      await new Promise<void>((r) => { liberarA = r; });
      return json({ quien: 'A' }, 200);
    }
    return json({ quien: 'B' }, 200);
  }) as unknown as typeof fetch;

  const getA = adminGet('/admin/api', 'tok-a', { fetchImpl });
  await espera();
  sesion.cambiar('tok-b');
  datos = 'panel-B';
  liberarA?.();
  const tardeA = await getA;
  aplicarSiVigente(pedidoA, sesion.actual(), () => {
    datos = String(tardeA.data?.quien ?? '');
  });
  assert.equal(tardeA.ok, true);
  assert.equal(datos, 'panel-B');
});

test('R4-2: un POST de A que termina tras cambiar a B no dispara GET ni muestra error', async () => {
  const sesion = crearGeneracionSesion();
  sesion.cambiar('tok-a');
  const pedidoA = sesion.pedido()!;

  let liberarPost: (() => void) | null = null;
  let gets = 0;
  let errores: string[] = [];
  const tokensGet: string[] = [];

  const flujo = (async () => {
    await new Promise<void>((r) => { liberarPost = r; });
    const post = json({ error: 'falló en A' }, 500);
    await seguirSiVigente(pedidoA, () => sesion.actual(), async () => {
      if (!post.ok) {
        errores.push('error-A');
        return;
      }
      gets += 1;
      tokensGet.push('tok-a');
    });
  })();

  await espera();
  sesion.cambiar('tok-b');
  liberarPost?.();
  await flujo;

  assert.equal(gets, 0);
  assert.deepEqual(errores, []);
  assert.deepEqual(tokensGet, []);
  assert.equal(sesion.actual().token, 'tok-b');
});

test('R4-2: un POST exitoso de A que termina en B no recarga el panel con el token de A', async () => {
  const sesion = crearGeneracionSesion();
  sesion.cambiar('tok-a');
  const pedidoA = sesion.pedido()!;

  let liberarPost: (() => void) | null = null;
  const gets: string[] = [];

  const flujo = (async () => {
    await new Promise<void>((r) => { liberarPost = r; });
    await seguirSiVigente(pedidoA, () => sesion.actual(), async () => {
      gets.push(pedidoA.token);
    });
  })();

  await espera();
  sesion.cambiar('tok-b');
  liberarPost?.();
  await flujo;
  assert.deepEqual(gets, []);
});

test('R4-3: cancelar durante el backoff limpia el timer y no corre el reintento', async () => {
  let fetches = 0;
  const fetchImpl = (async () => {
    fetches += 1;
    return json({ code: 'auth_unavailable' }, 503);
  }) as unknown as typeof fetch;

  const control = crearControlCarga();
  let esperaArranco = false;
  const carga = adminGet('/admin/api/verify', 'tok', {
    fetchImpl,
    control,
    random: () => 0,
    sleepImpl: () => new Promise(() => {
      esperaArranco = true;
    }),
  });

  await espera();
  assert.equal(fetches, 1);
  assert.equal(esperaArranco, true);

  control.cancelarPendiente();

  const fin = await Promise.race([
    carga.then((r) => ({ tipo: 'fin' as const, r })),
    espera(250).then(() => ({ tipo: 'timeout' as const })),
  ]);
  assert.equal(fin.tipo, 'fin');
  assert.equal(fetches, 1);
  if (fin.tipo === 'fin') assert.equal(fin.r.ok, false);
});

test('R4-3: adelantar sí dispara el reintento; cancelar no lo confunde con adelantar', async () => {
  let fetches = 0;
  let liberarEspera: (() => void) | null = null;
  const fetchImpl = (async () => {
    fetches += 1;
    if (fetches === 1) return json({ code: 'db_timeout' }, 500);
    return json({ ok: true }, 200);
  }) as unknown as typeof fetch;

  const control = crearControlCarga();
  const carga = adminGet('/admin/api', 'tok', {
    fetchImpl,
    control,
    random: () => 0,
    sleepImpl: () => new Promise<void>((r) => { liberarEspera = r; }),
  });

  await espera();
  assert.equal(fetches, 1);
  control.adelantar();
  liberarEspera?.();
  const r = await carga;
  assert.equal(fetches, 2);
  assert.equal(r.ok, true);
});

test('el panel ata forbidden, POST y cancelación a la sesión vigente', () => {
  const page = readFileSync(new URL('../../app/admin/page.tsx', import.meta.url), 'utf8');
  const novedades = readFileSync(new URL('../../app/admin/Novedades.tsx', import.meta.url), 'utf8');
  const pagos = readFileSync(new URL('../../app/admin/Pagos.tsx', import.meta.url), 'utf8');
  const cargar = readFileSync(new URL('../../app/admin/cargar.ts', import.meta.url), 'utf8');

  assert.match(page, /puedeAplicarPedido|aplicarSiVigente|seguirSiVigente/);
  assert.match(novedades, /puedeAplicarPedido|aplicarSiVigente|seguirSiVigente/);
  assert.match(pagos, /puedeAplicarPedido|aplicarSiVigente|seguirSiVigente/);
  assert.equal(page.includes('onForbidden={() => { setDenied(true); setAuthOk(false); }}'), false);

  const cancel = cargar.slice(cargar.indexOf('cancelarPendiente()'));
  const cuerpo = cancel.slice(0, cancel.indexOf('};') + 2);
  assert.equal(/_adelantar\s*\??\.\s*\(/.test(cuerpo), false);
  assert.match(cuerpo, /_cancelarEspera/);
});
