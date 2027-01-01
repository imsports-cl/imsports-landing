/**
 * GET del panel desde el navegador. Único lugar con reintentos automáticos.
 * Los POST (sobre todo news_create) no pasan por acá.
 */
import {
  debeReintentar,
  esperaReintentoMs,
  retryAfterDeHeaders,
  vistaErrorCliente,
  type VistaError,
} from '../../lib/admin/errores';

/** En preview/local reenvía ?sim= a la API. 57014 solo tumba el GET pesado. */
export function urlAdmin(path: string): string {
  if (typeof window === 'undefined') return path;
  const host = window.location.hostname;
  if (!(host === 'localhost' || host.endsWith('.vercel.app'))) return path;
  const sim = new URLSearchParams(window.location.search).get('sim');
  if (!sim) return path;
  const pesado = path === '/admin/api' || path.startsWith('/admin/api?');
  if ((sim === '57014' || sim === 'db_timeout') && !pesado) return path;
  return path.includes('?') ? `${path}&sim=${encodeURIComponent(sim)}` : `${path}?sim=${encodeURIComponent(sim)}`;
}

export type CargaResult<T> = {
  ok: boolean;
  data?: T;
  status: number | null;
  code: string | null;
  vista: VistaError;
  networkError: boolean;
};

type FetchLike = typeof fetch;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function leerCuerpo(r: Response): Promise<{ json: any; code: string | null }> {
  const text = await r.text().catch(() => '');
  if (!text) return { json: null, code: null };
  try {
    const json = JSON.parse(text);
    const code = typeof json?.code === 'string' ? json.code : null;
    return { json, code };
  } catch {
    return { json: null, code: null };
  }
}

export async function adminGet<T = any>(
  url: string,
  token: string,
  opts?: {
    fetchImpl?: FetchLike;
    sleepImpl?: (ms: number) => Promise<void>;
    random?: () => number;
    now?: () => number;
  },
): Promise<CargaResult<T>> {
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const sleepImpl = opts?.sleepImpl ?? sleep;
  const random = opts?.random ?? Math.random;
  const now = opts?.now ?? Date.now;

  let intento = 0;
  while (true) {
    let status: number | null = null;
    let code: string | null = null;
    let headers: Headers | null = null;
    let networkError = false;
    let json: any = null;

    try {
      const r = await fetchImpl(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      status = r.status;
      headers = r.headers;
      const parsed = await leerCuerpo(r);
      json = parsed.json;
      code = parsed.code;
      if (r.ok) {
        return { ok: true, data: json as T, status: r.status, code, vista: { kind: 'ok' }, networkError: false };
      }
    } catch {
      networkError = true;
    }

    const vista = vistaErrorCliente({ status, code, headers, networkError });
    const fail: CargaResult<T> = { ok: false, status, code, vista, networkError };

    const reintentar = debeReintentar({
      method: 'GET',
      status,
      code,
      headers,
      networkError,
      intento,
    });
    if (!reintentar) return fail;

    const retryAfterMs = retryAfterDeHeaders(headers, now());
    await sleepImpl(esperaReintentoMs(intento, retryAfterMs, random));
    intento += 1;
  }
}

/** POST/mutaciones: un solo intento, nunca reintento automático. */
export async function adminSend(
  url: string,
  token: string,
  init: RequestInit,
): Promise<Response> {
  return fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.headers || {}),
    },
  });
}
