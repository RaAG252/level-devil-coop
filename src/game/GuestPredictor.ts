import { FIXED_DT, PhysicsSim, type PredictOptions, type SimEvent } from '../engine/PhysicsSim.ts';
import { emptyInput, inputFromBits, inputToBits, type InputState } from '../input/InputTypes.ts';
import type { LevelDefinition } from '../levels/LevelSchema.ts';
import type { SnapshotDetail } from '../net/GameTransport.ts';
import { betweenTicks, tickBetween } from './FrameBlend.ts';

/** Con más ticks sin confirmar (0,75 s) la red está cortada: esperar en vez de inventar. */
const MAX_UNACKED = 45;
/** Tiempo en el que se disimula una corrección del Host. */
const SMOOTH_TAU_S = 0.07;
const CONTACT_TAU_S = 0.02;
/** Distancias (px) a las que los jugadores se tratan como apilados. */
const STACK_REACH_X = 10;
const STACK_REACH_Y = 60;
const STACK_SINK = 8;
/** Una corrección mayor es un salto real (intercambio, reaparición), no un error que suavizar. */
const SNAP_DISTANCE = 110;

/**
 * Predicción del Invitado. El Host manda, pero sus noticias siempre llegan tarde; comparar al
 * jugador de ahora con esa posición antigua tira de él hacia atrás. Aquí cada snapshot se toma
 * como punto de partida y se repiten encima los inputs que el Host aún no había recibido, con
 * la misma física. Si nada inesperado ocurrió el resultado es idéntico al que ya se veía.
 *
 * Así el Invitado ve plataformas, sierras y láseres en el mismo tick en que el Host aplicará su
 * input: lo que esquiva en su pantalla, lo esquiva en la partida.
 */
export class GuestPredictor {
  public sim: PhysicsSim;
  private readonly offsets = [
    { x: 0, y: 0 },
    { x: 0, y: 0 },
  ];
  /** Dónde estaba todo un tick antes: se dibuja entre ese instante y el actual. */
  private prev = { tick: 0, players: [{ x: 0, y: 0 }, { x: 0, y: 0 }] };
  private latest: SnapshotDetail | null = null;
  private pending = false;
  private run: number | null = null;
  private p1Input: InputState = emptyInput();
  private options: PredictOptions = { confirmedP1: null };
  private nextSeq = 0;
  private unacked: number[] = [];

  constructor(level: LevelDefinition) {
    this.sim = new PhysicsSim(level);
  }

  /** Estado confirmado por el Host, sin predecir nada. */
  public get confirmed(): SnapshotDetail | null {
    return this.latest;
  }

  /** Olvida los snapshots anteriores (Host nuevo o reconectado). */
  public resetLink(): void {
    this.latest = null;
    this.pending = false;
    this.run = null;
    this.unacked = [];
  }

  /** Devuelve false si el snapshot es más viejo que el último recibido. */
  public receive(snap: SnapshotDetail): boolean {
    if (this.latest && snap.serial <= this.latest.serial) return false;
    this.latest = snap;
    this.pending = true;
    return true;
  }

  /** Aplica el último snapshot recibido. Llamar una vez por frame, antes de `advance`. */
  public reconcile(level: LevelDefinition): void {
    const snap = this.latest;
    if (!snap || !this.pending) return;
    this.pending = false;

    const newRun = snap.run !== this.run;
    this.run = snap.run;
    if (newRun) {
      this.sim.loadLevel(level);
      for (const o of this.offsets) o.x = o.y = 0;
    }
    const before = this.sim.players.map((p) => ({ x: p.x, y: p.y, squashX: p.squashX, squashY: p.squashY }));

    const acked = snap.ackSeq - (this.nextSeq - this.unacked.length) + 1;
    if (acked > 0) this.unacked.splice(0, acked);

    this.sim.importNetState(snap.state);
    if (newRun) {
      // Tras reaparecer, el jugador sale del punto de inicio en vez de aparecer ya adelantado
      this.sim.players.forEach((p, i) => Object.assign(before[i], { x: p.x, y: p.y }));
    }
    this.p1Input = snap.p1Input;
    const p1 = snap.state.players[0];
    this.rememberPose();
    this.options = { confirmedP1: { x: p1.x, y: p1.y, w: this.sim.players[0].w, h: this.sim.players[0].h } };
    for (const bits of this.unacked) this.stepOnce(inputFromBits(bits));

    this.sim.players.forEach((p, i) => {
      p.squashX = before[i].squashX;
      p.squashY = before[i].squashY;
      const o = this.offsets[i];
      o.x += before[i].x - p.x;
      o.y += before[i].y - p.y;
      if (Math.hypot(o.x, o.y) > SNAP_DISTANCE) o.x = o.y = 0;
    });
  }

  /** Un tick local con el input recién leído: respuesta inmediata, sin esperar al Host. */
  public advance(input: InputState): SimEvent[] {
    this.rememberPose();
    if (this.unacked.length >= MAX_UNACKED) return [];
    this.unacked.push(inputToBits(input));
    this.nextSeq++;
    return this.latest ? this.stepOnce(input) : [];
  }

  private stepOnce(input: InputState): SimEvent[] {
    // Si aquí P2 ya ha muerto, se queda donde está hasta que el Host lo confirme
    if (this.sim.phase !== 'playing') return [];
    this.rememberPose();
    return this.sim.step(this.p1Input, input, FIXED_DT, this.options);
  }

  private rememberPose(): void {
    this.prev = { tick: this.sim.currentTick, players: this.sim.players.map(({ x, y }) => ({ x, y })) };
  }

  /** Inputs que el Host no ha confirmado: se reenvían todos, así una pérdida se repara sola. */
  public outgoing(): { firstSeq: number; bits: readonly number[] } {
    return { firstSeq: this.nextSeq - this.unacked.length, bits: this.unacked };
  }

  public decay(frameDt: number): void {
    const k = Math.exp(-frameDt / SMOOTH_TAU_S);
    for (const o of this.offsets) {
      o.x *= k;
      o.y *= k;
    }
    if (this.isTouching()) {
      // Uno apoyado en el otro: que la corrección los mueva juntos, sin hueco ni solape entre ellos
      const [partner, own] = this.offsets;
      const join = 1 - Math.exp(-frameDt / CONTACT_TAU_S);
      partner.x += (own.x - partner.x) * join;
      partner.y += (own.y - partner.y) * join;
    }
  }

  private isTouching(): boolean {
    const [a, b] = this.sim.players;
    return Math.abs(a.x - b.x) < a.w && Math.abs(Math.abs(a.y - b.y) - a.h) < 1;
  }

  /** Un jugador está encima del otro, o puede caerle encima en breve. */
  public isStacking(): boolean {
    const [a, b] = this.sim.players;
    const gapX = Math.abs(a.x - b.x) - a.w;
    const gapY = Math.abs(a.y - b.y) - a.h;
    return gapX < STACK_REACH_X && gapY > -STACK_SINK && gapY < STACK_REACH_Y;
  }

  /** `alpha`: fracción transcurrida del tick actual, de 0 a 1. */
  public displayed(i: 0 | 1, alpha = 1): { x: number; y: number } {
    const p = betweenTicks(this.prev.players[i], this.sim.players[i], alpha);
    return { x: p.x + this.offsets[i].x, y: p.y + this.offsets[i].y };
  }

  public displayedTick(alpha: number): number {
    return tickBetween(this.prev.tick, this.sim.currentTick, alpha);
  }
}
