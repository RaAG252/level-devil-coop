import type { ThemeId } from './Themes.ts';

export const GRID_COLS = 32;
export const GRID_ROWS = 18;
export const TILE_SIZE = 30;
export const WORLD_WIDTH = GRID_COLS * TILE_SIZE; // 960
export const WORLD_HEIGHT = GRID_ROWS * TILE_SIZE; // 540
export const MAX_TRIGGERS_PER_LEVEL = 30;
export const MAX_BOXES = 4;
export const MAX_LEVERS = 8;
export const MAX_KEYS = 4;

/** `R` y `A` son barreras de color: la roja solo deja pasar a P1 y la azul, a P2. */
export type TileChar = '.' | '#' | '^' | 'v' | '<' | '>' | 'B' | 'G' | 'I' | 'J' | 'R' | 'A';
export type SpikeDir = 'up' | 'down' | 'left' | 'right';

export interface TileCoord {
  col: number;
  row: number;
}

export interface TileRect {
  col: number;
  row: number;
  w?: number;
  h?: number;
}

export interface ButtonDef {
  id: string;
  col: number;
  row: number;
}

/** Caja que se empuja andando. Pesa sobre los botones, sirve de escalón y tapa huecos. */
export interface BoxDef {
  id: string;
  /** Celda inferior izquierda. */
  col: number;
  row: number;
  /** 2: ocupa 2 × 2 celdas y solo se mueve si la empujan los dos a la vez. */
  size?: 2;
}

/** Palanca: se queda inclinada hacia donde iba el último jugador que pasó por ella. */
export interface LeverDef {
  id: string;
  col: number;
  row: number;
  /** Empieza inclinada a la derecha. */
  right?: boolean;
}

/** Llave: la lleva quien la toca y cambia de manos cada vez que los dos jugadores se tocan. */
export interface KeyDef {
  id: string;
  col: number;
  row: number;
  /** Cerradura: la llave se gasta cuando quien la lleva llega a ella. */
  lock: TileRect;
}

export interface MovingEntityDef {
  id: string;
  /** `spikes` y `crusher` matan al tocarlos, igual que `saw`. */
  kind: 'platform' | 'saw' | 'spikes' | 'crusher';
  fromCol: number;
  fromRow: number;
  toCol: number;
  toRow: number;
  /** Ancho en celdas (para platform) o diámetro en celdas (para saw). */
  w: number;
  /** Alto en celdas (para platform) o diámetro en celdas (para saw). */
  h: number;
  /** Duración de ida y vuelta completa en ticks de 60 Hz (con `motion`, la del movimiento). */
  periodTicks: number;
  /**
   * Sin `motion` va y viene sin parar. Con él, espera quieta en `from` hasta que salta su trigger:
   * `once` va hasta `to` y se queda; `strike` golpea y vuelve.
   */
  motion?: 'once' | 'strike';
  /** Con `motion`: no se ve ni existe hasta que salta su trigger. */
  hidden?: boolean;
  /** Hacia dónde apuntan los pinchos de `spikes`. */
  dir?: SpikeDir;
  /** Desfase inicial en ticks. */
  phaseTicks?: number;
  /** Índice de trigger que la activa; si se omite, siempre activa. */
  triggerBit?: number;
}

export interface LaserDef {
  id: string;
  orientation: 'h' | 'v';
  col: number;
  row: number;
  /** Longitud en celdas. */
  length: number;
  onTicks: number;
  offTicks: number;
  offsetTicks?: number;
  chargeTicks?: number;
}

export type TriggerCondition =
  | {
      type: 'onZoneEnter';
      rect: TileRect;
      /** `box`: la pisa una caja, no un jugador. */
      who?: 'any' | 'p1' | 'p2' | 'both' | 'box';
    }
  | {
      /** La palanca está inclinada hacia ese lado. */
      type: 'onLever';
      leverId: string;
      right: boolean;
    }
  | {
      /** La llave ha llegado a su cerradura. */
      type: 'onKeyUsed';
      keyId: string;
    }
  | {
      type: 'onButtonPress';
      buttonId: string;
    }
  | {
      type: 'onButtonRelease';
      buttonId: string;
    }
  | {
      type: 'onBothNearGoal';
      radiusTiles?: number;
    }
  | {
      type: 'onJumpCount';
      count: number;
      simultaneousWindowTicks?: number;
      /** Solo cuentan los saltos con los dos dentro: se dibuja como una placa de salto. */
      rect?: TileRect;
    }
  | {
      type: 'onPlayersStacked';
      /** Uno sobre otro dentro de este rectángulo: se dibuja como una placa de tótem. */
      rect?: TileRect;
    }
  | {
      /** Se dibuja como una cuerda entre los dos, que se tensa al acercarse al límite. */
      type: 'onPlayerSeparated';
      maxDistTiles: number;
    }
  | {
      /** Ticks desde que empieza el intento. */
      type: 'onTimer';
      ticks: number;
    };

