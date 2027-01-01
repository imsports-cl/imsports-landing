'use client';

import { useEffect, useRef } from 'react';
import type { ProgresoCarga } from './cargar';
import {
  MSG_LIMITE,
  MSG_RELOGIN,
  MSG_TEMPORAL,
  textoEsperaReintento,
  type VistaError,
  puedeMoverFocoReintento,
} from '../../lib/admin/errores';

const S = { accent: '#00E676', border: '#2A2A2A', dim: '#9A9A9A' };

export function AvisoCarga({
  vista, box, progreso, onRetry, onRelogin, onNovedades, restaurarFoco,
}: {
  vista: VistaError;
  box: React.CSSProperties;
  progreso?: ProgresoCarga | null;
  onRetry: () => void;
  onRelogin: () => void;
  onNovedades?: () => void;
  restaurarFoco?: boolean;
}) {
  const texto = vista.kind === 'rate_limited' ? MSG_LIMITE
    : vista.kind === 'unauthenticated' ? MSG_RELOGIN
    : MSG_TEMPORAL;
  const enRequest = progreso?.fase === 'request';
  const enEspera = progreso?.fase === 'espera';
  const btnRef = useRef<HTMLButtonElement>(null);
  const avisoRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!restaurarFoco) return;
    const activo = typeof document !== 'undefined' ? document.activeElement : null;
    const body = typeof document !== 'undefined' ? document.body : null;
    if (!puedeMoverFocoReintento(activo, btnRef.current, body)) return;
    if (enRequest) avisoRef.current?.focus();
    else btnRef.current?.focus();
  }, [enRequest, restaurarFoco, vista.kind]);

  return (
    <div ref={avisoRef} tabIndex={-1} style={{ ...box, maxWidth: 460, margin: '40px auto', textAlign: 'center' }}>
      <p role="alert" style={{ margin: '0 0 16px' }}>{texto}</p>
      {enEspera && (
        <p aria-live="off" style={{ color: S.dim, fontSize: 13, margin: '0 0 12px' }}>
          {textoEsperaReintento(progreso!.segundos, progreso!.intento)}
        </p>
      )}
      {vista.kind === 'unauthenticated' ? (
        <button ref={btnRef} onClick={onRelogin} style={{ background: S.accent, color: '#0A0A0A', border: 'none', borderRadius: 10, padding: '10px 18px', fontWeight: 800, cursor: 'pointer' }}>
          Iniciar sesión
        </button>
      ) : (
        <button
          ref={btnRef}
          onClick={() => { if (!enRequest) onRetry(); }}
          disabled={enRequest}
          style={{ background: S.accent, color: '#0A0A0A', border: 'none', borderRadius: 10, padding: '10px 18px', fontWeight: 800, cursor: enRequest ? 'default' : 'pointer', opacity: enRequest ? 0.7 : 1 }}
        >
          {enRequest ? 'Reintentando…' : enEspera ? 'Reintentar ahora' : 'Reintentar'}
        </button>
      )}
      {onNovedades && (
        <div style={{ marginTop: 12 }}>
          <button onClick={onNovedades} style={{ background: 'none', border: `1px solid ${S.border}`, color: S.accent, borderRadius: 10, padding: '8px 14px', fontWeight: 700, cursor: 'pointer' }}>
            Ir a Novedades
          </button>
        </div>
      )}
    </div>
  );
}
