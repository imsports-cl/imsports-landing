/**
 * Mapeo de errores del panel admin y política de reintentos.
 * Sin dependencias de Next ni del DOM: lo usan el servidor, el cliente y los tests.
 */

export const ADMINS = ['bmadain@gmail.com', 'pablo.ibanezd@gmail.com'] as const;

export type CodigoAdmin =
  | 'auth_unavailable'
  | 'unauthenticated'
  | 'admin_forbidden'
  | 'db_timeout'
  | 'server_error';

export type FalloAuth = {
  name?: string;
  status?: number;
  message?: string;
  code?: string;
} | null;

export type UsuarioAuth = { email?: string | null } | null;

export type ResultadoAuth =
  | { ok: true }
  | { ok: false; status: 401 | 403 | 503; code: 'unauthenticated' | 'admin_forbidden' | 'auth_unavailable' };

const MSG_RED = /fetch failed|network|timeout|timed out|econnreset|enotfound|socket|aborted|unavailable/i;

/** True si getUser falló por red, timeout o 5xx (no por token inválido). */
export function esFalloAuthTemporal(error: FalloAuth): boolean {
  if (!error) return false;
  if (error.name === 'AuthRetryableFetchError') return true;
  const status = error.status;
  if (status == null || status === 0) return true;
  if (status === 408 || status === 425 || status === 429 || status >= 500) return true;
  if (typeof error.message === 'string' && MSG_RED.test(error.message) && status !== 401 && status !== 403) {
    return true;
  }
  return false;
}

export function clasificarAuth(opts: {
  token: string;
  error: FalloAuth;
  user: UsuarioAuth;
  thrown?: boolean;
}): ResultadoAuth {
  if (!opts.token) return { ok: false, status: 401, code: 'unauthenticated' };
  if (opts.thrown) return { ok: false, status: 503, code: 'auth_unavailable' };
  if (opts.error) {
    if (esFalloAuthTemporal(opts.error)) {
      return { ok: false, status: 503, code: 'auth_unavailable' };
    }
    return { ok: false, status: 401, code: 'unauthenticated' };
  }
  const email = opts.user?.email?.toLowerCase();
  if (!opts.user || !email) return { ok: false, status: 401, code: 'unauthenticated' };
  if (!(ADMINS as readonly string[]).includes(email)) {
    return { ok: false, status: 403, code: 'admin_forbidden' };
  }
  return { ok: true };
}

export function codigoErrorDb(err: { code?: string | number | null } | null | undefined): 'db_timeout' | 'server_error' {
  return String(err?.code ?? '') === '57014' ? 'db_timeout' : 'server_error';
}

export type HeadersLike = { get(name: string): string | null };

export type EntradaCliente = {
  status: number | null;
  code?: string | null;
  headers?: HeadersLike | null;
  networkError?: boolean;
};

export type VistaError =
  | { kind: 'ok' }
  | { kind: 'forbidden' }
  | { kind: 'unauthenticated' }
  | { kind: 'rate_limited' }
  | { kind: 'temporary' };

export const MSG_SIN_ACCESO = (email: string) =>
  `Tu cuenta (${email}) no tiene acceso a este panel.`;
export const MSG_TEMPORAL = 'No pudimos cargar el panel por un problema temporal.';
export const MSG_LIMITE = 'El servicio limitó el acceso por un momento. Intenta de nuevo en 30 segundos.';
export const MSG_RELOGIN = 'Tu sesión expiró o no es válida. Vuelve a iniciar sesión.';
export const MSG_PUBLICAR =
  'No se pudo confirmar la publicación. Revisa la lista antes de volver a publicar: si ya aparece, no la publiques de nuevo.';
export const MSG_NOTICIAS = 'No pudimos cargar las noticias.';
export const MSG_PUBLICAR_OTRA_VEZ = 'Ya revisé la lista, publicar igual';
export const MSG_PUBLICAR_CONFIRMAR =
  '¿Revisaste la lista y la noticia no aparece? Si la publicas de nuevo, podría quedar duplicada y enviar otra notificación push a todos los usuarios.';
export const MSG_LISTA = 'No se pudo cargar esta lista.';

export function debeEnfocarTrasCarga(origen: 'auto' | 'usuario'): boolean {
  return origen === 'usuario';
}

const TEXTO_REINTENTO = /^(Reintentar|Reintentar ahora|Reintentando…)$/;

/** Tras un reintento, solo mover el foco si sigue en el botón o en el body. */
export function puedeMoverFocoReintento(
  activo: { textContent?: string | null } | null | undefined,
  boton: unknown,
  body: unknown,
): boolean {
  if (activo == null || activo === body) return true;
  if (boton != null && activo === boton) return true;
  if (boton == null) {
    const texto = typeof activo.textContent === 'string' ? activo.textContent.trim() : '';
    if (TEXTO_REINTENTO.test(texto)) return true;
  }
  return false;
}

export function estadoVisibleTrasCambioSesion<T>(
  estado: T,
  claveAnterior: string | null,
  claveNueva: string | null,
  vacio: T,
): T {
  return claveAnterior === claveNueva ? estado : vacio;
}

export function puedeAplicarRespuesta(tokenPedido: string, tokenActual: string | null): boolean {
  return Boolean(tokenActual) && tokenPedido === tokenActual;
}

export function claveSesion(session: { user?: { id?: string } | null; access_token?: string } | null): string | null {
  if (!session?.access_token) return null;
  return `${session.user?.id || ''}|${session.access_token}`;
}

export function verifyListoParaToken(verifyTok: string | null, token: string | null | undefined): boolean {
  return Boolean(token) && verifyTok === token;
}


