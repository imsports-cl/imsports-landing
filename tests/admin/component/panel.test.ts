import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cambiarSesion,
  click,
  escribir,
  esperar,
  esperarHasta,
  fetchLog,
  json,
  panelOk,
  renderPanel,
  sesion,
  setFetch,
  tokenDe,
} from './harness';
import { MSG_SIN_ACCESO, MSG_TEMPORAL } from '../../../lib/admin/errores';

const A = sesion('user-a', 'tok-a', 'a@example.test');
const B = sesion('user-b', 'tok-b', 'b@example.test');

function panelListoOReintento(texto: string) {
  return texto.includes('Titulares')
    || texto.includes(MSG_TEMPORAL)
    || texto.includes('Reintentar');
}

function atascadoEnCarga(texto: string) {
  return texto.includes('Cargando…') && !panelListoOReintento(texto);
}

test('R4-1 componente: un 403 tardío de A no deja a B en sin acceso', async () => {
  let liberarA: (() => void) | null = null;
  setFetch(async (input, init) => {
    const url = String(input);
    const tok = tokenDe(init);
    if (url.includes('/admin/api/verify') && tok === 'tok-a') {
      await new Promise<void>((r) => { liberarA = r; });
      return json({ code: 'admin_forbidden' }, 403);
    }
    if (url.includes('/admin/api/verify')) return json({ ok: true }, 200);
    return panelOk(tok === 'tok-b' ? 'B' : 'A');
  });

  const panel = await renderPanel(A);
  await esperarHasta(() => typeof liberarA === 'function');
  await cambiarSesion(B);
  liberarA?.();
  const cargoB = await esperarHasta(() => panel.texto().includes('Titulares'), 1200);
  assert.equal(cargoB, true, panel.texto());
  assert.equal(panel.texto().includes(MSG_SIN_ACCESO(B.user.email)), false);
  assert.equal(panel.texto().includes('no tiene acceso'), false);
  await panel.unmount();
});

test('R4-2 componente: un POST de A que termina en B no recarga ni muestra el error de A', async () => {
  let liberarPost: (() => void) | null = null;
  const alerts: string[] = [];
  globalThis.alert = (msg?: string) => { alerts.push(String(msg ?? '')); };

  setFetch(async (input, init) => {
    const url = String(input);
    const method = String(init?.method || 'GET');
    const tok = tokenDe(init);
    if (url.includes('/admin/api/novedades') && method === 'POST') {
      await new Promise<void>((r) => { liberarPost = r; });
      return json({ error: 'falló en A' }, 500);
    }
    if (url.includes('/admin/api/novedades')) {
      return json({ noticias: [], auspiciadores: [] }, 200);
    }
    if (url.includes('/admin/api/verify')) return json({ ok: true }, 200);
    return panelOk(tok === 'tok-b' ? 'B' : 'A');
  });

  const panel = await renderPanel(A);
  await esperarHasta(() => panel.texto().includes('Novedades'));
  const boton = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Novedades'));
  assert.ok(boton);
  await click(boton!);
  const tituloListo = await esperarHasta(() => Boolean(document.querySelector('input[placeholder="Título *"]')));
  assert.equal(tituloListo, true, panel.texto());

  const titulo = document.querySelector('input[placeholder="Título *"]') as HTMLInputElement;
  await escribir(titulo, 'Nota A');
  const publicar = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Publicar');
  assert.ok(publicar);
  await click(publicar!);
  await esperarHasta(() => typeof liberarPost === 'function');

  const corte = fetchLog.length;
  await cambiarSesion(B);
  await esperarHasta(() => panel.texto().includes('Titulares') || panel.texto().includes('Novedades'));
  liberarPost?.();
  await esperar(60);

  const despues = fetchLog.slice(corte);
  assert.equal(despues.some((f) => f.token === 'tok-a'), false, JSON.stringify(despues));
  assert.equal(alerts.some((a) => a.includes('falló en A') || a.includes('No se pudo completar')), false);
  assert.equal(panel.texto().includes('No se pudo confirmar la publicación'), false);
  await panel.unmount();
});

test('PR18-1 componente: A→B→A durante el verify inicial no deja el panel en Cargando', async () => {
  let liberarA: (() => void) | null = null;
  let verifiesA = 0;
  setFetch(async (input, init) => {
    const url = String(input);
    const tok = tokenDe(init);
    if (url.includes('/admin/api/verify') && tok === 'tok-a') {
      verifiesA += 1;
      if (verifiesA === 1) await new Promise<void>((r) => { liberarA = r; });
      return json({ ok: true }, 200);
    }
    if (url.includes('/admin/api/verify')) return json({ ok: true }, 200);
    return panelOk(tok === 'tok-b' ? 'B' : 'A');
  });

  const panel = await renderPanel(A);
  await esperarHasta(() => typeof liberarA === 'function');
  await cambiarSesion(B);
  await esperar(20);
  await cambiarSesion(A);
  liberarA?.();
  const listo = await esperarHasta(() => panelListoOReintento(panel.texto()), 1500);
  assert.equal(listo, true, panel.texto());
  assert.equal(atascadoEnCarga(panel.texto()), false);
  await panel.unmount();
});

test('PR18-1 componente: logout y login con el mismo token durante verify no deja Cargando', async () => {
  let liberarA: (() => void) | null = null;
  let verifiesA = 0;
  setFetch(async (input, init) => {
    const url = String(input);
    const tok = tokenDe(init);
    if (url.includes('/admin/api/verify') && tok === 'tok-a') {
      verifiesA += 1;
      if (verifiesA === 1) await new Promise<void>((r) => { liberarA = r; });
      return json({ ok: true }, 200);
    }
    if (url.includes('/admin/api/verify')) return json({ ok: true }, 200);
    return panelOk('A');
  });

  const panel = await renderPanel(A);
  await esperarHasta(() => typeof liberarA === 'function');
  await cambiarSesion(null);
  await esperarHasta(() => panel.texto().includes('Acceso restringido'));
  await cambiarSesion(A);
  liberarA?.();
  const listo = await esperarHasta(() => panelListoOReintento(panel.texto()), 1500);
  assert.equal(listo, true, panel.texto());
  assert.equal(atascadoEnCarga(panel.texto()), false);
  await panel.unmount();
});
