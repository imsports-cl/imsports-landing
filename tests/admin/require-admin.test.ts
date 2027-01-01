import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { requireAdmin, respuestaErrorDb, simularFalloPreview } from '../../lib/admin/require-admin';
import { simHabilitada } from '../../lib/admin/errores';

test('requireAdmin sin token → 401 unauthenticated', async () => {
  const req = new NextRequest('http://localhost/admin/api');
  const r = await requireAdmin(req);
  assert.ok(r.deny);
  assert.equal(r.deny!.status, 401);
  assert.deepEqual(await r.deny!.json(), { code: 'unauthenticated' });
});

test('respuestaErrorDb no expone el mensaje de Postgres', async () => {
  const timeout = respuestaErrorDb({ code: '57014', message: 'canceling statement due to statement timeout' } as any);
  assert.equal(timeout.status, 500);
  assert.deepEqual(await timeout.json(), { code: 'db_timeout' });

  const other = respuestaErrorDb({ code: 'XX000', message: 'secreto interno de postgres' } as any);
  assert.equal(other.status, 500);
  const body = await other.json();
  assert.deepEqual(body, { code: 'server_error' });
  assert.equal(JSON.stringify(body).includes('postgres'), false);
});

test('simulación queda apagada salvo preview exacto o development', () => {
  assert.equal(simHabilitada({ VERCEL_ENV: 'production', NODE_ENV: 'production' }), false);
  assert.equal(simHabilitada({ NODE_ENV: 'test' }), false);
  assert.equal(simHabilitada({}), false);
  assert.equal(simHabilitada({ VERCEL_ENV: 'preview', NODE_ENV: 'production' }), true);
  assert.equal(simHabilitada({ NODE_ENV: 'development' }), true);

  const prevV = process.env.VERCEL_ENV;
  const req = new NextRequest('http://localhost/admin/api?sim=57014');
  try {
    process.env.VERCEL_ENV = 'production';
    if (process.env.NODE_ENV !== 'development') {
      assert.equal(simularFalloPreview(req), null);
    }
    process.env.VERCEL_ENV = 'preview';
    assert.ok(simularFalloPreview(req));
  } finally {
    if (prevV === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = prevV;
  }
});

test('simulación de preview: 57014, 503 y 403 de Vercel', async () => {
  const prev = process.env.VERCEL_ENV;
  process.env.VERCEL_ENV = 'preview';
  try {
    const timeout = simularFalloPreview(new NextRequest('http://localhost/admin/api?sim=57014'));
    assert.ok(timeout);
    assert.equal(timeout!.status, 500);
    assert.deepEqual(await timeout!.json(), { code: 'db_timeout' });

    const down = simularFalloPreview(new NextRequest('http://localhost/admin/api?sim=503'));
    assert.equal(down!.status, 503);
    assert.deepEqual(await down!.json(), { code: 'auth_unavailable' });

    const vercel = simularFalloPreview(new NextRequest('http://localhost/admin/api?sim=vercel403'));
    assert.equal(vercel!.status, 403);
    assert.equal(vercel!.headers.get('Retry-After'), '30');
    assert.equal(vercel!.headers.get('x-vercel-mitigated'), '1');
  } finally {
    if (prev === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = prev;
  }
});
