/**
 * Resolutor de niveles: busca, con la física real de PhysicsSim, una secuencia de
 * inputs con la que los dos jugadores terminan el nivel. El plan de cada nivel solo
 * orienta la búsqueda; lo que demuestra que el nivel se puede terminar es que la
 * grabación resultante, reproducida desde cero, acaba en victoria.
 */
import { FIXED_DT, PhysicsSim, type BoxState, type PlayerState } from '../../src/engine/PhysicsSim.ts';
import type { KeyPlace } from '../../src/engine/TriggerEngine.ts';
import {
  GRID_COLS,
  GRID_ROWS,
  TILE_SIZE,
  getActiveEntityBounds,
  getLethalBox,
  isSolidFor,
  type LevelDefinition,
  type MovingEntityDef,
} from '../../src/levels/LevelSchema.ts';
import type { InputState } from '../../src/input/InputTypes.ts';

/** Destino en celdas: el jugador `who` debe quedar apoyado dentro del rectángulo (2: los dos, corriendo a la vez). */
export interface PlanStep {
  who: 0 | 1 | 2;
  col: number;
  row: number;
  w: number;
  h: number;
  /** Lo tiene que hacer ese jugador (por su color), también con los papeles cambiados. */
  fixed?: boolean;
  /** El otro suelta los mandos: va encima y se deja llevar, en vez de volver a su sitio. */
  carry?: boolean;
  /** Quien debe acabar en el rectángulo es esta caja, no el jugador. */
  box?: number;
  /** Se termina en cuanto ocurre esto, aunque no se llegue al sitio. */
  until?: Until;
}

/** Un trigger salta o deja de estar activo, o una llave pasa a estar en uno de esos sitios. */
export type Until = { bit: number; on: boolean } | { key: number; at: KeyPlace[] };

function happened(sim: PhysicsSim, u: Until): boolean {
  return 'key' in u ? u.at.includes(sim.keys[u.key]) : ((sim.trapBitmask & (1 << u.bit)) !== 0) === u.on;
}

/** Un byte por tick: bits 0-2 = P1 (izq, der, salto); bits 3-5 = P2. */
export type Recording = number[];

const DECISION_TICKS = 5;
const ACTIONS = [2, 1, 0, 6, 5, 4]; // der, izq, quieto, y las tres con salto
const PX_PER_TICK = 195 / 60;

const INPUTS: InputState[] = Array.from({ length: 8 }, (_, b) => ({
  left: (b & 1) !== 0,
  right: (b & 2) !== 0,
  jump: (b & 4) !== 0,
}));

