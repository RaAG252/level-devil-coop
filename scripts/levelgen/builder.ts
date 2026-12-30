/** Lienzo de construcción: rejilla, trampas y plan de un nivel, con coordenadas locales por tramo. */
import {
  GRID_COLS,
  GRID_ROWS,
  type BoxDef,
  type ButtonDef,
  type DecoyDef,
  type KeyDef,
  type LaserDef,
  type LeverDef,
  type LevelDefinition,
  type MovingEntityDef,
  type TileRect,
  type TriggerAction,
  type TriggerCondition,
  type TriggerRule,
} from '../../src/levels/LevelSchema.ts';
import type { ThemeId } from '../../src/levels/Themes.ts';
import type { PlanStep } from './solver.ts';

export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = (seed ^ 0x9e3779b9) >>> 0;
    for (let i = 0; i < 4; i++) this.next();
  }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(a: number, b: number): number {
    return a + Math.floor(this.next() * (b - a + 1));
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  pick<T>(a: readonly T[]): T {
    return a[Math.floor(this.next() * a.length)];
  }
}

export class Level {
  grid: string[][] = Array.from({ length: GRID_ROWS }, () => Array<string>(GRID_COLS).fill('#'));
  triggers: TriggerRule[] = [];
  buttons: ButtonDef[] = [];
  movers: MovingEntityDef[] = [];
  lasers: LaserDef[] = [];
  decoys: DecoyDef[] = [];
  boxes: BoxDef[] = [];
  levers: LeverDef[] = [];
  keys: KeyDef[] = [];
  plan: PlanStep[] = [];
  /** Los dos avanzan a la vez: van atados o algo los persigue. */
  together = false;
  spawns = { p1: { col: 2, row: 13 }, p2: { col: 3, row: 13 } };
  used: string[] = [];
  id: number;
  themeId: ThemeId;
  rng: Rng;
  /** Dificultad pedida, 0..1. */
  t: number;

  constructor(id: number, themeId: ThemeId, rng: Rng, t: number) {
    this.id = id;
    this.themeId = themeId;
    this.rng = rng;
    this.t = t;
  }

  set(col: number, row: number, ch: string): void {
    if (row >= 0 && row < GRID_ROWS && col >= 0 && col < GRID_COLS) this.grid[row][col] = ch;
  }
  carve(c0: number, r0: number, c1: number, r1: number, ch = '.'): void {
    for (let r = Math.min(r0, r1); r <= Math.max(r0, r1); r++)
      for (let c = Math.max(1, Math.min(c0, c1)); c <= Math.min(GRID_COLS - 2, Math.max(c0, c1)); c++) this.set(c, r, ch);
  }
  trig(condition: TriggerCondition, action: TriggerAction, delayTicks = 0, once = true): number {
    const i = this.triggers.length;
    this.triggers.push({ id: `t${i}`, once, ...(delayTicks > 0 ? { delayTicks } : {}), condition, action });
    return i;
  }
  button(col: number, row: number): string {
    const id = `b${this.buttons.length + 1}`;
    this.set(col, row, 'B');
    this.buttons.push({ id, col, row });
    return id;
  }
  /** Copia de seguridad para deshacer un obstáculo que no cabe. */
  mark(): () => void {
    const g = this.grid.map((r) => r.slice());
    const lists = [this.triggers, this.buttons, this.movers, this.lasers, this.plan, this.decoys, this.boxes, this.levers, this.keys];
    const lengths = lists.map((l) => l.length);
    return () => {
      this.grid = g;
      lists.forEach((l, i) => (l.length = lengths[i]));
    };
  }
  goal(col: number, row: number): void {
    for (const line of this.grid) for (let c = 0; c < GRID_COLS; c++) if (line[c] === 'G') line[c] = '.';
    this.set(col, row, 'G');
  }
  toDefinition(name: string): LevelDefinition {
    return {
      id: this.id,
      themeId: this.themeId,
      name,
      grid: this.grid.map((r) => r.join('')),
      spawns: this.spawns,
      buttons: this.buttons,
      ...(this.movers.length ? { movingEntities: this.movers } : {}),
      ...(this.lasers.length ? { lasers: this.lasers } : {}),
      ...(this.decoys.length ? { decoys: this.decoys } : {}),
      ...(this.boxes.length ? { boxes: this.boxes } : {}),
      ...(this.levers.length ? { levers: this.levers } : {}),
      ...(this.keys.length ? { keys: this.keys } : {}),
      triggers: this.triggers,
    };
  }
}

