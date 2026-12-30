import { FIXED_DT, PLAYER_HEIGHT, PLAYER_WIDTH, type PlayerNetState, type SimNetState } from '../engine/PhysicsSim.ts';
import { getActiveEntityBounds, type LevelDefinition, type MovingEntityDef } from '../levels/LevelSchema.ts';
import type { SnapshotDetail } from '../net/GameTransport.ts';
import { betweenTicks } from './FrameBlend.ts';

export interface PartnerPose {
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: -1 | 1;
}

interface Sample {
  tick: number;
  p: PlayerNetState;
  /** Plataforma móvil que lleva al compañero en ese tick. */
  platform: MovingEntityDef | null;
  boxes: ReadonlyArray<{ x: number; y: number }>;
  /** Trampas que habían saltado entonces, y cuándo: de ellas depende dónde está la plataforma. */
  traps: Pick<SimNetState, 'trapBitmask' | 'trapTicks'>;
}

/** Separación entre snapshots mientras no se sabe: la mayor de las dos posibles (1 o 2 ticks). */
const SNAPSHOT_TICKS = 2;
/** Llegadas que se recuerdan para medir la irregularidad de la red (unos 3 s). */
const ARRIVALS = 150;
/** Snapshots que se permite que lleguen demasiado tarde, a cambio de menos retraso. */
const LATE_FRACTION = 0.04;
/** Cuánto se acelera o frena la reproducción para ajustarse: imperceptible. */
const MAX_DRIFT = 0.06;
/** Un desajuste mayor viene de una pausa o un corte: se salta directamente. */
const RESYNC_TICKS = 20;
const MAX_EXTRAPOLATE_TICKS = 4;
const SMOOTH_TAU_S = 0.07;
const SNAP_DISTANCE = 110;
/** Separación (px) y velocidad vertical (px/s) con las que aún se considera subido a una plataforma. */
const RIDING_GAP = 14;
const RIDING_MAX_VY = 320;
/** Tiempo de paso entre la posición recibida y la prevista. */
const NEAR_BLEND_S = 0.2;

/**
 * Cómo se dibuja al compañero (P1) en el móvil del Invitado.
 *
 * Adelantar su posición obliga a suponer que seguirá haciendo lo mismo: cada vez que frena,
 * gira o salta se ve cómo se pasa de largo y vuelve. Aquí se reproduce lo que hizo de verdad,
 * con el retraso justo para que los snapshots irregulares de internet lleguen a tiempo.
 *
 * La física del Invitado sigue usando la posición prevista. Solo se muestra esa cuando uno
 * está sobre el otro (o a punto), porque entonces los dos deben verse en el mismo instante.
 */
export class PartnerView {
  private samples: Sample[] = [];
  private arrivals: number[] = [];
  private run: number | null = null;
  private clock = 0;
  /** `reloj local + base` = tick del Host que se está mostrando. */
  private base = 0;
  private margin = SNAPSHOT_TICKS + 1;
  /** Margen con el que casi siempre hay ya un snapshot a cada lado del instante que se dibuja. */
  private interval = SNAPSHOT_TICKS;
  private near = 0;
  private offset = { x: 0, y: 0 };
  private last: { x: number; y: number } | null = null;
  private boxes: Array<{ x: number; y: number }> = [];
  /** 0: la caja se dibuja donde la vio el Host; 1: donde la siente el jugador propio. */
  private boxNear: number[] = [];

  /**
   * Dónde dibujar una caja. Si la mueve el compañero, en el mismo instante que a él, o se vería
   * avanzar sola por delante; si la mueve el jugador propio, donde la predice su física.
   */
  public boxAt(i: number, frameDt: number, handling: boolean, predicted: { x: number; y: number }): { x: number; y: number } {
    const step = frameDt / NEAR_BLEND_S;
    this.boxNear[i] = Math.max(0, Math.min(1, (this.boxNear[i] ?? 0) + (handling || this.near > 0 ? step : -step)));
    const w = this.boxNear[i] * this.boxNear[i] * (3 - 2 * this.boxNear[i]);
    const seen = this.boxes[i] ?? predicted;
    // Una caja que ha vuelto a su sitio aparece allí, no cruza la sala
    if (Math.hypot(predicted.x - seen.x, predicted.y - seen.y) > SNAP_DISTANCE) return w > 0.5 ? predicted : seen;
    return { x: seen.x + (predicted.x - seen.x) * w, y: seen.y + (predicted.y - seen.y) * w };
  }

  public reset(): void {
    this.samples = [];
    this.arrivals = [];
    this.run = null;
  }

  public receive(snap: SnapshotDetail, level: LevelDefinition): void {
    const { tick, players, trapBitmask, trapTicks } = snap.state;
    if (snap.run !== this.run) {
      this.run = snap.run;
      this.samples = [];
      this.arrivals = [];
      this.base = tick - this.clock - this.margin;
      this.offset = { x: 0, y: 0 };
      this.last = null;
      this.near = 0;
      this.boxes = [];
      this.boxNear = [];
    }
    const newest = this.samples[this.samples.length - 1];
    if (newest && tick <= newest.tick) return; // Host parado: muerte o victoria

    const traps = { trapBitmask, trapTicks };
    this.samples.push({ tick, p: players[0], platform: findPlatform(level, players[0], tick, traps), boxes: snap.state.boxes, traps });
    if (this.samples.length > 60) this.samples.shift();
    if (this.samples.length > 15) this.interval = medianGap(this.samples);
    this.arrivals.push(tick - this.clock);
    if (this.arrivals.length > ARRIVALS) this.arrivals.shift();
  }

