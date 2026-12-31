/** Recorridos: cómo se encadenan plantas, pozos, saltos y puertas para formar un nivel completo. */
import { GRID_COLS } from '../../src/levels/LevelSchema.ts';
import type { ThemeId } from '../../src/levels/Themes.ts';
import { Lane, Level, Rng } from './builder.ts';
import { GAGS } from './gags.ts';
import { OBSTACLES, type Obstacle } from './obstacles.ts';
import { escape, freight, guide, halves, livingBridge, openRoom, relayTower } from './rooms.ts';
import { TEAMWORK } from './teamwork.ts';

type Part = Omit<Obstacle, 'themes'>;
/** Todo lo que puede nombrarse en la lista de salas de `doors.ts`. */
export const PARTS = new Map<string, Part>([...OBSTACLES, ...GAGS, ...TEAMWORK].map((o) => [o.key, o]));

export type LayoutKey =
  | 'llano'
  | 'baja2'
  | 'sube2'
  | 'baja3'
  | 'sube3'
  | 'caracol-dentro'
  | 'caracol-fuera'
  | 'rodeo-alto'
  | 'rodeo-bajo'
  | 'recado'
  | 'recado-y-subida'
  | 'caminos-separados'
  | 'saltos'
  | 'saltos-ida-y-vuelta'
  | 'torre'
  | 'dos-mitades'
  | 'torre-de-relevos'
  | 'sala-abierta'
  | 'puente-vivo'
  | 'guia'
  | 'montacargas'
  | 'huida-arriba'
  | 'huida-abajo';

/** Recorridos en los que cada uno sale de un sitio: sus papeles no se pueden cambiar. */
export const APART: ReadonlySet<string> = new Set<LayoutKey>(['caminos-separados', 'puente-vivo', 'guia', 'montacargas']);

/** Salas en las que uno solo no puede llegar a la puerta, lleven los engaños que lleven. */
export const COOP_LAYOUTS: ReadonlySet<string> = new Set<LayoutKey>([...(APART as Set<LayoutKey>), 'dos-mitades', 'torre-de-relevos']);

export interface BuiltLevel {
  level: Level;
  layout: LayoutKey;
  /** Los papeles de P1 y P2 pueden intercambiarse (salen del mismo sitio). */
  symmetric: boolean;
  parts: string[];
}

const MAX_TRIGGERS = 29;

interface Pad {
  lane: Lane;
  dx: number;
  w: number;
}

export class Ctx {
  L: Level;
  /** Engaños que faltan por colocar, en el orden en que se encuentran. */
  queue: string[];
  /** Tramos que quedan por llenar: la lista se reparte entre ellos. */
  lanesLeft: number;
  endingKind: string;
  /** 0..1: cuánto hay que apretar para que quepa todo. */
  tight: number;
  /** Altura del techo en las salas de una planta. */
  roof: number;
  parts: string[] = [];
  /** La sala termina como se pidió. */
  ended = false;
  /** Hay que repetir el recorrido entero. */
  again = false;
  /** Las proporciones que han tocado no sirven. */
  failed = false;
  constructor(L: Level, queue: string[], lanes: number, endingKind: string, tight: number) {
    this.L = L;
    this.queue = queue.slice();
    this.lanesLeft = lanes;
    this.endingKind = endingKind;
    this.roof = L.rng.int(3, 8);
    this.tight = tight;
  }

  padW(): number {
    if (this.tight > 0.1) return this.tight > 0.4 ? 1 : 2;
    return this.L.rng.int(2, 3);
  }

