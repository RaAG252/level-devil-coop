import { emptyInput, inputFromBits, type InputState } from '../input/InputTypes.ts';

/** Sin noticias del Invitado durante estos ticks, su personaje suelta los botones. */
const STARVED_RELEASE_TICKS = 20;
/** Más cola que esto solo es retraso acumulado por un corte: se descarta de golpe. */
const MAX_QUEUED = 14;
/** Más ticks seguidos que estos sin inputs son un corte, no la irregularidad normal de la red. */
const CUT_TICKS = 6;
const FAST_WINDOW_TICKS = 30;
const SLOW_WINDOW_TICKS = 120;

/**
 * Cola de inputs del Invitado en el Host. El Invitado numera su input de cada tick y el Host
 * aplica exactamente uno por tick, para que ambos simulen lo mismo. La cola crece sola cuando
 * la red llega a trompicones y se acorta cuando sobra, para no añadir retraso.
 */
export class InputQueue {
  private queue: number[] = [];
  private lastQueuedSeq = -1;
  private bits = 0;
  private starvedTicks = 0;
  private legacyInput: InputState | null = null;
  private windowTicks = 0;
  private windowMin = Infinity;
  private shrinkBy = 0;

  /** Último tick del Invitado ya aplicado, o -1. */
  public get ackSeq(): number {
    return this.lastQueuedSeq - this.queue.length;
  }

  /** Invitado 1.3.0 o anterior: solo dice qué botones tiene pulsados. */
  public pushLegacy(input: InputState): void {
    this.legacyInput = input;
  }

  public push(firstSeq: number, bits: readonly number[]): void {
    this.legacyInput = null;
    for (let i = 0; i < bits.length; i++) {
      const seq = firstSeq + i;
      if (seq <= this.lastQueuedSeq) continue;
      if (seq > this.lastQueuedSeq + 1) this.queue = []; // Hueco irrecuperable: seguir desde aquí
      this.queue.push(bits[i]);
      this.lastQueuedSeq = seq;
    }
  }

  /** Input que toca aplicar en este tick. */
  public next(): InputState {
    if (this.legacyInput) return this.legacyInput;

    while (this.queue.length > MAX_QUEUED) this.queue.shift();
    const head = this.queue.shift();
    if (head === undefined) {
      this.starvedTicks++;
      if (this.starvedTicks > STARVED_RELEASE_TICKS) this.bits = 0;
    } else {
      // Tras un corte llega todo de golpe: medir desde ya cuánto sobra, para no arrastrar el retraso
      if (this.starvedTicks > CUT_TICKS) this.resetWindow();
      this.starvedTicks = 0;
      this.bits = head;
    }
    this.trackExcess();
    return this.lastQueuedSeq < 0 ? emptyInput() : inputFromBits(this.bits);
  }

  private trackExcess(): void {
    this.windowMin = Math.min(this.windowMin, this.queue.length);
    this.windowTicks++;
    if (this.windowTicks % FAST_WINDOW_TICKS === 0 && this.windowMin >= 3) {
      this.shrinkBy = this.windowMin - 1;
      this.resetWindow();
    } else if (this.windowTicks >= SLOW_WINDOW_TICKS) {
      if (this.windowMin >= 2) this.shrinkBy = 1;
      this.resetWindow();
    }
    // Solo se salta un tick idéntico al que se acaba de aplicar: nunca se pierde una pulsación
    while (this.shrinkBy > 0 && this.queue.length > 0 && this.queue[0] === this.bits) {
      this.queue.shift();
      this.shrinkBy--;
    }
  }

  private resetWindow(): void {
    this.windowTicks = 0;
    this.windowMin = Infinity;
  }
}
