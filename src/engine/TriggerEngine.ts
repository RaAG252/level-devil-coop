import {
  GRID_COLS,
  GRID_ROWS,
  TILE_SIZE,
  expandTileRect,
  findInitialGoal,
  spikeCharForDir,
  type LevelDefinition,
  type TileChar,
  type TileCoord,
  type TileRect,
} from '../levels/LevelSchema.ts';

export interface PlayerBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Sin coger, en manos de P1, en manos de P2 o gastada en su cerradura. */
export const KEY_HOME = 0;
export const KEY_P1 = 1;
export const KEY_P2 = 2;
export const KEY_USED = 3;
export type KeyPlace = 0 | 1 | 2 | 3;

export interface DerivedLevelState {
  tiles: TileChar[][];
  fakeFloors: boolean[][];
  goal: TileCoord;
  controlsInverted: boolean;
  gravityInverted: boolean;
  windVx: number;
  jumpScale: number;
  speedScale: number;
  /** Se puede saltar también en el aire. */
  airJump: boolean;
  /** Los jugadores saltan solos cada vez que tocan suelo. */
  autoJump: boolean;
  /** Los dos mueren en este mismo tick. */
  deadly: boolean;
}

export interface TriggerEvalContext {
  level: LevelDefinition;
  trapBitmask: number;
  players: readonly [PlayerBox, PlayerBox];
  buttonPressed: Readonly<Record<string, boolean>>;
  buttonWasPressed: Readonly<Record<string, boolean>>;
  boxes: readonly PlayerBox[];
  /** Palancas inclinadas a la derecha, en el orden de `level.levers`. */
  leverRight: readonly boolean[];
  /** Dónde está cada llave, en el orden de `level.keys`. */
  keys: readonly KeyPlace[];
  playersStacked: boolean;
  jumpCount: number;
  jumpTicks: readonly number[];
  currentTick: number;
  /** En el Invitado: la posición de P1 es antigua, así que la distancia entre los dos no es de fiar. */
  predicting?: boolean;
  /** Mapa mutable (en el Host) de contadores pendientes para reglas con delayTicks. */
  pendingDelays?: Record<number, number>;
}

export function deriveLevelState(level: LevelDefinition, trapBitmask: number): DerivedLevelState {
  const tiles: TileChar[][] = [];
  const fakeFloors: boolean[][] = [];
  for (let r = 0; r < GRID_ROWS; r++) {
    const rowStr = level.grid[r] ?? '';
    const tileRow: TileChar[] = [];
    const fakeRow: boolean[] = [];
    for (let c = 0; c < GRID_COLS; c++) {
      const ch = (rowStr[c] ?? '.') as TileChar;
      tileRow.push(ch === 'G' ? '.' : ch);
      fakeRow.push(false);
    }
    tiles.push(tileRow);
    fakeFloors.push(fakeRow);
  }

  let goal = findInitialGoal(level);
  let controlsInverted = false;
  let gravityInverted = false;
  let windVx = 0;
  let deadly = false;
  const rules = { jumpScale: 1, speedScale: 1, airJump: false, autoJump: false };
  const paint = (rects: TileRect[] | undefined, ch: TileChar): void => {
    for (const pt of expandTileRectList(rects ?? [])) {
      tiles[pt.row][pt.col] = ch;
      fakeFloors[pt.row][pt.col] = false;
    }
  };

  for (let i = 0; i < level.triggers.length; i++) {
    if ((trapBitmask & (1 << i)) === 0) continue;
    const action = level.triggers[i].action;
    switch (action.type) {
      case 'removeTiles':
        paint(action.tiles, '.');
        break;
      case 'spawnTiles':
        paint(action.tiles, '#');
        break;
      case 'spawnSpikes':
        paint(action.tiles, spikeCharForDir(action.dir));
        break;
      case 'setTiles':
        paint(action.open, '.');
        paint(action.solid, '#');
        paint(action.spikes, spikeCharForDir(action.dir));
        paint(action.bounce, 'J');
        break;
      case 'setRules':
        rules.jumpScale = action.jump ?? 1;
        rules.speedScale = action.speed ?? 1;
        rules.airJump = action.airJump ?? false;
        rules.autoJump = action.autoJump ?? false;
        break;
      case 'moveGoal':
        goal = { col: action.to.col, row: action.to.row };
        break;
      case 'invertControls':
        controlsInverted = action.active ?? true;
        break;
      case 'fakeFloor':
        for (const pt of expandTileRectList(action.tiles)) {
          tiles[pt.row][pt.col] = '.';
          fakeFloors[pt.row][pt.col] = true;
        }
        break;
      case 'gravityFlip':
        gravityInverted = action.inverted ?? true;
        break;
      case 'setWind':
        windVx = action.vx;
        break;
      case 'killBoth':
        deadly = true;
        break;
      case 'swapPlayers':
      case 'sendTo':
        // Efecto instantáneo gestionado en PhysicsSim cuando el bit pasa 0 -> 1.
        break;
    }
  }

  return { tiles, fakeFloors, goal, controlsInverted, gravityInverted, windVx, deadly, ...rules };
}

function expandTileRectList(rects: TileRect[]): TileCoord[] {
  const out: TileCoord[] = [];
  for (const rect of rects) {
    out.push(...expandTileRect(rect));
  }
  return out;
}