  /** Coloca obstáculos en `lane` desde `from` hasta `to` (dx, exclusivo). Devuelve los descansos. */
  fillLane(lane: Lane, from: number, to: number, o: { solo?: 0 | 1; max?: number; ownFloor?: boolean } = {}): { pads: Pad[]; end: Lane; x: number } {
    const { L } = this;
    const { rng } = L;
    const pads: Pad[] = [];
    let cur = lane;
    let x = from;
    let count = 0;
    let fails = 0;
    const quota = Math.min(o.max ?? 99, this.lanesLeft > 1 ? Math.ceil(this.queue.length / this.lanesLeft) + (rng.chance(0.3) ? 1 : 0) : 99);
    this.lanesLeft--;
    while (fails < 14 && to - x >= 5 && count < quota && this.queue.length > 0) {
      const ob = PARTS.get(this.queue[0]);
      if (!ob) throw new Error(`No existe el engaño '${this.queue[0]}'`);
      if (o.solo !== undefined && (ob.coop || ob.key === 'cambiazo')) {
        fails++;
        continue;
      }
      const undo = L.mark();
      let ln = cur;
      if (o.ownFloor) {
        // Terreno irregular y techos de cueva a distinta altura.
        const f = Math.max(10, Math.min(14, cur.f + rng.pick([-1, 0, 0, 0, 0, 1])));
        const need = Math.max(ob.head ?? 4, 4);
        const top = Math.min(f - need, this.roof);
        ln = new Lane(L, cur.x0, cur.dir, f, Math.max(3, top), 18 - f);
      } else {
        // Escalones y techos bajos dentro de la planta, dejando sitio al obstáculo.
        const spare = lane.head - Math.max(ob.head ?? 3, 3);
        if (spare < 0) {
          fails++;
          continue;
        }
        const lift = rng.chance(0.25) ? rng.int(0, Math.min(1, spare)) : 0;
        const lower = rng.chance(0.3) ? rng.int(0, spare - lift) : 0;
        ln = new Lane(L, lane.x0, lane.dir, lane.f - lift, lane.top + lower, lane.deep + lift);
        const width = to - x;
        const raw = lane.at(x);
        raw.fill(0, 1, width, lane.head, '.');
        raw.fill(0, 1, width, lift, '#');
      }
      if ((ob.head ?? 3) > ln.head || (ob.deep ?? 1) > ln.deep) {
        undo();
        fails++;
        continue;
      }
      const at = ln.at(x);
      if (o.ownFloor) {
        const width = Math.min(18, to - x + 2);
        at.fill(0, 1, width, at.head, '.');
        at.fill(0, -4, width, 5, '#');
      }
      const planBefore = L.plan.length;
      const r = ob.build(at);
      const w = typeof r === 'number' ? r : r.w;
      const pw = this.padW();
      if (!o.ownFloor) lane.at(x + 1).fill(0, lane.head - (ln.top - lane.top) + 1, w - 2, ln.top - lane.top, '#');
      if (x + w + pw > to || L.triggers.length > MAX_TRIGGERS - 5 || (o.solo !== undefined && typeof r !== 'number')) {
        undo();
        fails++;
        continue;
      }
      this.parts.push(ob.key);
      this.queue.shift();
      if (o.solo !== undefined) {
        L.plan.length = planBefore;
        at.go(o.solo, w, pw);
      } else {
        at.both(w, pw);
      }
      pads.push({ lane: ln, dx: x + w, w: pw });
      x += w + pw;
      cur = ln;
      count++;
      fails = 0;
    }
    if (o.ownFloor && x < to + 6) {
      const at = cur.at(x);
      const width = Math.max(0, to - x + 6);
      at.fill(0, 1, width, at.head, '.');
      at.fill(0, -4, width, 5, '#');
    }
    if (!o.ownFloor) {
      lane.at(x).fill(0, 1, to - x, lane.head, '.');
      cur = lane;
    }
    return { pads, end: cur, x };
  }

  /** Subida de altura H por un pozo de 5 columnas; dx=4 es la pared. */
  climb(s: Lane, H: number, landing: () => void, upper: Lane, k: number): void {
    const { L } = this;
    const { rng, t } = L;
    const kinds = ['repisas', 'repisas', 'repisas-fragiles', 'repisas-con-pincho'];
    if (L.themeId === 'factory') kinds.push(...(H <= 7 ? ['elevador', 'elevador'] : []), 'repisas-con-sierra');
    if (L.themeId === 'gravity') kinds.push('trampolin-pozo', 'trampolin-pozo', 'caer-hacia-arriba', 'caer-hacia-arriba');
    if (L.themeId === 'inferno') kinds.push('repisas-con-sierra', H <= 7 ? 'elevador' : 'repisas-fragiles', 'trampolin-pozo');
    if (H >= 5) kinds.push('hombros-pozo');
    const kind = rng.pick(kinds);
    this.parts.push(kind);
    const ledge = (near: boolean, y: number, ch = '#') => s.fill(near ? 0 : 3, y, 2, 1, ch);

    if (kind === 'elevador') {
      s.mover('platform', [0, 0.5], [0, H + 0.5], 2.5, 0.5, Math.round(150 + H * 22 - t * 50), rng.int(0, 90));
      landing();
      return;
    }
    if (kind === 'trampolin-pozo') {
      const ped = H <= 4 ? 0 : H <= 5 ? 1 : 2;
      if (ped === 2) s.fill(2, 1, 1, 1, '#');
      s.fill(2, ped, 1, 1, 'J');
      if (H > ped + 5) {
        ledge(H <= 8, 6);
        s.both(H <= 8 ? 0 : 3, 2, 7);
        if (H > 8) ledge(true, 8);
      }
      landing();
      return;
    }
    if (kind === 'caer-hacia-arriba') {
      s.zone(0, 1, 5, 2, { type: 'gravityFlip', inverted: true }, 12, { who: 'both' });
      const back = upper.at(k);
      const r = back.rect(0, 1, 3, back.head);
      L.trig({ type: 'onZoneEnter', rect: r, who: 'both' }, { type: 'gravityFlip', inverted: false }, 8);
      s.both(1, 3);
      back.go(0, 0, 3, back.head - 1);
      back.go(1, 0, 3, back.head - 1);
      landing();
      return;
    }
    let y0 = 0;
    if (kind === 'hombros-pozo') {
      ledge(false, 3);
      const b = s.button(4, 4);
      L.trig({ type: 'onButtonPress', buttonId: b }, { type: 'spawnTiles', tiles: [s.rect(1, 1)] }, 14);
      s.go(1, 2);
      s.go(0, 3, 2, 4);
      s.go(1, 3, 2, 4);
      y0 = 3;
    }
    const ys: number[] = [];
    for (let y = y0; H - y > 2; ) {
      y += 2;
      ys.push(y);
    }
    const lastNear = t < 0.5 || rng.chance(0.7);
    ys.forEach((y, i) => {
      const near = kind === 'hombros-pozo' ? i % 2 === 0 : (ys.length - 1 - i) % 2 === 0 ? lastNear : !lastNear;
      ledge(near, y);
      const e = near ? 0 : 3;
      if (kind === 'repisas-fragiles') {
        s.zone(e, y + 1, 2, 1, { type: 'removeTiles', tiles: [s.rect(e, y, 2)] }, s.lerp(34, 18), { once: false });
      } else {
        if (kind === 'repisas-con-pincho' && i === ys.length - 1) {
          const c = near ? 1 : 3;
          const d = s.lerp(24, 12);
          s.zone(e, y + 1, 2, 1, { type: 'spawnSpikes', dir: 'up', tiles: [s.rect(c, y + 1)] }, d);
          s.zone(e, y + 1, 2, 1, { type: 'removeTiles', tiles: [s.rect(c, y + 1)] }, d + 50); // deja paso al segundo
          return;
        }
        s.both(e, 2, y + 1);
      }
    });
    if (kind === 'repisas-con-sierra') {
      s.mover('saw', [2, 2], [2, H], 1, 1, s.lerp(230, 160), rng.int(0, 90));
    }
    landing();
  }

