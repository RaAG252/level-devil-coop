/** Más de lo que nadie recorre en un tick: es un salto (reaparición, intercambio), no un movimiento. */
const JUMP_PX = 24;

/**
 * La física avanza a 60 ticks por segundo, pero la pantalla puede ir a 90 o 120 Hz, y ni siquiera
 * a 60 Hz coinciden siempre. Dibujar el último tick tal cual hace que en unos frames no se mueva
 * nada y en otros se avance el doble. Por eso se dibuja un punto intermedio entre los dos últimos.
 */
export function betweenTicks(
  prev: { x: number; y: number },
  cur: { x: number; y: number },
  alpha: number
): { x: number; y: number } {
  const dx = cur.x - prev.x;
  const dy = cur.y - prev.y;
  if (Math.abs(dx) > JUMP_PX || Math.abs(dy) > JUMP_PX) return { x: cur.x, y: cur.y };
  return { x: prev.x + dx * alpha, y: prev.y + dy * alpha };
}

export function tickBetween(prevTick: number, tick: number, alpha: number): number {
  return tick - prevTick === 1 ? prevTick + alpha : tick;
}