export function inputsFromByte(b: number): [InputState, InputState] {
  return [INPUTS[b & 7], INPUTS[(b >> 3) & 7]];
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type AnySim = any;

interface Snap {
  p0: PlayerState;
  p1: PlayerState;
  mask: number;
  derived: unknown;
  phase: string;
  deaths: number;
  bp: Record<string, boolean>;
  bwp: Record<string, boolean>;
  tick: number;
  rt: number;
  jc: number;
  jt: number[];
  pd: Record<number, number>;
  tt: Record<number, number>;
  boxes: BoxState[];
  levers: boolean[];
  keys: KeyPlace[];
  touching: boolean;
}

export function save(sim: PhysicsSim): Snap {
  const s = sim as AnySim;
  return {
    p0: { ...sim.players[0] },
    p1: { ...sim.players[1] },
    mask: sim.trapBitmask,
    derived: sim.derived,
    phase: sim.phase,
    deaths: sim.deaths,
    bp: { ...sim.buttonPressed },
    bwp: { ...sim.buttonWasPressed },
    tick: sim.currentTick,
    rt: s.respawnTimer,
    jc: s.jumpCount,
    jt: s.jumpTicks.slice(),
    pd: { ...s.pendingDelays },
    tt: { ...sim.trapTicks },
    boxes: sim.boxes.map((b) => ({ ...b })),
    levers: sim.leverRight.slice(),
    keys: sim.keys.slice(),
    touching: s.touching,
  };
}

export function restore(sim: PhysicsSim, st: Snap): void {
  const s = sim as AnySim;
  sim.players = [{ ...st.p0 }, { ...st.p1 }];
  sim.trapBitmask = st.mask;
  s.derived = st.derived;
  s.phase = st.phase;
  sim.deaths = st.deaths;
  sim.buttonPressed = { ...st.bp };
  sim.buttonWasPressed = { ...st.bwp };
  sim.currentTick = st.tick;
  s.respawnTimer = st.rt;
  s.jumpCount = st.jc;
  s.jumpTicks = st.jt.slice();
  s.pendingDelays = { ...st.pd };
  sim.trapTicks = { ...st.tt };
  sim.boxes = st.boxes.map((b) => ({ ...b }));
  sim.leverRight = st.levers.slice();
  sim.keys = st.keys.slice();
  s.touching = st.touching;
}

/** El compañero que espera se queda en su sitio, compensando viento, hielo y controles espejo. */
export function holdByte(sim: PhysicsSim, who: 0 | 1, anchorX: number): number {
  const p = sim.players[who];
  const drift = p.x + p.vx * 0.05 - anchorX;
  if (Math.abs(drift) < 4) return 0;
  const wantLeft = drift > 0;
  return wantLeft !== sim.derived.controlsInverted ? 1 : 2;
}

/** Margen de seguridad: la ruta no puede pasar rozando pinchos o sierras. */
function tooClose(sim: PhysicsSim, p: PlayerState, margin: number): boolean {
  const s = sim as AnySim;
  const g = sim.derived.gravityInverted;
  const box = { x: p.x - margin, y: p.y - (g ? 0 : margin), w: p.w + margin * 2, h: p.h + margin };
  if (s.touchesSpike(box)) return true;
  for (const ent of sim.level.movingEntities ?? []) {
    if (ent.kind === 'platform') continue;
    const b = getActiveEntityBounds(ent, sim.currentTick, sim.trapBitmask, sim.trapTicks);
    if (!b) continue;
    if (ent.kind !== 'saw') {
      const k = getLethalBox(ent, b);
      if (box.x < k.x + k.w && box.x + box.w > k.x && box.y < k.y + k.h && box.y + box.h > k.y) return true;
      continue;
    }
    const d = Math.hypot(p.x + p.w / 2 - b.x - b.w / 2, p.y + p.h / 2 - b.y - b.h / 2);
    if (d < Math.min(b.w, b.h) * 0.42 + 9 + margin + 1) return true;
  }
  return false;
}

/** Distancia por celdas hasta el destino (atravesar un sólido es caro, no imposible: puede abrirse). */
function distanceField(tiles: string[][], cells: Array<[number, number]>, who: 0 | 1 | null): Float64Array {
  const solid = (ch: string): boolean => isSolidFor(ch, who);
  const n = GRID_COLS * GRID_ROWS;
  const dist = new Float64Array(n).fill(1e9);
  const buckets: number[][] = [];
  const push = (i: number, d: number) => {
    const k = Math.round(d * 5);
    (buckets[k] ??= []).push(i);
  };
  for (const [c, r] of cells) {
    if (c < 0 || c >= GRID_COLS || r < 0 || r >= GRID_ROWS) continue;
    dist[r * GRID_COLS + c] = 0;
    push(r * GRID_COLS + c, 0);
  }
  for (let k = 0; k < buckets.length; k++) {
    const b = buckets[k];
    if (!b) continue;
    for (let q = 0; q < b.length; q++) {
      const i = b[q];
      if (Math.round(dist[i] * 5) !== k) continue;
      const c = i % GRID_COLS;
      const r = (i - c) / GRID_COLS;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (dr === 0 && dc === 0) continue;
          const nc = c + dc;
          const nr = r + dr;
          if (nc < 0 || nc >= GRID_COLS || nr < 0 || nr >= GRID_ROWS) continue;
          if (dr !== 0 && dc !== 0 && (solid(tiles[r][nc]) || solid(tiles[nr][c]))) continue;
          const step = (dr !== 0 && dc !== 0 ? 1.4 : 1) * (solid(tiles[nr][nc]) ? 7 : 1);
          const nd = dist[i] + step;
          const ni = nr * GRID_COLS + nc;
          if (nd < dist[ni] - 1e-9) {
            dist[ni] = nd;
            push(ni, nd);
          }
        }
      }
    }
  }
  return dist;
}