  /** Bajada por un pozo de 3 columnas. */
  drop(s: Lane, H: number, landing: () => void): void {
    const { L } = this;
    const { rng } = L;
    const kind = rng.pick(['pozo', 'pozo-con-pinchos', 'pozo-secreto', 'pozo-secreto', L.themeId === 'gravity' || L.themeId === 'inferno' ? 'pozo-elastico' : 'pozo-con-pinchos', L.themeId === 'factory' ? 'pozo-con-sierra' : 'pozo']);
    this.parts.push(kind);
    const low = new Lane(L, s.x0, s.dir, s.f + H, s.top, 1);
    if (kind === 'pozo-con-pinchos') low.fill(rng.int(1, 2), 1, 1, 1, '^');
    if (kind === 'pozo-elastico') low.fill(1, 0, 2, 1, 'J');
    if (kind === 'pozo-con-sierra' && H >= 5) low.mover('saw', [0, 3], [2, 3], 1, 1, s.lerp(200, 140), rng.int(0, 80));
    if (kind === 'pozo-secreto') {
      s.fill(0, 0, 3, 1, '#');
      s.both(0, 2);
      L.trig(
        { type: 'onZoneEnter', rect: s.rect(0, 1, 3, 2), who: 'both' },
        { type: 'removeTiles', tiles: [s.rect(0, 0, 3)] },
        s.lerp(30, 15)
      );
    }
    landing();
  }

  /** Tramo final de una sala, desde `x` hasta la columna `len`: lo que quede de la lista y la puerta. */
  finish(s: Lane, x: number, len: number, fill = true): void {
    const room = ROOM_FOR_ENDING[this.endingKind] ?? 4;
    if (len - x < room) {
      this.failed = true;
      return;
    }
    this.lanesLeft = 1;
    const r = fill ? this.fillLane(s, x, len - room) : { end: s, x, pads: [] };
    this.ending(r.end, r.x, len - r.x, r.pads);
    if (!this.ended) this.failed = true;
  }