  /** `worldTick`: tick en el que se dibujan plataformas y trampas. */
  public update(frameDt: number, worldTick: number, near: boolean, predicted: { x: number; y: number }): PartnerPose | null {
    const dtTicks = frameDt / FIXED_DT;
    this.clock += dtTicks;
    if (this.samples.length === 0) return null;
    this.followNetwork(dtTicks);

    const pose = this.sampleAt(this.clock + this.base, worldTick);
    const step = frameDt / NEAR_BLEND_S;
    this.near = Math.max(0, Math.min(1, this.near + (near ? step : -step)));
    const w = this.near * this.near * (3 - 2 * this.near);

    if (this.last) {
      const dx = this.last.x - pose.x;
      const dy = this.last.y - pose.y;
      // Más de lo que nadie puede moverse en un frame: hueco en la red o cambio de plataforma
      const limit = 12 * Math.max(1, dtTicks);
      const jump = Math.hypot(dx, dy);
      if (jump > limit && jump < SNAP_DISTANCE) {
        this.offset.x += dx;
        this.offset.y += dy;
      }
    }
    this.last = { x: pose.x, y: pose.y };
    const k = Math.exp(-frameDt / SMOOTH_TAU_S);
    this.offset.x *= k;
    this.offset.y *= k;

    const x = pose.x + this.offset.x;
    const y = pose.y + this.offset.y;
    return { ...pose, x: x + (predicted.x - x) * w, y: y + (predicted.y - y) * w };
  }

  private followNetwork(dtTicks: number): void {
    const sorted = this.arrivals.slice().sort((a, b) => a - b);
    const target = sorted[Math.floor(sorted.length * LATE_FRACTION)] - this.interval;
    // Con pocas muestras aún no se conoce la red: sirve el margen que ya funcionaba
    if (sorted.length < 15) return;
    const diff = target - this.base;
    if (Math.abs(diff) > RESYNC_TICKS) this.base = target;
    else this.base += Math.max(-MAX_DRIFT * dtTicks, Math.min(MAX_DRIFT * dtTicks, diff));
    this.margin = sorted[sorted.length >> 1] - this.base;
  }

  private sampleAt(tick: number, worldTick: number): PartnerPose {
    const list = this.samples;
    const newest = list[list.length - 1];
    if (tick >= newest.tick || list.length === 1) {
      const p = newest.p;
      const ahead = p.alive && !newest.platform ? Math.max(0, Math.min(MAX_EXTRAPOLATE_TICKS, tick - newest.tick)) : 0;
      const at = onPlatform(newest, worldTick);
      this.boxes = newest.boxes.slice();
      return { ...p, x: at.x + p.vx * FIXED_DT * ahead, y: at.y + (p.grounded ? 0 : p.vy * FIXED_DT * ahead) };
    }
    let i = list.length - 2;
    while (i > 0 && list[i].tick > tick) i--;
    const a = list[i];
    const b = list[i + 1];
    const t = Math.max(0, Math.min(1, (tick - a.tick) / (b.tick - a.tick)));
    this.boxes = a.boxes.map((box, k) => betweenTicks(box, b.boxes[k] ?? box, t));
    const from = onPlatform(a, worldTick);
    const to = onPlatform(b, worldTick);
    // Un intercambio de posiciones es un salto real, no un recorrido
    if (Math.hypot(b.p.x - a.p.x, b.p.y - a.p.y) > 14 * (b.tick - a.tick)) {
      return t < 1 ? { ...a.p, ...from } : { ...b.p, ...to };
    }
    return { ...(t < 0.5 ? a.p : b.p), x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
  }
}

function medianGap(samples: readonly Sample[]): number {
  const gaps = samples.slice(1).map((s, i) => s.tick - samples[i].tick);
  return gaps.sort((a, b) => a - b)[gaps.length >> 1];
}

function findPlatform(level: LevelDefinition, p: PlayerNetState, tick: number, traps: Sample['traps']): MovingEntityDef | null {
  // Sobre una plataforma que baja, la física alterna entre apoyado y en el aire: ambos van en ella
  if (!p.grounded && Math.abs(p.vy) > RIDING_MAX_VY) return null;
  for (const ent of level.movingEntities ?? []) {
    if (ent.kind !== 'platform') continue;
    const b = getActiveEntityBounds(ent, tick, traps.trapBitmask, traps.trapTicks);
    if (!b) continue;
    const touching =
      Math.abs(p.y + PLAYER_HEIGHT - b.y) < RIDING_GAP || Math.abs(p.y - (b.y + b.h)) < RIDING_GAP;
    if (touching && p.x < b.x + b.w && p.x + PLAYER_WIDTH > b.x) return ent;
  }
  return null;
}

/** Las plataformas se dibujan más adelantadas que el compañero: si va en una, se mueve con ella. */
function onPlatform(s: Sample, worldTick: number): { x: number; y: number } {
  if (!s.platform) return { x: s.p.x, y: s.p.y };
  const { trapBitmask, trapTicks } = s.traps;
  const then = getActiveEntityBounds(s.platform, s.tick, trapBitmask, trapTicks);
  const now = getActiveEntityBounds(s.platform, worldTick, trapBitmask, trapTicks);
  if (!then || !now) return { x: s.p.x, y: s.p.y };
  return { x: s.p.x + now.x - then.x, y: s.p.y + now.y - then.y };
}