interface Node {
  snap: Snap;
  parent: Node | null;
  bytes: number[];
  g: number;
  f: number;
}

class Heap {
  private a: Node[] = [];
  get size(): number {
    return this.a.length;
  }
  push(n: Node): void {
    const a = this.a;
    let i = a.length;
    a.push(n);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].f <= n.f) break;
      a[i] = a[p];
      i = p;
    }
    a[i] = n;
  }
  pop(): Node {
    const a = this.a;
    const top = a[0];
    const last = a.pop()!;
    if (a.length > 0) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= a.length) break;
        if (c + 1 < a.length && a[c + 1].f < a[c].f) c++;
        if (a[c].f >= last.f) break;
        a[i] = a[c];
        i = c;
      }
      a[i] = last;
    }
    return top;
  }
}

export interface SearchOptions {
  maxNodes?: number;
  margin?: number;
  /** Los dos con los mismos inputs, también camino de la puerta. */
  duo?: boolean;
}

/** Con la cuerda, los dos tienen que ir a la puerta a la vez. */
const isRoped = (level: LevelDefinition): boolean => level.triggers.some((t) => t.condition.type === 'onPlayerSeparated');

/**
 * Lleva a `who` hasta el destino (o hasta la puerta si `step` es null) mientras el otro espera.
 * Deja `sim` en el estado final y devuelve los inputs, o null si no encuentra ruta.
 */
