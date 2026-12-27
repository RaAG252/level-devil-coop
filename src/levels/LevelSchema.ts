import type { ThemeId } from './Themes.ts';

export const GRID_COLS = 32;
export const GRID_ROWS = 18;
export const TILE_SIZE = 30;
export const WORLD_WIDTH = GRID_COLS * TILE_SIZE; // 960
export const WORLD_HEIGHT = GRID_ROWS * TILE_SIZE; // 540
export const MAX_TRIGGERS_PER_LEVEL = 30;

export type TileChar = '.' | '#' | '^' | 'v' | '<' | '>' | 'B' | 'G' | 'I' | 'J';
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

export interface MovingEntityDef {
  id: string;
  kind: 'platform' | 'saw';
  fromCol: number;
  fromRow: number;
  toCol: number;
  toRow: number;
  /** Ancho en celdas (para platform) o diámetro en celdas (para saw). */
  w: number;
  /** Alto en celdas (para platform) o diámetro en celdas (para saw). */
  h: number;
  /** Duración de ida y vuelta completa en ticks de 60 Hz. */
  periodTicks: number;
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
      who?: 'any' | 'p1' | 'p2' | 'both';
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
    }
  | {
      type: 'onPlayersStacked';
    }
  | {
      type: 'onPlayerSeparated';
      maxDistTiles: number;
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
      type: 'setWind';
      vx: number;
    };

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
  movingEntities?: MovingEntityDef[];
  lasers?: LaserDef[];
  triggers: TriggerRule[];
}

export interface MovingEntityBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type LaserPhase = 'off' | 'charging' | 'on';

export function getMovingEntityBounds(entity: MovingEntityDef, tick: number): MovingEntityBounds {
  const period = Math.max(12, entity.periodTicks);
  const phase = ((tick + (entity.phaseTicks ?? 0)) % period + period) % period;
  const u = phase / period;
  // Movimiento sinusoidal suave ida y vuelta (0 -> 1 -> 0)
  const t = 0.5 - 0.5 * Math.cos(u * Math.PI * 2);
  const col = entity.fromCol + (entity.toCol - entity.fromCol) * t;
  const row = entity.fromRow + (entity.toRow - entity.fromRow) * t;
  return {
    x: col * TILE_SIZE,
    y: row * TILE_SIZE,
    w: entity.w * TILE_SIZE,
    h: entity.h * TILE_SIZE,
  };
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

export function isSolidChar(ch: string): boolean {
  return ch === '#' || ch === 'I' || ch === 'J';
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
  const validThemes = new Set<ThemeId>(['dungeon', 'factory', 'ice', 'gravity', 'inferno']);
  if (!validThemes.has(level.themeId)) {
    errors.push(`Nivel ${level.id}: themeId inválido '${level.themeId}'.`);
  }
  if (level.grid.length !== GRID_ROWS) {
    errors.push(`Nivel ${level.id}: grid tiene ${level.grid.length} filas (esperadas ${GRID_ROWS}).`);
  }
  const allowed = new Set(['.', '#', '^', 'v', '<', '>', 'B', 'G', 'I', 'J']);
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
    if (ch === undefined || isSolidChar(ch) || isSpikeChar(ch)) {
      errors.push(`Nivel ${level.id}: spawn ${label} en (${spawn.col},${spawn.row}) está bloqueado o en pincho.`);
    }
  }
  if (level.triggers.length > MAX_TRIGGERS_PER_LEVEL) {
    errors.push(
      `Nivel ${level.id}: tiene ${level.triggers.length} triggers (máximo ${MAX_TRIGGERS_PER_LEVEL} para bitmask 32-bit).`
    );
  }
  const buttonIds = new Set((level.buttons ?? []).map((b) => b.id));
  for (const btn of level.buttons ?? []) {
    if (level.grid[btn.row]?.[btn.col] !== 'B') {
      errors.push(`Nivel ${level.id}: botón '${btn.id}' no coincide con 'B' en (${btn.col},${btn.row}).`);
    }
  }
  for (const tr of level.triggers) {
    if (tr.condition.type === 'onButtonPress' || tr.condition.type === 'onButtonRelease') {
      if (!buttonIds.has(tr.condition.buttonId)) {
        errors.push(`Nivel ${level.id}: trigger '${tr.id}' referencia botón inexistente '${tr.condition.buttonId}'.`);
      }
    }
  }
  return errors;
}