export type TriggerAction =
  | {
      type: 'removeTiles';
      tiles: TileRect[];
    }
  | {
      type: 'spawnTiles';
      tiles: TileRect[];
    }
  | {
      type: 'spawnSpikes';
      tiles: TileRect[];
      dir?: SpikeDir;
    }
  | {
      type: 'moveGoal';
      to: TileCoord;
    }
  | {
      type: 'invertControls';
      active?: boolean;
    }
  | {
      type: 'fakeFloor';
      tiles: TileRect[];
    }
  | {
      type: 'gravityFlip';
      inverted?: boolean;
    }
  | {
      type: 'swapPlayers';
    }
  | {
      /** Mueren los dos, estén donde estén. */
      type: 'killBoth';
    }
  | {
      type: 'setWind';
      vx: number;
    }
  | {
      /** Varios cambios de golpe con un solo trigger: así un hoyo puede «desplazarse». */
      type: 'setTiles';
      open?: TileRect[];
      solid?: TileRect[];
      spikes?: TileRect[];
      dir?: SpikeDir;
      bounce?: TileRect[];
    }
  | {
      /** Lleva a los jugadores a otro sitio en el momento de saltar. */
      type: 'sendTo';
      p1?: TileCoord;
      p2?: TileCoord;
    }
  | {
      /** Cambia cómo se mueven los dos jugadores. Lo que no se indica vuelve a lo normal. */
      type: 'setRules';
      jump?: number;
      speed?: number;
      airJump?: boolean;
      autoJump?: boolean;
    };

/** Puerta de mentira: se ve igual que la buena, pero no termina el nivel. */
export interface DecoyDef {
  col: number;
  row: number;
  /** Índice del trigger que la hace desaparecer. */
  hideBit?: number;
}

export interface TriggerRule {
  id: string;
  once: boolean;
  /** Retardo en ticks (60 Hz) tras cumplirse la condición antes de activar el bit. */
  delayTicks?: number;
  condition: TriggerCondition;
  action: TriggerAction;
}

export interface LevelDefinition {
  id: number;
  themeId: ThemeId;
  name: string;
  subtitle?: string;
  grid: string[];
  spawns: {
    p1: TileCoord;
    p2: TileCoord;
  };
  buttons?: ButtonDef[];
  boxes?: BoxDef[];
  levers?: LeverDef[];
  keys?: KeyDef[];
  movingEntities?: MovingEntityDef[];
  lasers?: LaserDef[];
  decoys?: DecoyDef[];
  triggers: TriggerRule[];
}

export interface MovingEntityBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type LaserPhase = 'off' | 'charging' | 'on';

/** Fracción del trayecto `from` -> `to` de una entidad con `motion`, a los `elapsed` ticks de saltar. */
function motionProgress(entity: MovingEntityDef, elapsed: number): number {
  const u = Math.max(0, elapsed) / Math.max(6, entity.periodTicks);
  if (entity.motion === 'once') return Math.min(1, u);
  if (u >= 1) return 0;
  if (u < 0.3) return (u / 0.3) ** 2;
  return u < 0.5 ? 1 : (1 - u) / 0.5;
}

/** Tick en el que saltó por última vez cada trigger que mueve algo. */
export type TrapTicks = Readonly<Record<number, number>>;

/** Dónde está una entidad en `tick`, o null si aún no ha aparecido. */
export function getActiveEntityBounds(
  entity: MovingEntityDef,
  tick: number,
  trapBitmask: number,
  trapTicks: TrapTicks
): MovingEntityBounds | null {
  if (!entity.motion) {
    const asleep = entity.triggerBit !== undefined && (trapBitmask & (1 << entity.triggerBit)) === 0;
    return asleep ? null : getMovingEntityBounds(entity, tick);
  }
  const firedAt = trapTicks[entity.triggerBit ?? -1];
  if (firedAt === undefined && entity.hidden) return null;
  const t = firedAt === undefined ? 0 : motionProgress(entity, tick - firedAt);
  return boundsAt(entity, t);
}