export function searchStep(
  sim: PhysicsSim,
  who: 0 | 1,
  step: PlanStep | null,
  opts: SearchOptions = {}
): Recording | null {
  const maxNodes = opts.maxNodes ?? 25000;
  const margin = opts.margin ?? 3;
  const other = (1 - who) as 0 | 1;
  const shift = who === 0 ? 0 : 3;
  const oshift = 3 - shift;
  const duo = step?.who === 2 || opts.duo === true;
  const boxGoal = step?.box;
  const dynamic =
    (sim.level.movingEntities ?? []).some((e) => !e.motion) ||
    (sim.level.lasers?.length ?? 0) > 0 ||
    sim.level.triggers.some((t) => t.condition.type === 'onTimer');
  const strikes = (sim.level.movingEntities ?? []).filter((e) => e.motion);
  const fields = new Map<string, Float64Array>();
  const anchor0 = sim.players[other].x;

  const field = (forWho: 0 | 1 | null): Float64Array => {
    const g = sim.derived.goal;
    const key = `${sim.trapBitmask}/${forWho}`;
    let f = fields.get(key);
    if (!f) {
      const cells: Array<[number, number]> = [];
      if (step) {
        for (let r = step.row; r < step.row + step.h; r++)
          for (let c = step.col; c < step.col + step.w; c++) cells.push([c, r]);
      } else {
        cells.push([g.col, g.row]);
      }
      f = distanceField(sim.derived.tiles, cells, forWho);
      fields.set(key, f);
    }
    return f;
  };
  const cellsAway = (o: { x: number; y: number; w: number; h: number }, forWho: 0 | 1 | null): number => {
    const c = Math.max(0, Math.min(GRID_COLS - 1, Math.floor((o.x + o.w / 2) / TILE_SIZE)));
    const r = Math.max(0, Math.min(GRID_ROWS - 1, Math.floor((o.y + o.h / 2) / TILE_SIZE)));
    return field(forWho)[r * GRID_COLS + c];
  };
  const heuristic = (): number => {
    if (boxGoal !== undefined) return pushCost(boxGoal);
    return duo ? Math.max(cost(who), cost(other)) : cost(who);
  };
  const cost = (i: 0 | 1): number => (cellsAway(sim.players[i], i) * TILE_SIZE) / PX_PER_TICK;
  /** Lo que le falta a la caja, a paso de empujar, más lo que tarda el jugador en ponerse detrás. */
  const pushCost = (k: number): number => {
    const box = sim.boxes[k];
    const p = sim.players[who];
    const dir = Math.sign((step!.col + step!.w / 2) * TILE_SIZE - box.x - box.w / 2) || 1;
    const behind = dir > 0 ? p.x + p.w - box.x : box.x + box.w - p.x;
    return (cellsAway(box, null) * TILE_SIZE) / 1.8 + (behind <= 1 ? -behind : behind + box.w + 60) / PX_PER_TICK;
  };
  const inside = (o: { x: number; y: number; w: number; h: number }): boolean => {
    const cx = o.x + o.w / 2;
    const cy = o.y + o.h / 2;
    return (
      cx > step!.col * TILE_SIZE + 6 &&
      cx < (step!.col + step!.w) * TILE_SIZE - 6 &&
      cy > step!.row * TILE_SIZE &&
      cy < (step!.row + step!.h) * TILE_SIZE
    );
  };
  const reached = (): boolean => {
    if (step?.until && sim.phase === 'playing') return happened(sim, step.until) && sim.players[who].grounded && Math.abs(sim.players[who].vx) < 10;
    if (boxGoal !== undefined) return sim.phase === 'playing' && sim.boxes[boxGoal].vy === 0 && inside(sim.boxes[boxGoal]) && sim.players[who].grounded;
    return duo ? arrived(who) && arrived(other) : arrived(who);
  };
  const arrived = (i: 0 | 1): boolean => {
    if (sim.phase === 'won') return true;
    if (sim.phase !== 'playing') return false;
    const p = sim.players[i];
    if (!p.grounded && !sim.derived.autoJump) return false;
    return step ? inside(p) : p.inGoal;
  };
  const partnerByte = (anchor: number): number => (step?.carry ? 0 : holdByte(sim, other, anchor));
  /** Al llegar, el sitio debe ser seguro: 40 ticks quietos sin que muera nadie. */
  const settles = (): boolean => {
    if (sim.phase === 'won') return true;
    const st = save(sim);
    const ax = sim.players[who].x;
    const ox = sim.players[other].x;
    let ok = true;
    for (let i = 0; i < 40 && ok; i++) {
      const b = (holdByte(sim, who, ax) << shift) | (holdByte(sim, other, ox) << oshift);
      const [a, c] = inputsFromByte(b);
      sim.step(a, c, FIXED_DT);
      if ((sim.phase as string) === 'respawning') ok = false;
    }
    if (ok && step?.until && !happened(sim, step.until)) ok = false;
    restore(sim, st);
    return ok;
  };
  const farFromAll = (e: MovingEntityDef): boolean => {
    const b = getActiveEntityBounds(e, sim.currentTick, sim.trapBitmask, sim.trapTicks);
    return !b || sim.players.every((p) => Math.abs(p.y - b.y) > 4 * TILE_SIZE);
  };
  const keyOf = (): string => {
    const p = sim.players[who];
    const pend = (sim as AnySim).pendingDelays as Record<number, number>;
    let pk = '';
    for (const k in pend) pk += `${k}:${pend[k] >> 3};`;
    // Lo que se mueve tras saltar una trampa solo importa mientras dura.
    for (const e of strikes) {
      const at = sim.trapTicks[e.triggerBit!];
      if (e.w >= 10 && farFromAll(e)) continue; // La marea aún queda lejos
      if (at !== undefined && sim.currentTick - at <= e.periodTicks) pk += `m${e.triggerBit}:${(sim.currentTick - at) >> 2};`;
    }
    if (duo || step?.carry) {
      const q = sim.players[other];
      pk += `${Math.round(q.x / 8)},${Math.round(q.y / 8)},${Math.round(q.vy / 120)}`;
    }
    for (const b of sim.boxes) pk += `c${Math.round(b.x / 6)},${Math.round(b.y / 10)}`;
    if (sim.leverRight.length + sim.keys.length > 0) pk += `${sim.leverRight.map(Number).join('')}${sim.keys.join('')}`;
    return `${Math.round(p.x / 6)},${Math.round(p.y / 6)},${Math.round(p.vy / 90)},${
      p.onIce ? Math.round(p.vx / 50) : ''
    },${p.grounded ? 1 : 0}${p.coyoteTimer > 0 ? 1 : 0}${p.prevJump ? 1 : 0},${sim.trapBitmask},${pk},${
      dynamic ? sim.currentTick >> 3 : ''
    }`;
  };

  const start: Node = { snap: save(sim), parent: null, bytes: [], g: 0, f: 0 };
  const finish = (n: Node): Recording => {
    const parts: number[][] = [];
    for (let k: Node | null = n; k; k = k.parent) parts.push(k.bytes);
    parts.reverse();
    return parts.flat();
  };
  if (reached() && settles()) return [];

  const seen = new Set<string>([keyOf()]);
  const heap = new Heap();
  heap.push(start);
  let expanded = 0;
  while (heap.size > 0 && expanded < maxNodes) {
    const node = heap.pop();
    expanded++;
    for (const act of ACTIONS) {
      restore(sim, node.snap);
      let anchor = anchor0;
      const bytes: number[] = [];
      let dead = false;
      let done = false;
      for (let t = 0; t < DECISION_TICKS; t++) {
        const ox = sim.players[other].x;
        if (Math.abs(ox - anchor) > 60) anchor = ox; // intercambio o plataforma
        const b = (act << shift) | ((duo ? act : partnerByte(anchor)) << oshift);
        const [a, c] = inputsFromByte(b);
        sim.step(a, c, FIXED_DT);
        bytes.push(b);
        if (sim.phase === 'won') {
          done = true;
          break;
        }
        if (sim.phase !== 'playing' || tooClose(sim, sim.players[who], margin) || (duo && tooClose(sim, sim.players[other], margin))) {
          dead = true;
          break;
        }
      }
      if (dead) continue;
      const key = keyOf();
      if (!done && seen.has(key)) continue;
      seen.add(key);
      // Un pequeño coste por saltar da rutas naturales: andar cuando se puede andar.
      const g = node.g + bytes.length + (act >= 4 ? 2 : 0);
      const child: Node = { snap: save(sim), parent: node, bytes, g, f: g + 1.6 * heuristic() };
      if (done || (reached() && settles())) {
        restore(sim, child.snap);
        return finish(child);
      }
      heap.push(child);
    }
  }
  restore(sim, start.snap);
  return null;
}

