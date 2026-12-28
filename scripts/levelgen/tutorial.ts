/** Niveles 1–3: el tutorial, hecho a mano. Son los únicos con subtítulo. */
import { GRID_COLS, GRID_ROWS, type LevelDefinition } from '../../src/levels/LevelSchema.ts';
import type { PlanStep } from './solver.ts';

function makeGrid(): string[][] {
  const g: string[][] = [];
  for (let r = 0; r < GRID_ROWS; r++) {
    const row: string[] = [];
    for (let c = 0; c < GRID_COLS; c++) {
      row.push(r === 0 || c === 0 || c === GRID_COLS - 1 ? '#' : '.');
    }
    g.push(row);
  }
  return g;
}

function fill(g: string[][], col: number, row: number, w: number, h: number, ch: string): void {
  for (let r = row; r < row + h; r++) {
    for (let c = col; c < col + w; c++) {
      if (r >= 0 && r < GRID_ROWS && c >= 0 && c < GRID_COLS) {
        g[r][c] = ch;
      }
    }
  }
}

function toGridStrings(g: string[][]): string[] {
  return g.map((row) => row.join(''));
}

export function buildTutorialLevels(): LevelDefinition[] {
  // Nivel 1: tutorial de movimiento y meta (con sorpresa final)
  const g1 = makeGrid();
  fill(g1, 0, 15, 11, 3, '#');
  fill(g1, 14, 15, 18, 3, '#');
  fill(g1, 21, 15, 3, 3, '.');
  fill(g1, 21, 15, 3, 1, '#');
  fill(g1, 21, 17, 3, 1, '^');
  g1[14][28] = 'G';
  const lvl1: LevelDefinition = {
    id: 1,
    themeId: 'dungeon',
    name: '1. Primer Paso',
    subtitle: 'Ambos debéis entrar en la puerta para avanzar',
    grid: toGridStrings(g1),
    spawns: { p1: { col: 2, row: 14 }, p2: { col: 4, row: 14 } },
    buttons: [],
    triggers: [
      {
        id: 't1_fake',
        once: true,
        delayTicks: 6,
        condition: { type: 'onZoneEnter', rect: { col: 19, row: 11, w: 2, h: 4 }, who: 'any' },
        action: { type: 'fakeFloor', tiles: [{ col: 21, row: 15, w: 2, h: 1 }] },
      },
      {
        id: 't1_goal',
        once: true,
        condition: { type: 'onBothNearGoal', radiusTiles: 2.3 },
        action: { type: 'moveGoal', to: { col: 29, row: 14 } },
      },
    ],
  };

  // Nivel 2: tutorial de impulso sobre la cabeza
  const g2 = makeGrid();
  fill(g2, 0, 15, 32, 3, '#');
  fill(g2, 11, 12, 11, 3, '#');
  fill(g2, 12, 13, 9, 2, '.');
  fill(g2, 22, 14, 3, 1, '^');
  fill(g2, 25, 12, 6, 3, '#');
  g2[11][15] = 'B';
  g2[11][28] = 'G';
  const lvl2: LevelDefinition = {
    id: 2,
    themeId: 'dungeon',
    name: '2. Trabajo de Altura',
    subtitle: 'Súbete encima de tu compañero para llegar más alto',
    grid: toGridStrings(g2),
    spawns: { p1: { col: 2, row: 14 }, p2: { col: 4, row: 14 } },
    buttons: [{ id: 'b1', col: 15, row: 11 }],
    triggers: [
      {
        id: 't2_stairs',
        once: true,
        condition: { type: 'onButtonPress', buttonId: 'b1' },
        action: {
          type: 'spawnTiles',
          tiles: [
            // Lejos de la pared: quien hace de escalón está en la columna 10 y no debe quedar encerrado.
            { col: 8, row: 14 },
            { col: 9, row: 13 },
          ],
        },
      },
      {
        id: 't2_fake',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 19, row: 9, w: 2, h: 3 }, who: 'any' },
        action: { type: 'fakeFloor', tiles: [{ col: 21, row: 12 }] },
      },
      {
        id: 't2_spike_surprise',
        once: true,
        delayTicks: 10,
        condition: { type: 'onZoneEnter', rect: { col: 25, row: 9, w: 2, h: 3 }, who: 'any' },
        action: { type: 'spawnSpikes', dir: 'up', tiles: [{ col: 26, row: 11 }] },
      },
    ],
  };

  // Nivel 3: tutorial de botones y relevo
  const g3 = makeGrid();
  fill(g3, 0, 13, 10, 5, '#');
  fill(g3, 10, 13, 9, 5, '.');
  fill(g3, 19, 13, 13, 5, '#');
  fill(g3, 22, 14, 1, 2, '.');
  g3[15][22] = '^';
  g3[12][8] = 'B';
  g3[12][25] = 'B';
  g3[12][29] = 'G';
  const lvl3: LevelDefinition = {
    id: 3,
    themeId: 'dungeon',
    name: '3. Relevo',
    subtitle: 'Algunos botones requieren coordinación entre los dos',
    grid: toGridStrings(g3),
    spawns: { p1: { col: 2, row: 12 }, p2: { col: 4, row: 12 } },
    buttons: [
      { id: 'b1', col: 8, row: 12 },
      { id: 'b2', col: 25, row: 12 },
    ],
    triggers: [
      {
        id: 't3_bridge',
        once: false,
        condition: { type: 'onButtonPress', buttonId: 'b1' },
        action: { type: 'spawnTiles', tiles: [{ col: 10, row: 13, w: 9, h: 1 }] },
      },
      {
        id: 't3_spikes',
        once: false,
        condition: { type: 'onButtonRelease', buttonId: 'b1' },
        action: { type: 'spawnSpikes', dir: 'up', tiles: [{ col: 10, row: 13, w: 9, h: 1 }] },
      },
      {
        id: 't3_hole',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 20, row: 10, w: 2, h: 3 }, who: 'any' },
        action: { type: 'removeTiles', tiles: [{ col: 22, row: 13 }] },
      },
      {
        id: 't3_rescue',
        once: true,
        condition: { type: 'onButtonPress', buttonId: 'b2' },
        action: { type: 'spawnTiles', tiles: [{ col: 11, row: 11, w: 7, h: 1 }] },
      },
    ],
  };

  return [lvl1, lvl2, lvl3];
}

const at = (who: 0 | 1, col: number, row: number, w = 1, h = 1): PlanStep => ({ who, col, row, w, h });

/** Orientación para el resolutor en cada nivel del tutorial. */
export const TUTORIAL_PLANS: PlanStep[][] = [
  [at(0, 15, 13, 2, 2), at(1, 15, 13, 2, 2), at(0, 25, 13, 2, 2), at(1, 25, 13, 2, 2)],
  [at(1, 10, 14), at(0, 15, 11), at(1, 12, 11, 3), at(0, 26, 11, 2), at(1, 26, 11, 2)],
  [at(1, 8, 12), at(0, 25, 12), at(1, 20, 12, 2), at(1, 25, 12)],
];