/**
 * Tramo de recorrido. dx avanza en el sentido de la marcha; dy=0 es la fila del suelo y
 * dy=1 la primera fila de aire. Así un mismo obstáculo sirve hacia los dos lados.
 */
export class Lane {
  L: Level;
  x0: number;
  dir: 1 | -1;
  /** Fila del suelo. */
  f: number;
  /** Primera fila de aire bajo el techo. */
  top: number;
  /** Filas macizas disponibles bajo la superficie. */
  deep: number;
  constructor(L: Level, x0: number, dir: 1 | -1, f: number, top: number, deep: number) {
    this.L = L;
    this.x0 = x0;
    this.dir = dir;
    this.f = f;
    this.top = top;
    this.deep = deep;
  }
  get t(): number {
    return this.L.t;
  }
  get rng(): Rng {
    return this.L.rng;
  }
  get head(): number {
    return this.f - this.top;
  }
  at(dx: number): Lane {
    return new Lane(this.L, this.x0 + dx * this.dir, this.dir, this.f, this.top, this.deep);
  }
  col(dx: number, w = 1): number {
    return this.dir > 0 ? this.x0 + dx : this.x0 - dx - w + 1;
  }
  rect(dx: number, dy: number, w = 1, h = 1): TileRect {
    return { col: this.col(dx, w), row: this.f - dy - h + 1, w, h };
  }
  fill(dx: number, dy: number, w: number, h: number, ch: string): void {
    if (w <= 0 || h <= 0) return;
    const r = this.rect(dx, dy, w, h);
    const bottom = Math.min(r.row + h - 1, this.f + this.deep - 1); // no invadir la planta de abajo
    if (bottom < r.row) return;
    this.L.carve(r.col, r.row, r.col + w - 1, bottom, ch);
  }
  /** Entre el valor fácil y el difícil según la dificultad del nivel. */
  lerp(easy: number, hard: number): number {
    return Math.round(easy + (hard - easy) * this.t);
  }
  zone(
    dx: number,
    dy: number,
    w: number,
    h: number,
    action: TriggerAction,
    delay = 0,
    o: { who?: 'any' | 'both' | 'p1' | 'p2' | 'box'; once?: boolean } = {}
  ): number {
    return this.L.trig(
      { type: 'onZoneEnter', rect: this.rect(dx, dy, w, h), who: o.who ?? 'any' },
      action,
      delay,
      o.once ?? true
    );
  }
  /** Foso visible con pinchos al fondo. */
  pit(dx: number, w: number): void {
    if (this.deep >= 3) {
      this.fill(dx, -1, w, 2, '.');
      this.fill(dx, -2, w, 1, '^');
    } else {
      this.fill(dx, 0, w, 1, '^');
    }
  }
  /** Suelo aparentemente macizo que se convierte en foso. */
  trapPit(dx: number, w: number, z: [number, number, number, number], delay: number): void {
    if (this.deep >= 3 && this.rng.chance(0.5)) {
      this.zone(...z, { type: 'removeTiles', tiles: [this.rect(dx, -1, w, 2)] }, delay);
      this.zone(...z, { type: 'spawnSpikes', dir: 'up', tiles: [this.rect(dx, -2, w, 1)] }, delay);
    } else {
      this.zone(...z, { type: 'spawnSpikes', dir: 'up', tiles: [this.rect(dx, 0, w, 1)] }, delay);
    }
  }
  /** Baldosas que solo aguantan unos ticks bajo los pies y luego vuelven. */
  crumble(dx: number, w: number, delay: number, dy = 0): void {
    this.zone(dx, dy + 1, w, 1, { type: 'spawnSpikes', dir: 'up', tiles: [this.rect(dx, dy, w, 1)] }, delay, {
      once: false,
    });
  }
  spikes(dx: number, dy: number, w: number, ch: '^' | 'v'): void {
    this.fill(dx, dy, w, 1, ch);
  }
  mover(
    kind: MovingEntityDef['kind'],
    a: [number, number],
    b: [number, number],
    w: number,
    h: number,
    periodTicks: number,
    phaseTicks = 0,
    triggerBit?: number,
    extra: Pick<MovingEntityDef, 'motion' | 'hidden' | 'dir'> = {}
  ): void {
    const conv = ([dx, dy]: [number, number]) => ({
      col: this.dir > 0 ? this.x0 + dx : this.x0 - dx - w + 1,
      row: this.f - dy - h + 1,
    });
    const p = conv(a);
    const q = conv(b);
    this.L.movers.push({
      id: `m${this.L.movers.length + 1}`,
      kind,
      fromCol: p.col,
      fromRow: p.row,
      toCol: q.col,
      toRow: q.row,
      w,
      h,
      periodTicks,
      phaseTicks,
      ...(triggerBit !== undefined ? { triggerBit } : {}),
      ...extra,
    });
  }
  /** Algo que se mueve una vez cuando alguien pisa `z`; espera quieto (o invisible) en `a`. */
  launch(
    kind: MovingEntityDef['kind'],
    z: [number, number, number, number],
    delay: number,
    a: [number, number],
    b: [number, number],
    size: [number, number],
    ticks: number,
    extra: Pick<MovingEntityDef, 'motion' | 'hidden'> & { dir?: 'up' | 'down' | 'ahead' | 'back'; once?: boolean } = {}
  ): number {
    const bit = this.zone(...z, { type: 'removeTiles', tiles: [] }, delay, { once: extra.once ?? true });
    const side = extra.dir === 'ahead' ? this.dir : -this.dir;
    const dir = extra.dir === 'ahead' || extra.dir === 'back' ? (side > 0 ? 'right' : 'left') : extra.dir;
    this.mover(kind, a, b, size[0], size[1], ticks, 0, bit, {
      motion: extra.motion ?? 'once',
      ...(extra.hidden ? { hidden: true } : {}),
      ...(dir ? { dir } : {}),
    });
    return bit;
  }
  /** Cambio de suelo: abre fosos con pinchos en unas columnas y rellena otras. Cada par es [dx, ancho]. */
  shift(open: Array<[number, number]>, close: Array<[number, number]> = []): TriggerAction {
    const deep = this.deep >= 3;
    return {
      type: 'setTiles',
      solid: close.map(([dx, w]) => (deep ? this.rect(dx, -2, w, 3) : this.rect(dx, 0, w, 1))),
      open: deep ? open.map(([dx, w]) => this.rect(dx, -1, w, 2)) : [],
      spikes: open.map(([dx, w]) => this.rect(dx, deep ? -2 : 0, w, 1)),
    };
  }
  laser(o: 'h' | 'v', dx: number, dy: number, length: number, on: number, off: number, offset = 0): void {
    const r = o === 'h' ? this.rect(dx, dy, length, 1) : this.rect(dx, dy, 1, length);
    this.L.lasers.push({
      id: `l${this.L.lasers.length + 1}`,
      orientation: o,
      col: r.col,
      row: r.row,
      length,
      onTicks: on,
      offTicks: off,
      offsetTicks: offset,
      chargeTicks: 24,
    });
  }
  button(dx: number, dy = 1): string {
    return this.L.button(this.col(dx), this.f - dy);
  }
  /** Caja cuya esquina inferior de entrada queda en (dx, dy). Devuelve su número. */
  box(dx: number, dy = 1, size: 1 | 2 = 1): number {
    const r = this.rect(dx, dy, size, 1);
    const i = this.L.boxes.length;
    this.L.boxes.push({ id: `c${i + 1}`, col: r.col, row: r.row, ...(size === 2 ? { size } : {}) });
    return i;
  }
  /** Palanca inclinada hacia atrás: quien avanza la empuja hacia delante. */
  lever(dx: number, dy = 1): { ahead: TriggerCondition; back: TriggerCondition } {
    const id = `p${this.L.levers.length + 1}`;
    this.L.levers.push({ id, col: this.col(dx), row: this.f - dy, ...(this.dir < 0 ? { right: true } : {}) });
    return {
      ahead: { type: 'onLever', leverId: id, right: this.dir > 0 },
      back: { type: 'onLever', leverId: id, right: this.dir < 0 },
    };
  }
  /** Llave en (dx, dy) que abre `lock` al llegar a él. */
  key(dx: number, dy: number, lock: TileRect, action: TriggerAction): { index: number; bit: number } {
    const index = this.L.keys.length;
    this.L.keys.push({ id: `k${index + 1}`, col: this.col(dx), row: this.f - dy, lock });
    return { index, bit: this.L.trig({ type: 'onKeyUsed', keyId: `k${index + 1}` }, action) };
  }
  go(who: 0 | 1 | 2, dx: number, w = 1, dy = 1, h = 2, extra: Omit<PlanStep, 'who' | 'col' | 'row' | 'w' | 'h'> = {}): void {
    const r = this.rect(dx, dy, w, h);
    this.L.plan.push({ who, col: r.col, row: r.row, w, h, ...extra });
  }
  both(dx: number, w = 1, dy = 1): void {
    if (this.L.together) return this.go(2, dx, w, dy);
    this.go(0, dx, w, dy);
    this.go(1, dx, w, dy);
  }
}