/** Después del plan, cada jugador va a la puerta; si la puerta se mueve, la siguen. */
export function searchFinish(sim: PhysicsSim, first: 0 | 1, opts?: SearchOptions): Recording | null {
  const rec: Recording = [];
  if (isRoped(sim.level)) rec.push(...(searchStep(sim, first, null, { ...opts, duo: true }) ?? []));
  for (let round = 0; round < 10 && sim.phase === 'playing'; round++) {
    const who = (round % 2 === 0 ? first : 1 - first) as 0 | 1;
    if (sim.players[who].inGoal && sim.phase === 'playing') continue;
    const r = searchStep(sim, who, null, opts);
    if (!r) return null;
    rec.push(...r);
  }
  return sim.phase === 'won' ? rec : null;
}

/** Un paso del plan. Si es de los dos y no hay forma de darlo a la vez, van uno detrás del otro. */
function searchPlanStep(sim: PhysicsSim, who: 0 | 1, step: PlanStep | null, opts?: SearchOptions): Recording | null {
  const both = searchStep(sim, who, step, opts);
  if (both || step?.who !== 2) return both;
  const start = save(sim);
  for (const first of [0, 1] as const) {
    const a = searchStep(sim, first, { ...step, who: first }, opts);
    const second = (1 - first) as 0 | 1;
    const b = a && searchStep(sim, second, { ...step, who: second }, opts);
    if (a && b) return [...a, ...b];
    restore(sim, start);
  }
  return null;
}

function leader(step: PlanStep, swapRoles: boolean): 0 | 1 {
  const own = step.who === 1 ? 1 : 0;
  return (swapRoles && !step.fixed ? 1 - own : own) as 0 | 1;
}