  /** Final del nivel en las últimas `n` columnas del tramo; `pads` permite huidas largas. */
  ending(s: Lane, x: number, n: number, pads: Pad[]): void {
    const { L } = this;
    const { rng, t } = L;
    const kind = L.triggers.length > MAX_TRIGGERS - 3 || n < (ROOM_FOR_ENDING[this.endingKind] ?? 4) ? 'puerta' : this.endingKind;
    if (kind === 'puerta-que-vuelve' && pads.length === 0) return;
    this.parts.push(kind);
    this.ended = kind === this.endingKind;
    const e = s.at(x);
    const last = n - 1;
    const door = (dx: number, dy = 1) => L.goal(e.col(dx), e.f - dy);
    const near = (dx: number, w = 1) => ({ type: 'onZoneEnter' as const, rect: e.rect(dx, 1, w, 3), who: 'any' as const });
    door(last);
    if (kind === 'puerta-con-pincho') {
      L.trig(near(Math.max(0, last - 3)), { type: 'spawnSpikes', dir: 'up', tiles: [e.rect(last - 1, 1)] }, s.lerp(8, 2));
    } else if (kind === 'puerta-con-foso') {
      e.trapPit(last - 2, 2, [Math.max(0, last - 3), 1, 1, 3], s.lerp(8, 2));
    } else if (kind === 'puerta-saltarina') {
      door(2);
      L.trig(near(1), { type: 'moveGoal', to: { col: e.col(last), row: e.f - 1 } });
      e.trapPit(3, Math.min(2, n - 5), [1, 1, 1, 3], s.lerp(14, 6));
    } else if (kind === 'puerta-indecisa') {
      L.trig(near(last - 1), { type: 'moveGoal', to: { col: e.col(1), row: e.f - 1 } });
      L.trig(
        { type: 'onZoneEnter', rect: e.rect(0, 1, 3, 3), who: 'both' },
        { type: 'moveGoal', to: { col: e.col(last - 1), row: e.f - 1 } },
        90
      );
    } else if (kind === 'puerta-que-vuelve') {
      const back = pads.slice(-rng.int(1, Math.min(t < 0.4 ? 1 : 2, pads.length)));
      const target = back[0];
      L.trig(near(last - 1), {
        type: 'moveGoal',
        to: { col: target.lane.col(target.dx), row: target.lane.f - 1 },
      });
      e.go(0, last - 1, 2);
      for (const p of back.slice(1).reverse()) p.lane.both(p.dx, p.w);
    } else if (kind === 'puerta-en-alto') {
      e.fill(3, 1, n - 3, 3, '#');
      door(last, 4);
      const b = e.button(3, 4);
      L.trig({ type: 'onButtonPress', buttonId: b }, { type: 'spawnTiles', tiles: [e.rect(0, 1)] }, 14);
      e.go(1, 2);
      e.go(0, 3, 1, 4);
    } else if (kind === 'puerta-falsa') {
      // La primera puerta muerde; la buena es la de detrás.
      L.decoys.push({ col: e.col(last - 3), row: e.f - 1, hideBit: L.triggers.length });
      L.trig({ type: 'onZoneEnter', rect: e.rect(last - 3, 1, 1, 1) }, { type: 'spawnSpikes', dir: 'up', tiles: [e.rect(last - 3, 1)] }, 3);
    } else if (kind === 'puertas-gemelas') {
      // La del fondo es de pega: al llegar a ella se abre el suelo.
      door(last - 4);
      L.decoys.push({ col: e.col(last), row: e.f - 1 });
      e.trapPit(last - 2, 2, [last - 3, 1, 1, 3], s.lerp(6, 2));
    } else if (kind === 'puerta-giratoria') {
      // Al tocarla, los dos vuelven a la salida; a la segunda ya no hay truco… o casi.
      L.trig(near(last - 1), { type: 'sendTo', p1: L.spawns.p1, p2: L.spawns.p2 });
      L.trig({ type: 'onZoneEnter', rect: e.rect(last - 1, 1, 1, 3) }, { type: 'spawnSpikes', dir: 'up', tiles: [e.rect(last - 2, 1)] }, 30);
      e.go(0, last - 2, 2);
      this.again = true;
    } else if (kind === 'puerta-que-se-hunde') {
      const deep = s.deep >= 3;
      if (deep) {
        L.trig(near(last - 2), { type: 'setTiles', open: [e.rect(last - 1, -1, 2, 2)], spikes: [e.rect(last - 1, -1, 1, 1)] });
        L.trig(near(last - 2), { type: 'moveGoal', to: { col: e.col(last), row: e.f + 1 } });
      } else L.trig(near(last - 3), { type: 'moveGoal', to: { col: e.col(last - 4), row: e.f - 1 } });
    } else if (kind === 'puerta-con-techo') {
      const y = Math.min(s.head, 5);
      if (s.head > y) e.fill(0, y + 1, n, s.head - y, '#');
      e.launch('crusher', [last - 3, 1, 1, 3], s.lerp(6, 1), [last - 2, y + 1], [last - 2, 1], [2, 1], s.lerp(80, 56), { motion: 'strike' });
    } else if (kind === 'puerta-mareada') {
      // Huye tres veces y termina donde estaba.
      const at = [last - 4, last, last - 3, last];
      at.slice(1).forEach((to, i) => {
        L.trig({ type: 'onZoneEnter', rect: e.rect(at[i], 1, 1, 3) }, { type: 'moveGoal', to: { col: e.col(to), row: e.f - 1 } }, i === 0 ? 0 : 20);
      });
      door(at[0]);
    }
  }
}

/** Columnas que necesita cada final. */
const ROOM_FOR_ENDING: Record<string, number> = {
  'puerta-saltarina': 6,
  'puerta-indecisa': 6,
  'puerta-en-alto': 6,
  'puerta-falsa': 6,
  'puertas-gemelas': 7,
  'puerta-giratoria': 5,
  'puerta-que-se-hunde': 5,
  'puerta-con-techo': 5,
  'puerta-mareada': 7,
};

interface Band {
  top: number;
  f: number;
}

function bands(n: number, rng: Rng): Band[] {
  if (n === 1) {
    const f = rng.pick([10, 11, 11, 12, 12, 13, 13, 14]);
    return [{ top: rng.int(3, f - 5), f }];
  }
  if (n === 2) {
    const f0 = rng.pick([7, 8, 8, 9]);
    return [
      { top: f0 >= 8 ? rng.int(2, 3) : 2, f: f0 },
      { top: f0 + 1, f: 14 },
    ];
  }
  const v = rng.pick([
    [6, 10],
    [5, 9],
    [5, 10],
    [6, 10],
  ]);
  return [
    { top: v[0] - rng.int(3, v[0] - 2), f: v[0] },
    { top: v[0] + 1, f: v[1] },
    { top: v[1] + 1, f: 14 },
  ];
}

