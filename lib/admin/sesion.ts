/**
 * Generación de sesión del panel admin.
 * Cada request, reintento o seguimiento de POST queda atado a {token, gen}.
 * Si la cuenta cambia, esa generación deja de estar vigente y el resultado se ignora.
 */

export type PedidoSesion = {
  token: string;
  gen: number;
};

export type SesionActual = {
  token: string | null;
  gen: number;
};

export function crearGeneracionSesion() {
  let gen = 0;
  let token: string | null = null;
  return {
    actual(): SesionActual {
      return { gen, token };
    },
    pedido(): PedidoSesion | null {
      if (!token) return null;
      return { token, gen };
    },
    cambiar(nuevoToken: string | null) {
      gen += 1;
      token = nuevoToken;
      return this.actual();
    },
    vigente(pedido: PedidoSesion | null | undefined) {
      return puedeAplicarPedido(pedido, { token, gen });
    },
  };
}

export type GeneracionSesion = ReturnType<typeof crearGeneracionSesion>;

/** True solo si el pedido pertenece a la sesión que sigue activa. */
export function puedeAplicarPedido(
  pedido: PedidoSesion | null | undefined,
  actual: SesionActual,
): boolean {
  if (!pedido || !actual.token) return false;
  return pedido.token === actual.token && pedido.gen === actual.gen;
}

/**
 * Aplica éxito o fallo solo si el pedido sigue vigente.
 * Un 403 tardío de la cuenta anterior no puede dejar a la nueva en «sin acceso».
 */
export function aplicarSiVigente<T>(
  pedido: PedidoSesion | null | undefined,
  actual: SesionActual,
  aplicar: () => T,
): T | undefined {
  if (!puedeAplicarPedido(pedido, actual)) return undefined;
  return aplicar();
}

/**
 * Tras un POST (o cualquier request en vuelo): si la sesión cambió,
 * no se corre el seguimiento (GET, alerta, error, setState).
 */
export async function seguirSiVigente<T>(
  pedido: PedidoSesion | null | undefined,
  actual: () => SesionActual,
  followUp: () => Promise<T> | T,
): Promise<T | undefined> {
  if (!puedeAplicarPedido(pedido, actual())) return undefined;
  const result = await followUp();
  if (!puedeAplicarPedido(pedido, actual())) return undefined;
  return result;
}
