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
} from '../levels/LevelSchema.ts';

export interface PlayerBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DerivedLevelState {
  tiles: TileChar[][];
  fakeFloors: boolean[][];
  goal: TileCoord;
  controlsInverted: boolean;
}

export interface TriggerEvalContext {
  level: LevelDefinition;
  trapBitmask: number;
  players: readonly [PlayerBox, PlayerBox];
  buttonPressed: Readonly<Record<string, boolean>>;
  buttonWasPressed: Readonly<Record<string, boolean>>;
  jumpCount: number;
  jumpTicks: readonly number[];
  currentTick: number;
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

  for (let i = 0; i < level.triggers.length; i++) {
    if ((trapBitmask & (1 << i)) === 0) continue;
    const action = level.triggers[i].action;
    switch (action.type) {
      case 'removeTiles':
        for (const pt of expandTileRectList(action.tiles)) {
          tiles[pt.row][pt.col] = '.';
          fakeFloors[pt.row][pt.col] = false;
        }
        break;
      case 'spawnTiles':
        for (const pt of expandTileRectList(action.tiles)) {
          tiles[pt.row][pt.col] = '#';
          fakeFloors[pt.row][pt.col] = false;
        }
        break;
      case 'spawnSpikes': {
        const sp = spikeCharForDir(action.dir);
        for (const pt of expandTileRectList(action.tiles)) {
          tiles[pt.row][pt.col] = sp;
          fakeFloors[pt.row][pt.col] = false;
        }
        break;
      }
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
    }
  }

  return { tiles, fakeFloors, goal, controlsInverted };
}

function expandTileRectList(rects: Parameters<typeof expandTileRect>[0][]): TileCoord[] {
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

export function evaluateTriggers(ctx: TriggerEvalContext): number {
  let mask = ctx.trapBitmask;
  const [p1, p2] = ctx.players;

  for (let i = 0; i < ctx.level.triggers.length; i++) {
    const bit = 1 << i;
    const rule = ctx.level.triggers[i];
    if (rule.once && (mask & bit) !== 0) {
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
        else matched = p1In || p2In;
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
          matched = recent >= cond.count;
        } else {
          matched = ctx.jumpCount >= cond.count;
        }
        break;
      }
    }

    if (matched) {
      mask |= bit;
    } else if (!rule.once) {
      mask &= ~bit;
    }
  }

  return mask;
}