const ORDERS: Partial<Record<LayoutKey, number[]>> = {
  llano: [0],
  baja2: [0, 1],
  sube2: [1, 0],
  baja3: [0, 1, 2],
  sube3: [2, 1, 0],
  'caracol-dentro': [0, 2, 1],
  'caracol-fuera': [1, 0, 2],
  'rodeo-alto': [2, 0, 1],
  'rodeo-bajo': [1, 2, 0],
};

/** Plantas que se recorren de punta a punta. */
export const CORRIDORS: ReadonlySet<string> = new Set(Object.keys(ORDERS));

const UP_W = 5;
const DOWN_W = 3;

function storeys(ctx: Ctx, order: number[], d0: 1 | -1, startCol?: number): void {
  const { L } = ctx;
  const { rng } = L;
  const n = Math.max(...order) + 1;
  const bs = bands(n, rng);
  const lo = bs.map(() => 1);
  const hi = bs.map(() => GRID_COLS - 2);
  const hops = order.slice(1).map((b, i) => {
    const a = order[i];
    const dir = (i % 2 === 0 ? d0 : -d0) as 1 | -1;
    const up = b < a;
    const k = up ? UP_W : DOWN_W;
    if (Math.abs(a - b) === 2) {
      if (dir > 0) hi[1] = GRID_COLS - 2 - k - 1;
      else lo[1] = 1 + k + 1;
    }
    return { a, b, dir, up, k };
  });
  // Los pozos no siempre van pegados a la pared: cambia la silueta y el largo de cada planta.
  if (n > 1) {
    const inset = (side: 1 | -1, who: number[], max: number) => {
      const v = rng.int(0, max);
      for (const i of who) {
        if (side > 0) hi[i] = Math.min(hi[i], GRID_COLS - 2 - v);
        else lo[i] = Math.max(lo[i], 1 + v);
      }
    };
    const budget = Math.round(8 * Math.max(0, 1 - ctx.tight * 3));
    for (const h of hops) if (Math.abs(h.a - h.b) === 1) inset(h.dir, [h.a, h.b], budget);
    const lastDir = ((order.length - 1) % 2 === 0 ? d0 : -d0) as 1 | -1;
    if (Math.abs((order[1] ?? 0) - order[0]) === 1 || order[0] !== 1) inset(-d0 as 1 | -1, [order[0]], budget);
    inset(lastDir, [order[order.length - 1]], budget);
  } else {
    ctx.roof = bs[0].top;
    const budget = Math.round(5 * Math.max(0, 1 - ctx.tight * 3));
    lo[0] += rng.int(0, budget);
    hi[0] -= rng.int(0, budget);
  }
  for (let i = 0; i < n; i++) L.carve(lo[i], bs[i].top, hi[i], bs[i].f - 1);

  let from = 0;
  order.forEach((bi, i) => {
    const dir = (i % 2 === 0 ? d0 : -d0) as 1 | -1;
    const b = bs[bi];
    const len = hi[bi] - lo[bi] + 1;
    const lane = new Lane(L, dir > 0 ? lo[bi] : hi[bi], dir, b.f, b.top, bi === n - 1 ? 18 - b.f : 1);
    let start = from;
    if (i === 0) {
      start = startCol ?? (ctx.tight > 0.1 ? 3 : rng.int(3, 4));
      if (startCol === undefined) {
        L.spawns = { p1: { col: lane.col(start - 2), row: b.f - 1 }, p2: { col: lane.col(start - 1), row: b.f - 1 } };
      }
    }
    const hop = hops[i];
    if (!hop) {
      const reserve = Math.max(ROOM_FOR_ENDING[ctx.endingKind] ?? 4, ctx.tight > 0.1 ? 4 : rng.int(4, 7));
      const r = ctx.fillLane(lane, start, len - reserve, { ownFloor: n === 1 });
      ctx.ending(r.end, r.x, len - r.x, r.pads);
      return;
    }
    const r = ctx.fillLane(lane, start, len - hop.k);
    void r;
    const s = lane.at(len - hop.k);
    const nb = bs[hop.b];
    const nd = -dir as 1 | -1;
    const upper = new Lane(L, nd > 0 ? lo[hop.b] : hi[hop.b], nd, nb.f, nb.top, 1);
    const c0 = s.col(0, hop.k);
    from = hop.k + 2;
    const land = () => upper.both(hop.k, 2);
    if (hop.up) {
      L.carve(c0, nb.top, c0 + hop.k - 1, b.f - 1);
      const mark = ctx.parts.length;
      ctx.climb(s, b.f - nb.f, land, upper, hop.k);
      if (ctx.parts[mark] === 'caer-hacia-arriba') from = hop.k + 3;
    } else {
      L.carve(c0, b.f, c0 + hop.k - 1, nb.f - 1);
      ctx.drop(s, nb.f - b.f, land);
    }
  });
}