export function textoEsperaReintento(segundos: number, intento: number): string {
  return `Volveremos a intentar en ${segundos} segundos (intento ${intento} de 2).`;
}

/** Candado sincrónico: el segundo llamado concurrente no entra. */
export function crearLockSincrono() {
  let ocupado = false;
  return {
    tomar(): boolean {
      if (ocupado) return false;
      ocupado = true;
      return true;
    },
    soltar() { ocupado = false; },
    ocupado() { return ocupado; },
  };
}

export function simHabilitada(env: { VERCEL_ENV?: string; NODE_ENV?: string } = process.env): boolean {
  return env.VERCEL_ENV === 'preview' || env.NODE_ENV === 'development';
}

function header(headers: HeadersLike | null | undefined, name: string): string | null {
  if (!headers) return null;
  return headers.get(name) ?? headers.get(name.toLowerCase());
}

function tieneCodigoApp(code: string | null | undefined): boolean {
  return code === 'auth_unavailable'
    || code === 'unauthenticated'
    || code === 'admin_forbidden'
    || code === 'db_timeout'
    || code === 'server_error';
}

/** Interpreta status/código/headers de una respuesta del panel. */
export function vistaErrorCliente(e: EntradaCliente): VistaError {
  if (e.networkError || e.status == null) return { kind: 'temporary' };
  if (e.status >= 200 && e.status < 300) return { kind: 'ok' };

  if (e.code === 'admin_forbidden') return { kind: 'forbidden' };
  if (e.status === 401 || e.code === 'unauthenticated') return { kind: 'unauthenticated' };

  const mitigated = header(e.headers, 'x-vercel-mitigated');
  const retryAfter = header(e.headers, 'retry-after');
  if (e.status === 403 || e.status === 429) {
    if (mitigated || retryAfter || !tieneCodigoApp(e.code)) return { kind: 'rate_limited' };
  }
  if (mitigated) return { kind: 'rate_limited' };

  if (e.status === 500 || e.status === 502 || e.status === 503 || e.status === 504) {
    return { kind: 'temporary' };
  }
  if (e.code === 'auth_unavailable' || e.code === 'db_timeout' || e.code === 'server_error') {
    return { kind: 'temporary' };
  }
  return { kind: 'temporary' };
}

export function mensajeDeVista(vista: VistaError, email?: string | null): string {
  if (vista.kind === 'forbidden') return MSG_SIN_ACCESO(email || '');
  if (vista.kind === 'unauthenticated') return MSG_RELOGIN;
  if (vista.kind === 'rate_limited') return MSG_LIMITE;
  if (vista.kind === 'temporary') return MSG_TEMPORAL;
  return '';
}

export const MAX_REINTENTOS_GET = 2;
export const TOPE_RETRY_AFTER_MS = 30_000;

export type PedidoReintento = {
  method: string;
  status: number | null;
  code?: string | null;
  headers?: HeadersLike | null;
  networkError?: boolean;
  intento: number; // 0 = primer fallo, 1 = segundo fallo
};

export function parseRetryAfterMs(raw: string | null | undefined, now = Date.now()): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return Math.max(0, Math.round(Number(trimmed) * 1000));
  }
  const when = Date.parse(trimmed);
  if (Number.isNaN(when)) return null;
  return Math.max(0, when - now);
}

export function retryAfterDeHeaders(headers: HeadersLike | null | undefined, now = Date.now()): number | null {
  return parseRetryAfterMs(header(headers, 'retry-after'), now);
}

/** Reintentos solo en GET. Nunca 401 ni admin_forbidden. POST jamás. */
export function debeReintentar(p: PedidoReintento): boolean {
  if (p.method.toUpperCase() !== 'GET') return false;
  if (p.intento >= MAX_REINTENTOS_GET) return false;
  if (p.status === 401 || p.code === 'unauthenticated') return false;
  if (p.code === 'admin_forbidden') return false;

  if (p.networkError || p.status == null) return true;
  if (p.status === 500 || p.status === 502 || p.status === 503 || p.status === 504) return true;

  const vista = vistaErrorCliente({
    status: p.status,
    code: p.code,
    headers: p.headers,
    networkError: p.networkError,
  });
  return vista.kind === 'rate_limited' || vista.kind === 'temporary';
}

/**
 * Espera antes del reintento `intento` (0 → ~5 s, 1 → ~15 s) con jitter.
 * Si hay Retry-After, se respeta con tope 30 s.
 */
export function esperaReintentoMs(
  intento: number,
  retryAfterMs: number | null,
  random: () => number = Math.random,
): number {
  if (retryAfterMs != null) return Math.min(Math.max(0, retryAfterMs), TOPE_RETRY_AFTER_MS);
  const base = intento <= 0 ? 5_000 : 15_000;
  const jitter = intento <= 0 ? 1_000 : 2_000;
  return base + Math.floor(random() * jitter);
}

export function pestanaDesdeQuery(raw: string | null | undefined):
  'titulares' | 'pagos' | 'ranking' | 'registrados' | 'moderacion' | 'novedades' {
  const t = (raw || '').toLowerCase();
  if (t === 'pagos' || t === 'ranking' || t === 'registrados' || t === 'moderacion' || t === 'novedades') {
    return t;
  }
  return 'titulares';
}

export function pestanaNecesitaPanelPesado(
  tab: 'titulares' | 'pagos' | 'ranking' | 'registrados' | 'moderacion' | 'novedades',
): boolean {
  return tab === 'titulares' || tab === 'ranking' || tab === 'registrados';
}
