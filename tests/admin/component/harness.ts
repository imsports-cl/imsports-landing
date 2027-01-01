import { JSDOM } from 'jsdom';
import { mock } from 'node:test';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';

export type SesionFake = {
  access_token: string;
  user: { id: string; email: string };
};

type AuthCb = (event: string, session: SesionFake | null) => void;

const estado = {
  session: null as SesionFake | null,
  authCb: null as AuthCb | null,
};

export const fetchLog: { url: string; method: string; token: string }[] = [];

let fetchImpl: typeof fetch = async () => json({ ok: true }, 200);

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export function tokenDe(init?: RequestInit): string {
  const headers = init?.headers as { Authorization?: string } | undefined;
  const raw = String(headers?.Authorization || '');
  return raw.replace(/^Bearer\s+/i, '');
}

export function sesion(id: string, token: string, email: string): SesionFake {
  return { access_token: token, user: { id, email } };
}

export function setFetch(impl: typeof fetch) {
  fetchImpl = impl;
}

export function panelOk(quien: string) {
  return json({
    quien,
    fechas: [],
    ranking: [],
    registrados: [],
    miembros: [],
    lineup: {
      match: { id: 'm1', fecha: '2026-01-01', hora: null, lugar: null, fase: 'x', cupos: 12, organizador: null },
      mvp_previo: null,
      fecha_previa: null,
      jugadores: [],
      asegurados_sin_confirmar: [],
      cupos_asegurados: [],
      sanciones: [],
      bajados: [],
    },
  }, 200);
}

export { json };

let montado = false;

export async function prepararDom() {
  if (montado) return;
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost/admin',
    pretendToBeVisual: true,
  });
  globalThis.window = dom.window as unknown as Window & typeof globalThis;
  globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Node = dom.window.Node;
  globalThis.MutationObserver = dom.window.MutationObserver;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 0) as unknown as number;
  globalThis.React = React;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.alert = () => {};
  globalThis.confirm = () => true;

  mock.module('@supabase/supabase-js', {
    namedExports: {
      createClient: () => ({
        auth: {
          getSession: async () => ({ data: { session: estado.session } }),
          onAuthStateChange: (cb: AuthCb) => {
            estado.authCb = cb;
            return { data: { subscription: { unsubscribe() {} } } };
          },
          signOut: async () => {
            estado.session = null;
            estado.authCb?.('SIGNED_OUT', null);
          },
          signInWithPassword: async () => ({ error: null }),
          signInWithOAuth: async () => ({}),
        },
      }),
    },
  });

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    fetchLog.push({ url, method: String(init?.method || 'GET'), token: tokenDe(init) });
    return fetchImpl(input, init);
  }) as typeof fetch;

  montado = true;
}

export async function cambiarSesion(session: SesionFake | null) {
  estado.session = session;
  await act(async () => {
    estado.authCb?.(session ? 'SIGNED_IN' : 'SIGNED_OUT', session);
  });
}

export async function renderPanel(session: SesionFake | null) {
  await prepararDom();
  estado.session = session;
  fetchLog.length = 0;
  document.body.innerHTML = '<div id="root"></div>';
  const Page = (await import('../../../app/admin/page')).default;
  const root: Root = createRoot(document.getElementById('root')!);
  await act(async () => {
    root.render(React.createElement(Page));
  });
  await esperar(30);
  return {
    root,
    texto: () => document.body.textContent || '',
    async unmount() {
      await act(async () => { root.unmount(); });
    },
  };
}

export { act };

export async function esperar(ms = 20) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

export async function click(el: Element) {
  await act(async () => {
    (el as HTMLElement).click();
  });
}

export async function escribir(el: HTMLInputElement, valor: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  await act(async () => {
    setter?.call(el, valor);
    el.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
}

export async function esperarHasta(pred: () => boolean, ms = 800) {
  const fin = Date.now() + ms;
  while (Date.now() < fin) {
    if (pred()) return true;
    await esperar(20);
  }
  return pred();
}