function boundsAt(entity: MovingEntityDef, t: number): MovingEntityBounds {
  return {
    x: (entity.fromCol + (entity.toCol - entity.fromCol) * t) * TILE_SIZE,
    y: (entity.fromRow + (entity.toRow - entity.fromRow) * t) * TILE_SIZE,
    w: entity.w * TILE_SIZE,
    h: entity.h * TILE_SIZE,
  };
}

/** Parte de `spikes` o `crusher` que mata: algo menor que el dibujo, como en los pinchos fijos. */
export function getLethalBox(entity: MovingEntityDef, b: MovingEntityBounds): MovingEntityBounds {
  if (entity.kind === 'crusher') return { x: b.x + 3, y: b.y, w: b.w - 6, h: b.h - 2 };
  const out = { x: b.x + 5, y: b.y + 5, w: b.w - 10, h: b.h - 10 };
  const dir = entity.dir ?? 'up';
  if (dir === 'up') return { ...out, y: b.y + 10 };
  if (dir === 'down') return { ...out, y: b.y };
  if (dir === 'left') return { ...out, x: b.x + 10 };
  return { ...out, x: b.x };
}

function getMovingEntityBounds(entity: MovingEntityDef, tick: number): MovingEntityBounds {
  const period = Math.max(12, entity.periodTicks);
  const phase = ((tick + (entity.phaseTicks ?? 0)) % period + period) % period;
  const u = phase / period;
  // Movimiento sinusoidal suave ida y vuelta (0 -> 1 -> 0)
  const t = 0.5 - 0.5 * Math.cos(u * Math.PI * 2);
  return boundsAt(entity, t);
}

export function getLaserPhase(laser: LaserDef, tick: number): LaserPhase {
  const onTicks = Math.max(10, laser.onTicks);
  const offTicks = Math.max(10, laser.offTicks);
  const chargeTicks = Math.min(offTicks, Math.max(0, laser.chargeTicks ?? 24));
  const cycle = onTicks + offTicks;
  const pos = ((tick + (laser.offsetTicks ?? 0)) % cycle + cycle) % cycle;
  if (pos < onTicks) return 'on';
  if (pos >= cycle - chargeTicks) return 'charging';
  return 'off';
}

export function getLaserBounds(laser: LaserDef): MovingEntityBounds {
  if (laser.orientation === 'h') {
    return {
      x: laser.col * TILE_SIZE,
      y: laser.row * TILE_SIZE + 10,
      w: laser.length * TILE_SIZE,
      h: 10,
    };
  }
  return {
    x: laser.col * TILE_SIZE + 10,
    y: laser.row * TILE_SIZE,
    w: 10,
    h: laser.length * TILE_SIZE,
  };
}

export function spikeCharForDir(dir: SpikeDir = 'up'): TileChar {
  switch (dir) {
    case 'down':
      return 'v';
    case 'left':
      return '<';
    case 'right':
      return '>';
    case 'up':
    default:
      return '^';
  }
}

export function isSpikeChar(ch: string): boolean {
  return ch === '^' || ch === 'v' || ch === '<' || ch === '>';
}

/** Macizo para cualquiera. Las barreras de color dependen de quién las toque: `isSolidFor`. */
export function isSolidChar(ch: string): boolean {
  return ch === '#' || ch === 'I' || ch === 'J';
}

/** `who`: jugador que choca con el bloque, o null si es una caja, que no atraviesa ninguna barrera. */
export function isSolidFor(ch: string, who: 0 | 1 | null): boolean {
  return isSolidChar(ch) || (ch === 'R' && who !== 0) || (ch === 'A' && who !== 1);
}

export function expandTileRect(rect: TileRect): TileCoord[] {
  const w = rect.w ?? 1;
  const h = rect.h ?? 1;
  const out: TileCoord[] = [];
  for (let r = rect.row; r < rect.row + h; r++) {
    for (let c = rect.col; c < rect.col + w; c++) {
      if (r >= 0 && r < GRID_ROWS && c >= 0 && c < GRID_COLS) {
        out.push({ col: c, row: r });
      }
    }
  }
  return out;
}

export function findInitialGoal(level: LevelDefinition): TileCoord {
  for (let r = 0; r < level.grid.length; r++) {
    const c = level.grid[r].indexOf('G');
    if (c !== -1) {
      return { col: c, row: r };
    }
  }
  return { col: GRID_COLS - 3, row: GRID_ROWS - 4 };
}