export function solve(
  level: LevelDefinition,
  plan: PlanStep[],
  swapRoles = false,
  opts?: SearchOptions
): { recording: Recording } | { failedAt: number } {
  const sim = new PhysicsSim(level);
  const rec: Recording = [];
  for (let i = 0; i < 20; i++) {
    sim.step(INPUTS[0], INPUTS[0], FIXED_DT);
    rec.push(0);
  }
  if (sim.phase !== 'playing') return { failedAt: -1 };
  for (let i = 0; i < plan.length && sim.phase === 'playing'; i++) {
    const who = leader(plan[i], swapRoles);
    const r = searchPlanStep(sim, who, plan[i], opts);
    if (!r) return { failedAt: i };
    rec.push(...r);
  }
  const fin = searchFinish(sim, swapRoles ? 1 : 0, opts);
  if (!fin) return { failedAt: plan.length };
  rec.push(...fin);
  return replayWins(level, rec) ? { recording: rec } : { failedAt: plan.length + 1 };
}

/** Prueba independiente: reproduce la grabación desde el inicio y exige victoria sin muertes. */
export function replayWins(level: LevelDefinition, rec: Recording): boolean {
  const sim = new PhysicsSim(level);
  for (const b of rec) {
    const [a, c] = inputsFromByte(b);
    sim.step(a, c, FIXED_DT);
    if (sim.deaths > 0) return false;
    if (sim.phase === 'won') return true;
  }
  return false;
}

/** Tramos separados por comas: dos dígitos octales (P2 y P1) y la duración en ticks en base 36. */
export function encodeRecording(rec: Recording): string {
  const out: string[] = [];
  for (let i = 0; i < rec.length; ) {
    let j = i;
    while (j < rec.length && rec[j] === rec[i]) j++;
    out.push(`${rec[i].toString(8).padStart(2, '0')}${(j - i).toString(36)}`);
    i = j;
  }
  return out.join(',');
}

export function decodeRecording(s: string): Recording {
  const out: Recording = [];
  for (const tok of s.split(',')) {
    const v = Number.parseInt(tok.slice(0, 2), 8);
    const n = Number.parseInt(tok.slice(2), 36);
    for (let i = 0; i < n; i++) out.push(v);
  }
  return out;
}

/**
 * Riesgo de ejecución: en puntos repartidos de la ruta se adelantan o retrasan los inputs
 * unos ticks (como haría una persona) y se cuenta cuántas veces acaba en muerte.
 * Devuelve las muertes esperadas en una pasada completa.
 */
export function executionRisk(level: LevelDefinition, rec: Recording): number {
  const sim = new PhysicsSim(level);
  const every = 20;
  const horizon = 50;
  const shifts = [-8, -5, -3, 3, 5, 8];
  let total = 0;
  for (let t = 0; t < rec.length; t++) {
    if (t % every === 0 && t >= 20) {
      const st = save(sim);
      let deaths = 0;
      for (const sh of shifts) {
        restore(sim, st);
        for (let k = 0; k < horizon && sim.phase === 'playing'; k++) {
          const src = Math.max(t, Math.min(rec.length - 1, t + k - sh));
          const [a, c] = inputsFromByte(rec[src]);
          sim.step(a, c, FIXED_DT);
        }
        if ((sim.phase as string) === 'respawning') deaths++;
      }
      restore(sim, st);
      total += (deaths / shifts.length) * (every / horizon);
    }
    const [a, c] = inputsFromByte(rec[t]);
    sim.step(a, c, FIXED_DT);
    if (sim.phase !== 'playing') break;
  }
  return total;
}

/**
 * Sorpresas: simula a una pareja que solo conoce las trampas que ya ha visto saltar.
 * Planea con el mapa que cree cierto, juega en el nivel real y, cada vez que muere, aprende.
 * Devuelve cuántas muertes le cuesta descubrir el nivel (o null si se atasca).
 */