function boxOverlapsTileRect(box: PlayerBox, rect: Parameters<typeof expandTileRect>[0]): boolean {
  const x = rect.col * TILE_SIZE;
  const y = rect.row * TILE_SIZE;
  const w = (rect.w ?? 1) * TILE_SIZE;
  const h = (rect.h ?? 1) * TILE_SIZE;
  return box.x < x + w && box.x + box.w > x && box.y < y + h && box.y + box.h > y;
}

function bothInside(p1: PlayerBox, p2: PlayerBox, rect: TileRect | undefined): boolean {
  return !rect || (boxOverlapsTileRect(p1, rect) && boxOverlapsTileRect(p2, rect));
}

export function evaluateTriggers(ctx: TriggerEvalContext): number {
  let mask = ctx.trapBitmask;
  const [p1, p2] = ctx.players;

  for (let i = 0; i < ctx.level.triggers.length; i++) {
    const bit = 1 << i;
    const rule = ctx.level.triggers[i];
    if (rule.once && (mask & bit) !== 0) {
      continue;
    }

    // Si ya hay un retardo armado para una regla once, descontarlo hasta disparar.
    const delayTicks = rule.delayTicks ?? 0;
    if (rule.once && delayTicks > 0 && ctx.pendingDelays && ctx.pendingDelays[i] !== undefined) {
      ctx.pendingDelays[i]--;
      if (ctx.pendingDelays[i] <= 0) {
        delete ctx.pendingDelays[i];
        mask |= bit;
      }
      continue;
    }

    let matched = false;
    const cond = rule.condition;
    switch (cond.type) {
      case 'onZoneEnter': {
        const who = cond.who ?? 'any';
        const p1In = boxOverlapsTileRect(p1, cond.rect);
        const p2In = boxOverlapsTileRect(p2, cond.rect);
        if (who === 'p1') matched = p1In;
        else if (who === 'p2') matched = p2In;
        else if (who === 'both') matched = p1In && p2In;
        else if (who === 'box') matched = ctx.boxes.some((b) => boxOverlapsTileRect(b, cond.rect));
        else matched = p1In || p2In;
        break;
      }
      case 'onLever': {
        const k = (ctx.level.levers ?? []).findIndex((l) => l.id === cond.leverId);
        matched = ctx.leverRight[k] === cond.right;
        break;
      }
      case 'onKeyUsed': {
        const k = (ctx.level.keys ?? []).findIndex((key) => key.id === cond.keyId);
        matched = ctx.keys[k] === KEY_USED;
        break;
      }
      case 'onButtonPress': {
        matched = Boolean(ctx.buttonPressed[cond.buttonId]);
        break;
      }
      case 'onButtonRelease': {
        const wasPressed = Boolean(ctx.buttonWasPressed[cond.buttonId]);
        const isPressed = Boolean(ctx.buttonPressed[cond.buttonId]);
        matched = wasPressed && !isPressed;
        break;
      }
      case 'onBothNearGoal': {
        const derived = deriveLevelState(ctx.level, mask);
        const gx = derived.goal.col * TILE_SIZE + TILE_SIZE * 0.5;
        const gy = derived.goal.row * TILE_SIZE + TILE_SIZE * 0.5;
        const radius = (cond.radiusTiles ?? 2.5) * TILE_SIZE;
        const d1 = Math.hypot(p1.x + p1.w * 0.5 - gx, p1.y + p1.h * 0.5 - gy);
        const d2 = Math.hypot(p2.x + p2.w * 0.5 - gx, p2.y + p2.h * 0.5 - gy);
        matched = d1 <= radius && d2 <= radius;
        break;
      }
      case 'onJumpCount': {
        if (cond.simultaneousWindowTicks !== undefined && cond.simultaneousWindowTicks > 0) {
          const minTick = ctx.currentTick - cond.simultaneousWindowTicks;
          let recent = 0;
          for (let j = ctx.jumpTicks.length - 1; j >= 0; j--) {
            if (ctx.jumpTicks[j] >= minTick) recent++;
            else break;
          }
          matched = recent >= cond.count && bothInside(p1, p2, cond.rect);
        } else {
          matched = ctx.jumpCount >= cond.count;
        }
        break;
      }
      case 'onPlayersStacked': {
        matched = ctx.playersStacked && bothInside(p1, p2, cond.rect);
        break;
      }
      case 'onTimer': {
        matched = ctx.currentTick >= cond.ticks;
        break;
      }
      case 'onPlayerSeparated': {
        const distPx = Math.hypot(p1.x - p2.x, p1.y - p2.y);
        matched = !ctx.predicting && distPx >= cond.maxDistTiles * TILE_SIZE;
        break;
      }
    }

    if (matched) {
      if (delayTicks > 0 && ctx.pendingDelays) {
        if (ctx.pendingDelays[i] === undefined) {
          ctx.pendingDelays[i] = delayTicks;
        } else {
          ctx.pendingDelays[i]--;
          if (ctx.pendingDelays[i] <= 0) {
            delete ctx.pendingDelays[i];
            mask |= bit;
          }
        }
      } else {
        mask |= bit;
      }
    } else if (!rule.once) {
      if (ctx.pendingDelays) delete ctx.pendingDelays[i];
      mask &= ~bit;
    }
  }

  return mask;
}