/** Se sale del centro: hay que ir a por el botón de un ala para abrir la otra. */
function errand(ctx: Ctx, d: 1 | -1, withClimb: boolean): void {
  const { L } = ctx;
  const { rng } = L;
  const f0 = withClimb ? rng.int(7, 9) : 8;
  const top = withClimb ? f0 + 1 : rng.int(3, 9);
  L.carve(1, top, 30, 13);
  const mid = withClimb ? rng.int(11, 14) : rng.int(12, 17);
  const center = d > 0 ? mid : 31 - mid;
  const left = new Lane(L, center, -d as 1 | -1, 14, top, 4);
  const right = new Lane(L, center, d, 14, top, 4);
  L.spawns = { p1: { col: center, row: 13 }, p2: { col: right.col(1), row: 13 } };
  // Ala del botón: la recorre uno solo, ida y vuelta.
  const wingEnd = mid - 1;
  const before = L.plan.length;
  const w = ctx.fillLane(left, 1, wingEnd, { solo: 0, max: 2 });
  void before;
  const bx = Math.min(wingEnd, w.x + 1);
  const b = left.button(bx);
  right.fill(3, 1, 1, right.head, '#');
  L.trig({ type: 'onButtonPress', buttonId: b }, { type: 'removeTiles', tiles: [right.rect(3, 1, 1, right.head)] });
  left.go(0, bx);
  for (const p of w.pads.slice(0, -1).reverse()) p.lane.go(0, p.dx, p.w);
  left.go(0, 0, 1);
  right.both(4, 2);
  const len = 31 - mid;
  if (!withClimb) {
    const r = ctx.fillLane(right, 6, len - (ROOM_FOR_ENDING[ctx.endingKind] ?? 4));
    ctx.ending(r.end, r.x, len - r.x, r.pads);
    return;
  }
  ctx.fillLane(right, 6, len - UP_W);
  const s = right.at(len - UP_W);
  const roof = rng.int(2, f0 - 4);
  const nd = -d as 1 | -1;
  const cut = rng.int(0, 7);
  L.carve(nd > 0 ? 1 : 1 + cut, roof, nd > 0 ? 30 - cut : 30, f0 - 1);
  const upper = new Lane(L, nd > 0 ? 1 : 30, nd, f0, roof, 1);
  const c0 = s.col(0, UP_W);
  L.carve(c0, roof, c0 + UP_W - 1, 13);
  const mark = ctx.parts.length;
  ctx.climb(s, 14 - f0, () => upper.both(UP_W, 2), upper, UP_W);
  const from = ctx.parts[mark] === 'caer-hacia-arriba' ? UP_W + 3 : UP_W + 2;
  const r = ctx.fillLane(upper, from, 30 - cut - (ROOM_FOR_ENDING[ctx.endingKind] ?? 4));
  ctx.ending(r.end, r.x, 30 - cut - r.x, r.pads);
}

/** Cada jugador va por su planta y abre las compuertas del otro. */
function split(ctx: Ctx, d: 1 | -1): void {
  const { L } = ctx;
  const { rng } = L;
  const f0 = rng.int(7, 9);
  const top = rng.int(2, f0 - 4);
  const back = rng.int(0, 4);
  const x0 = d > 0 ? 1 + back : 30 - back;
  const far = d > 0 ? 30 : 1;
  L.carve(x0, top, far, f0 - 1);
  L.carve(x0, f0 + 1, far, 13);
  const lanes = [new Lane(L, x0, d, f0, top, 1), new Lane(L, x0, d, 14, f0 + 1, 4)];
  L.spawns = { p1: { col: lanes[0].col(1), row: f0 - 1 }, p2: { col: lanes[1].col(1), row: 13 } };
  const x = [3, 3];
  const limit = 25 - back;
  let who = (rng.chance(0.5) ? 0 : 1) as 0 | 1;
  /** Compuerta que le espera a cada uno: columna del botón que la abre, en el camino del otro. */
  for (let k = 0; k < 6; k++) {
    const other = (1 - who) as 0 | 1;
    const r = ctx.fillLane(lanes[who], x[who], limit, { solo: who, max: 1 });
    if (r.pads.length === 0) break;
    x[who] = r.x;
    if (x[other] + 3 < limit && r.x + 1 < limit) {
      // Botón aquí; compuerta delante del compañero.
      const b = lanes[who].button(r.x);
      x[who] = r.x + 2;
      const gx = x[other] + 1;
      const gate = lanes[other].rect(gx, 1, 1, lanes[other].head);
      lanes[other].fill(gx, 1, 1, lanes[other].head, '#');
      L.trig({ type: 'onButtonPress', buttonId: b }, { type: 'removeTiles', tiles: [gate] });
      lanes[who].go(who, r.x, 1, 1, 1);
      x[other] = gx + 1;
      lanes[other].go(other, x[other], 1);
      x[other] += 1;
    }
    who = other;
  }
  // Reencuentro: el de arriba baja por el pozo del fondo.
  const s = lanes[0].at(27 - back);
  const c0 = s.col(0, 3);
  L.carve(c0, f0, c0 + 2, 13);
  if (rng.chance(0.5)) lanes[1].fill(29 - back, 1, 1, 1, '^');
  ctx.parts.push('reencuentro');
  L.goal(lanes[1].col(rng.int(25, 26) - back), 13);
  lanes[0].go(0, 25 - back, 2);
}