export function surpriseDeaths(level: LevelDefinition, plan: PlanStep[]): number | null {
  const known = new Set<number>();
  const believed = (): LevelDefinition => ({
    ...level,
    triggers: level.triggers.map((tr, i) => {
      const benign =
        (tr.condition.type === 'onButtonPress' && tr.action.type !== 'spawnSpikes') ||
        tr.condition.type === 'onLever' ||
        tr.condition.type === 'onKeyUsed' ||
        tr.condition.type === 'onPlayersStacked' ||
        tr.condition.type === 'onPlayerSeparated' ||
        tr.condition.type === 'onButtonRelease' ||
        tr.action.type === 'moveGoal' ||
        known.has(i);
      return benign ? tr : { ...tr, action: { type: 'removeTiles' as const, tiles: [] } };
    }),
    movingEntities: (level.movingEntities ?? [])
      .filter((e) => e.triggerBit === undefined || (e.motion && !e.hidden) || known.has(e.triggerBit))
      // Lo que aún no han visto moverse parece un pincho, un techo o una plataforma cualquiera.
      .map((e) => (e.motion && !known.has(e.triggerBit!) ? { ...e, toCol: e.fromCol, toRow: e.fromRow } : e)),
  });
  const real = new PhysicsSim(level);
  for (let i = 0; i < 20; i++) real.step(INPUTS[0], INPUTS[0], FIXED_DT);
  let deaths = 0;
  const steps: Array<PlanStep | null> = [...plan, null, null, null, null, null, null];
  let finisher = 0;
  for (const step of steps) {
    if (real.phase !== 'playing') break;
    const who = step ? leader(step, false) : ((finisher++ % 2) as 0 | 1);
    if (!step && real.players[who].inGoal) continue;
    const checkpoint = save(real);
    let ok = false;
    for (let attempt = 0; attempt < 12 && !ok; attempt++) {
      const mind = new PhysicsSim(believed());
      const st = save(real);
      restore(mind, st);
      const duo = !step && isRoped(level);
      const r = searchPlanStep(mind, who, step, { maxNodes: 5000, duo });
      // Si en el mapa imaginado no hay ruta, juega con el real (ya ha visto el problema).
      const route = r ?? searchPlanStep(real, who, step, { duo });
      if (!route) {
        if (attempt === 0) return null;
        // Han acabado en un sitio sin salida: reinician sabiendo ya todo lo que hay.
        deaths++;
        restore(real, checkpoint);
        level.triggers.forEach((_, i) => known.add(i));
        continue;
      }
      restore(real, st);
      for (const b of route) {
        const [a, c] = inputsFromByte(b);
        real.step(a, c, FIXED_DT);
        if (real.phase !== 'playing') break;
      }
      // Al llegar se paran un momento: puede quedar una trampa por saltar.
      const arrival = save(real);
      const rest = real.players.map((p) => p.x);
      for (let i = 0; i < 40 && real.phase === 'playing'; i++) {
        const [a, c] = inputsFromByte(holdByte(real, 0, rest[0]) | (holdByte(real, 1, rest[1]) << 3));
        real.step(a, c, FIXED_DT);
      }
      if (real.phase === 'playing') restore(real, arrival);
      let learned = false;
      const maskDead = real.trapBitmask;
      for (let i = 0; i < level.triggers.length; i++) {
        if ((maskDead & (1 << i)) !== 0 && !known.has(i)) {
          known.add(i);
          learned = true;
        }
      }
      const phase = real.phase as string;
      if (phase === 'won') {
        ok = true;
      } else if (phase === 'respawning') {
        deaths++;
        restore(real, checkpoint);
        if (!learned) level.triggers.forEach((_, i) => known.add(i));
      } else {
        const until = step?.until;
        if (until) ok = happened(real, until);
        else ok = (step?.box !== undefined ? [real.boxes[step.box]] : step?.who === 2 ? real.players : [real.players[who]]).every((p) => {
          const cx = (p.x + p.w / 2) / TILE_SIZE;
          const cy = (p.y + p.h / 2) / TILE_SIZE;
          return step ? cx > step.col && cx < step.col + step.w && cy > step.row && cy < step.row + step.h : real.players[who].inGoal;
        });
        if (!ok && !learned) level.triggers.forEach((_, i) => known.add(i));
      }
    }
    if (!ok) return null;
  }
  return deaths;
}
