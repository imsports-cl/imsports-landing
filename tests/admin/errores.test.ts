import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clasificarAuth,
  codigoErrorDb,
  vistaErrorCliente,
  mensajeDeVista,
  MSG_TEMPORAL,
  MSG_LIMITE,
  MSG_RELOGIN,
  MSG_SIN_ACCESO,
  pestanaDesdeQuery,
  pestanaNecesitaPanelPesado,
} from '../../lib/admin/errores';

test('token ausente → 401 unauthenticated', () => {
  const r = clasificarAuth({ token: '', error: null, user: null });
  assert.deepEqual(r, { ok: false, status: 401, code: 'unauthenticated' });
});

test('token inválido (401/403 de Auth) → unauthenticated, no admin_forbidden', () => {
  const r = clasificarAuth({
    token: 'jwt-malo',
    error: { name: 'AuthApiError', status: 401, message: 'invalid JWT' },
    user: null,
  });
  assert.equal(r.ok, false);
  if (r.ok === false) {
    assert.equal(r.status, 401);
    assert.equal(r.code, 'unauthenticated');
  }
});

test('Auth por red, timeout, 429 o 5xx → 503 auth_unavailable', () => {
  const casos = [
    { name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' },
    { name: 'AuthApiError', status: 503, message: 'upstream' },
    { name: 'AuthApiError', status: 500, message: 'internal' },
    { status: undefined, message: 'fetch failed' },
    { name: 'AuthApiError', status: 408, message: 'timeout' },
    { name: 'AuthApiError', status: 429, message: 'rate limit' },
  ];
  for (const error of casos) {
    const r = clasificarAuth({ token: 'jwt', error, user: null });
    assert.equal(r.ok, false, JSON.stringify(error));
    if (r.ok === false) {
      assert.equal(r.status, 503);
      assert.equal(r.code, 'auth_unavailable');
    }
  }
  const thrown = clasificarAuth({ token: 'jwt', error: null, user: null, thrown: true });
  assert.deepEqual(thrown, { ok: false, status: 503, code: 'auth_unavailable' });
});

test('cuenta fuera de la allowlist → 403 admin_forbidden', () => {
  const r = clasificarAuth({
    token: 'jwt',
    error: null,
    user: { email: 'otra@example.com' },
  });
  assert.deepEqual(r, { ok: false, status: 403, code: 'admin_forbidden' });
});

test('admin de la allowlist pasa', () => {
  const r = clasificarAuth({
    token: 'jwt',
    error: null,
    user: { email: 'BMadain@gmail.com' },
  });
  assert.deepEqual(r, { ok: true });
});

test('SQLSTATE 57014 → db_timeout; otros → server_error', () => {
  assert.equal(codigoErrorDb({ code: '57014' }), 'db_timeout');
  assert.equal(codigoErrorDb({ code: '42501' }), 'server_error');
  assert.equal(codigoErrorDb({}), 'server_error');
  assert.equal(codigoErrorDb(null), 'server_error');
});

function hdrs(map: Record<string, string>) {
  const lower = Object.fromEntries(Object.entries(map).map(([k, v]) => [k.toLowerCase(), v]));
  return { get: (n: string) => lower[n.toLowerCase()] ?? null };
}

test('cliente: sin acceso SOLO con admin_forbidden', () => {
  assert.equal(vistaErrorCliente({ status: 403, code: 'admin_forbidden' }).kind, 'forbidden');
  assert.equal(vistaErrorCliente({ status: 403, code: null }).kind, 'rate_limited');
  assert.equal(vistaErrorCliente({ status: 500, code: 'server_error' }).kind, 'temporary');
  assert.equal(vistaErrorCliente({ status: 503, code: 'auth_unavailable' }).kind, 'temporary');
  assert.notEqual(vistaErrorCliente({ status: 403, code: null }).kind, 'forbidden');
  assert.equal(mensajeDeVista({ kind: 'forbidden' }, 'a@b.c'), MSG_SIN_ACCESO('a@b.c'));
});

test('cliente: 500/502/503/504 y red → mensaje temporal', () => {
  for (const status of [500, 502, 503, 504]) {
    assert.equal(vistaErrorCliente({ status }).kind, 'temporary');
  }
  assert.equal(vistaErrorCliente({ status: null, networkError: true }).kind, 'temporary');
  assert.equal(mensajeDeVista({ kind: 'temporary' }), MSG_TEMPORAL);
});

test('cliente: 403/429 sin código de la app, x-vercel-mitigated o Retry-After → límite', () => {
  assert.equal(vistaErrorCliente({ status: 429 }).kind, 'rate_limited');
  assert.equal(
    vistaErrorCliente({ status: 403, headers: hdrs({ 'x-vercel-mitigated': '1' }) }).kind,
    'rate_limited',
  );
  assert.equal(
    vistaErrorCliente({ status: 429, headers: hdrs({ 'Retry-After': '12' }) }).kind,
    'rate_limited',
  );
  assert.equal(
    vistaErrorCliente({ status: 503, code: 'auth_unavailable', headers: hdrs({ 'Retry-After': '12' }) }).kind,
    'temporary',
  );
  assert.equal(mensajeDeVista({ kind: 'rate_limited' }), MSG_LIMITE);
});

test('cliente: 401 pide iniciar sesión de nuevo', () => {
  assert.equal(vistaErrorCliente({ status: 401, code: 'unauthenticated' }).kind, 'unauthenticated');
  assert.equal(mensajeDeVista({ kind: 'unauthenticated' }), MSG_RELOGIN);
});

test('?tab=novedades entra directo y no pide el GET pesado', () => {
  assert.equal(pestanaDesdeQuery('novedades'), 'novedades');
  assert.equal(pestanaDesdeQuery(null), 'titulares');
  assert.equal(pestanaNecesitaPanelPesado('novedades'), false);
  assert.equal(pestanaNecesitaPanelPesado('pagos'), false);
  assert.equal(pestanaNecesitaPanelPesado('titulares'), true);
});