export function validateLevelDefinition(level: LevelDefinition): string[] {
  const errors: string[] = [];
  const validThemes = new Set<ThemeId>(['dungeon', 'factory', 'ice', 'gravity', 'inferno', 'jungle']);
  if (!validThemes.has(level.themeId)) {
    errors.push(`Nivel ${level.id}: themeId inválido '${level.themeId}'.`);
  }
  if (level.grid.length !== GRID_ROWS) {
    errors.push(`Nivel ${level.id}: grid tiene ${level.grid.length} filas (esperadas ${GRID_ROWS}).`);
  }
  const allowed = new Set(['.', '#', '^', 'v', '<', '>', 'B', 'G', 'I', 'J', 'R', 'A']);
  let goalCount = 0;
  for (let r = 0; r < level.grid.length; r++) {
    const row = level.grid[r];
    if (row.length !== GRID_COLS) {
      errors.push(`Nivel ${level.id}: fila ${r} tiene ${row.length} columnas (esperadas ${GRID_COLS}).`);
    }
    for (let c = 0; c < row.length; c++) {
      const ch = row[c];
      if (!allowed.has(ch)) {
        errors.push(`Nivel ${level.id}: carácter inválido '${ch}' en (${c},${r}).`);
      }
      if (ch === 'G') goalCount++;
    }
  }
  if (goalCount !== 1) {
    errors.push(`Nivel ${level.id}: se esperaba exactamente 1 puerta 'G', encontradas ${goalCount}.`);
  }
  for (const [label, spawn] of [
    ['p1', level.spawns.p1],
    ['p2', level.spawns.p2],
  ] as const) {
    const row = level.grid[spawn.row];
    const ch = row?.[spawn.col];
    if (ch === undefined || isSolidFor(ch, label === 'p1' ? 0 : 1) || isSpikeChar(ch)) {
      errors.push(`Nivel ${level.id}: spawn ${label} en (${spawn.col},${spawn.row}) está bloqueado o en pincho.`);
    }
  }
  if ((level.boxes?.length ?? 0) > MAX_BOXES || (level.levers?.length ?? 0) > MAX_LEVERS || (level.keys?.length ?? 0) > MAX_KEYS) {
    errors.push(`Nivel ${level.id}: demasiadas cajas, palancas o llaves para el estado que viaja por la red.`);
  }
  const objects = [
    ...(level.boxes ?? []).flatMap((b) => expandTileRect({ col: b.col, row: b.row - (b.size ?? 1) + 1, w: b.size ?? 1, h: b.size ?? 1 })),
    ...(level.levers ?? []),
    ...(level.keys ?? []),
  ];
  for (const o of objects) {
    if (isSolidFor(level.grid[o.row]?.[o.col] ?? '#', null)) {
      errors.push(`Nivel ${level.id}: hay un objeto dentro de un bloque en (${o.col},${o.row}).`);
    }
  }
  if (level.triggers.length > MAX_TRIGGERS_PER_LEVEL) {
    errors.push(
      `Nivel ${level.id}: tiene ${level.triggers.length} triggers (máximo ${MAX_TRIGGERS_PER_LEVEL} para bitmask 32-bit).`
    );
  }
  for (const ent of level.movingEntities ?? []) {
    if (ent.triggerBit === undefined ? ent.motion !== undefined : !level.triggers[ent.triggerBit]) {
      errors.push(`Nivel ${level.id}: la entidad '${ent.id}' no tiene un trigger válido.`);
    }
  }
  const buttonIds = new Set((level.buttons ?? []).map((b) => b.id));
  for (const btn of level.buttons ?? []) {
    if (level.grid[btn.row]?.[btn.col] !== 'B') {
      errors.push(`Nivel ${level.id}: botón '${btn.id}' no coincide con 'B' en (${btn.col},${btn.row}).`);
    }
  }
  for (const tr of level.triggers) {
    const cond = tr.condition;
    if (cond.type === 'onLever' && !level.levers?.some((l) => l.id === cond.leverId)) {
      errors.push(`Nivel ${level.id}: trigger '${tr.id}' referencia palanca inexistente '${cond.leverId}'.`);
    }
    if (cond.type === 'onKeyUsed' && !level.keys?.some((k) => k.id === cond.keyId)) {
      errors.push(`Nivel ${level.id}: trigger '${tr.id}' referencia llave inexistente '${cond.keyId}'.`);
    }
    if (tr.condition.type === 'onButtonPress' || tr.condition.type === 'onButtonRelease') {
      if (!buttonIds.has(tr.condition.buttonId)) {
        errors.push(`Nivel ${level.id}: trigger '${tr.id}' referencia botón inexistente '${tr.condition.buttonId}'.`);
      }
    }
  }
  return errors;
}
