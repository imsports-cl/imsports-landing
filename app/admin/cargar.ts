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

export type ProgresoCarga = {
  fase: 'request' | 'espera';
  intento: number; // 1 o 2 durante la espera del reintento
  segundos: number;
  vista?: VistaError;
};

export type ControlCarga = {
  adelantar: () => void;
  enCurso: () => boolean;
  cancelarPendiente: () => void;
};

export function crearControlCarga(): ControlCarga & {
  _ocupado: boolean;
  _adelantar: (() => void) | null;
  _cancelarEspera: (() => void) | null;
  _cancelado: boolean;
  _promesa: Promise<CargaResult<any>> | null;
  _pendiente: (() => Promise<CargaResult<any>>) | null;
  _token: string | null;
  _gen: number | null;
} {
  const c = {
    _ocupado: false,
    _adelantar: null as (() => void) | null,
    _cancelarEspera: null as (() => void) | null,
    _cancelado: false,
    _promesa: null as Promise<CargaResult<any>> | null,
    _pendiente: null as (() => Promise<CargaResult<any>>) | null,
    _token: null as string | null,
    _gen: null as number | null,
    adelantar() { c._adelantar?.(); },
    enCurso() { return c._ocupado; },
    cancelarPendiente() {
      c._pendiente = null;
      c._cancelado = true;
      const cortar = c._cancelarEspera;
      c._cancelarEspera = null;
      c._adelantar = null;
      cortar?.();
    },
  };
  return c;
}

/** Si hay una carga en curso, deja una sola recarga pendiente y la corre al terminar. */
export async function pedirCargaFresca<T>(
  control: ReturnType<typeof crearControlCarga>,
  correr: () => Promise<CargaResult<T>>,
): Promise<CargaResult<T>> {
  if (control._promesa) {
    control._pendiente = correr as () => Promise<CargaResult<any>>;
    return control._promesa as Promise<CargaResult<T>>;
  }

  control._ocupado = true;
  control._cancelado = false;
  const ciclo = (async () => {
    let result = await correr();
    while (control._pendiente && !control._cancelado) {
      const next = control._pendiente;
      control._pendiente = null;
      result = await next();
    }
    return result;
  })();
  control._promesa = ciclo.finally(() => {
    control._ocupado = false;
    control._promesa = null;
    control._adelantar = null;
  });
  return control._promesa as Promise<CargaResult<T>>;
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
    onProgreso?: (p: ProgresoCarga) => void;
    control?: ReturnType<typeof crearControlCarga>;
    gen?: number;
  },
): Promise<CargaResult<T>> {
  const control = opts?.control;
  const correr = () => ejecutarGet<T>(url, token, opts);
  if (control) {
    const gen = opts?.gen;
    const otraSesion = Boolean(control._promesa) && (
      (control._token != null && control._token !== token)
      || (gen != null && control._gen != null && control._gen !== gen)
    );
    if (otraSesion) {
      control.cancelarPendiente();
      try { await control._promesa; } catch { /* la sesión anterior se ignora */ }
    }
    control._cancelado = false;
    control._token = token;
    if (gen != null) control._gen = gen;
    return pedirCargaFresca(control, correr);
  }
  return correr();
}

async function esperarReintento(
  ms: number,
  onTick: (segundos: number) => void,
  control: ReturnType<typeof crearControlCarga> | undefined,
  sleepImpl?: (ms: number) => Promise<void>,
): Promise<'listo' | 'cancelado'> {
  if (control?._cancelado) return 'cancelado';

  if (sleepImpl) {
    onTick(Math.max(1, Math.ceil(ms / 1000)));
    let cancelado = false;
    await Promise.race([
      sleepImpl(ms),
      new Promise<void>((resolve) => {
        if (!control) return;
        control._adelantar = () => resolve();
        control._cancelarEspera = () => { cancelado = true; resolve(); };
      }),
    ]);
    if (control) {
      control._adelantar = null;
      control._cancelarEspera = null;
    }
    return cancelado || control?._cancelado ? 'cancelado' : 'listo';
  }

  const fin = Date.now() + ms;
  const estado = await new Promise<'listo' | 'cancelado'>((resolve) => {
    let id: ReturnType<typeof setInterval> | null = null;
    const terminar = (motivo: 'listo' | 'cancelado') => {
      if (id) clearInterval(id);
      if (control) {
        control._adelantar = null;
        control._cancelarEspera = null;
      }
      resolve(motivo);
    };
    const tick = () => {
      const left = Math.max(0, Math.ceil((fin - Date.now()) / 1000));
      onTick(left);
      if (left <= 0) terminar('listo');
    };
    if (control) {
      control._adelantar = () => terminar('listo');
      control._cancelarEspera = () => terminar('cancelado');
    }
    tick();
    id = setInterval(tick, 250);
  });
  return estado;
}

async function ejecutarGet<T>(
  url: string,
  token: string,
  opts?: {
    fetchImpl?: FetchLike;
    sleepImpl?: (ms: number) => Promise<void>;
    random?: () => number;
    now?: () => number;
    onProgreso?: (p: ProgresoCarga) => void;
    control?: ReturnType<typeof crearControlCarga>;
  },
): Promise<CargaResult<T>> {
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const sleepImpl = opts?.sleepImpl;
  const random = opts?.random ?? Math.random;
  const now = opts?.now ?? Date.now;
  const control = opts?.control;

  let intento = 0;
  let ultimoFallo: CargaResult<T> | null = null;
  while (true) {
    if (control?._cancelado && ultimoFallo) return ultimoFallo;
    opts?.onProgreso?.({ fase: 'request', intento: intento + 1, segundos: 0 });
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
    ultimoFallo = fail;
    if (control?._cancelado) return fail;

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
    const espera = esperaReintentoMs(intento, retryAfterMs, random);
    const nIntento = intento + 1;
    const esperaEstado = await esperarReintento(
      espera,
      (segundos) => opts?.onProgreso?.({ fase: 'espera', intento: nIntento, segundos, vista }),
      control,
      sleepImpl,
    );
    if (esperaEstado === 'cancelado' || control?._cancelado) return fail;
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