/** Plataformas sueltas sobre un lago de pinchos, en una o varias pasadas. */
function ledges(ctx: Ctx, d0: 1 | -1, mode: 'saltos' | 'saltos-ida-y-vuelta' | 'torre'): void {
  const { L } = ctx;
  const { rng, t } = L;
  const falls = mode === 'saltos' && rng.chance(0.5);
  // La sala se estrecha más o menos por cada lado, y el lago está a distinta altura.
  const lo = 1 + rng.int(0, falls ? 1 : 5);
  const hi = 30 - rng.int(0, falls ? 1 : 5);
  const W = hi - lo + 1;
  const lake = rng.int(15, 17);
  L.carve(lo, 2, hi, lake - 1);
  L.carve(lo, lake, hi, lake, '^');
  // Esquinas inferiores macizas: ahí van los botones táctiles.
  const shoreL = rng.int(5, 8);
  const shoreR = rng.int(5, 8);
  L.carve(1, 15, falls ? 5 : shoreL, 17, '#');
  L.carve(falls ? 26 : 31 - shoreR, 15, 30, 17, '#');
  const sweeps =
    
    mode === 'saltos'
      ? [rng.int(7, 12)]
      : mode === 'torre'
        ? rng.pick([[13, 9, 5], [13, 9, 6], [12, 8, 5], [5, 8, 12], [5, 9, 13], [9, 5, 13], [5, 13, 8]])
        : rng.pick([[13, 7], [13, 8], [12, 6], [11, 5], [6, 12], [5, 11], [7, 13], [5, 10]]);
  const amp = rng.int(0, mode === 'torre' ? 1 : 2);
  const steep = rng.pick([[-1, 0, 0, 1, 1, 2], [-1, -1, 1, 1], [0, 0, 0, 1, -1], [2, -1, 2, -2]]);
  let dir = d0;
  let row = sweeps[0];
  let x = 1;
  const minW = t < 0.45 ? 3 : 2;
  const moreW = rng.int(0, 3);
  let first = true;
  let prevFragile = false;
  const lane = (r: number) => new Lane(L, dir > 0 ? lo : hi, dir, r, 2, 1);
  const gimmicks: string[] = ['fragil', 'fragil', 'pincho'];
  if (L.themeId === 'factory') gimmicks.push('barca', 'barca', 'sierra', 'sierra');
  if (L.themeId === 'ice') gimmicks.push('hielo', 'hielo', 'hielo', 'viento');
  if (L.themeId === 'gravity') gimmicks.push('muelle', 'laser', 'laser', 'muelle');
  if (L.themeId === 'inferno') gimmicks.push('sierra', 'espejo', 'barca', 'laser');
  let globalOn = false;
  ctx.parts.push(mode);
  sweeps.forEach((base, si) => {
    const lastSweep = si === sweeps.length - 1;
    if (!first) {
      // Giro junto a la pared hasta la altura de la siguiente pasada.
      const e = W - x; // borde exterior de la última plataforma, visto en el nuevo sentido
      dir = -dir as 1 | -1;
      if (base < row) {
        let near = true;
        while (row - base > 2) {
          row -= 2;
          const s = lane(row);
          const at = near ? Math.max(0, e - 4) : e;
          const w = near ? e - 1 - at : 3;
          s.fill(at, 0, w, 1, '#');
          s.both(at, w);
          near = !near;
        }
        x = near ? e + 4 : e;
        row = base;
        const s = lane(row);
        s.fill(x, 0, 3, 1, '#');
        s.both(x, 3);
        x += 3;
      } else {
        // Hueco junto a la pared: se cae a la pasada de abajo.
        row = base;
        const s = lane(row);
        s.fill(0, 0, e + 2, 1, '#');
        s.both(0, 3);
        x = e + 2;
      }
    } else {
      const s = lane(row);
      s.fill(0, 0, 4, 1, '#');
      L.spawns = { p1: { col: s.col(1), row: row - 1 }, p2: { col: s.col(2), row: row - 1 } };
      x = 4;
      first = false;
    }
    const end = W - (falls ? 11 : lastSweep ? 6 : 8);
    while (x < end) {
      const up = rng.pick(steep);
      const nr = Math.max(4, base - amp, Math.min(base + amp, 13, row - up));
      const gapMax = nr < row - 1 ? 2 : t < 0.3 ? 2 : 3;
      let gap = rng.int(2, gapMax);
      let w = rng.int(minW, minW + moreW);
      if (x + gap + w > W - (falls ? 9 : 4)) break;
      row = nr;
      const s = lane(row);
      let g = rng.chance(0.3 + t * 0.5) ? rng.pick(gimmicks) : 'nada';
      if (L.triggers.length > MAX_TRIGGERS - 4) g = 'nada';
      if (prevFragile && (g === 'fragil' || g === 'barca')) g = 'nada';
      if (g === 'pincho') w = Math.max(w, 3);
      if (x + gap + w > W - (falls ? 9 : 4)) break;
      prevFragile = false;
      if (g === 'barca') {
        if (x + 9 > W - (falls ? 9 : 4)) break;
        s.mover('platform', [x + 0.5, 0.5], [x + 4.5, 0.5], 2, 0.5, s.lerp(260, 190), rng.int(0, 90));
        gap = 7;
        w = 3;
        if (x + gap + w > 28) w = 2;
      }
      const at = x + gap;
      s.fill(at, 0, w, 1, g === 'hielo' ? 'I' : '#');
      if (g === 'fragil') {
        s.zone(at, 1, w, 1, { type: 'removeTiles', tiles: [s.rect(at, 0, w)] }, s.lerp(36, 18), { once: false });
        prevFragile = true;
        ctx.parts.push('salto-fragil');
      } else {
        // Sale justo antes de saltar al siguiente
        if (g === 'pincho') s.zone(at + w - 2, 1, 1, 2, { type: 'spawnSpikes', dir: 'up', tiles: [s.rect(at + w - 1, 1)] }, s.lerp(7, 2));
        if (g === 'sierra') s.mover('saw', [x + gap / 2 - 0.5, -1], [x + gap / 2 - 0.5, 3], 1, 1, s.lerp(180, 120), rng.int(0, 80));
        if (g === 'laser') s.laser('v', x + Math.floor(gap / 2), -2, 7, 55, s.lerp(100, 65), rng.int(0, 70));
        if (g === 'muelle' && w >= 3) s.fill(at + 1, 0, 1, 1, 'J');
        if ((g === 'viento' || g === 'espejo') && !globalOn) {
          globalOn = true;
          s.zone(at, 1, 1, 3, g === 'viento' ? { type: 'setWind', vx: s.lerp(25, 55) * (rng.chance(0.5) ? 1 : -1) } : { type: 'invertControls', active: true });
        }
        if (g !== 'nada') ctx.parts.push(`salto-${g}`);
        if (g === 'pincho') s.both(at, w - 2);
        else s.both(at, w);
      }
      x = at + w;
    }
  });
  const s = lane(row);
  s.fill(x, 0, 4, 1, '#');
  if (!falls) {
    L.goal(s.col(x + 1), row - 1);
    ctx.parts.push('puerta');
  } else {
    // La puerta se va a la orilla de abajo.
    L.goal(s.col(x + 2), row - 1);
    const below = dir > 0 ? hi - 1 : lo + 1;
    L.trig({ type: 'onZoneEnter', rect: s.rect(x, 1, 2, 3), who: 'any' }, { type: 'moveGoal', to: { col: below, row: 14 } });
    s.both(x, 2);
    ctx.parts.push('puerta-que-cae');
  }
}

const LANES: Partial<Record<LayoutKey, number>> = {
  recado: 2,
  'recado-y-subida': 3,
  'caminos-separados': 1,
  'dos-mitades': 5,
  'sala-abierta': 3,
  guia: 4,
  montacargas: 3,
};

export interface RoomSpec {
  layout: LayoutKey;
  /** Van atados: si se separan demasiado, mueren los dos. */
  rope?: boolean;
  gags: string[];
  ending: string;
}

/** Prueba proporciones de la sala hasta que caben todos sus engaños; null si no hay manera. */
export function buildLevel(id: number, themeId: ThemeId, seed: number, t: number, room: RoomSpec): BuiltLevel | null {
  for (let k = 0; k < 400; k++) {
    const built = tryBuild(id, themeId, seed + k * 65537, t, room, k / 400);
    if (built) return built;
  }
  return null;
}

function tryBuild(id: number, themeId: ThemeId, seed: number, t: number, room: RoomSpec, tight: number): BuiltLevel | null {
  const rng = new Rng(seed);
  const L = new Level(id, themeId, rng, t);
  if (room.rope) {
    L.together = true;
    L.trig({ type: 'onPlayerSeparated', maxDistTiles: Math.round(9 - 3 * t) }, { type: 'killBoth' });
  }
  const order = ORDERS[room.layout];
  const ctx = new Ctx(L, room.gags, order?.length ?? LANES[room.layout] ?? 1, room.ending, tight);
  const d: 1 | -1 = rng.chance(0.5) ? 1 : -1;
  if (order) storeys(ctx, order, d);
  else if (room.layout === 'recado') errand(ctx, d, false);
  else if (room.layout === 'recado-y-subida') errand(ctx, d, true);
  else if (room.layout === 'caminos-separados') split(ctx, d);
  else if (room.layout === 'dos-mitades') halves(ctx, d);
  else if (room.layout === 'torre-de-relevos') relayTower(ctx);
  else if (room.layout === 'sala-abierta') openRoom(ctx, d);
  else if (room.layout === 'puente-vivo') livingBridge(ctx, d);
  else if (room.layout === 'guia') guide(ctx, d);
  else if (room.layout === 'montacargas') freight(ctx, d);
  else if (room.layout === 'huida-arriba' || room.layout === 'huida-abajo') escape(ctx, d, room.layout === 'huida-abajo');
  else ledges(ctx, d, room.layout as 'saltos' | 'saltos-ida-y-vuelta' | 'torre');
  if (ctx.queue.length > 0 || ctx.failed || L.triggers.length > MAX_TRIGGERS + 1) return null;
  if ((order || room.layout.startsWith('recado')) && !ctx.ended) return null;
  if (ctx.again) L.plan.push(...L.plan.slice(0, -1));
  return { level: L, layout: room.layout, symmetric: !APART.has(room.layout), parts: ctx.parts };
}
