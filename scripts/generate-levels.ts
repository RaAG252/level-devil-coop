import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  GRID_COLS,
  GRID_ROWS,
  validateLevelDefinition,
  type ButtonDef,
  type LaserDef,
  type LevelDefinition,
  type MovingEntityDef,
  type TriggerRule,
} from '../src/levels/LevelSchema.ts';
import type { ThemeId } from '../src/levels/Themes.ts';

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

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

const IRONIC_NAMES = [
  'Paseo Inocente',
  'Fácil, ¿No?',
  'Nada Raro',
  'Confía',
  'Todo Bien',
  'Casi Está',
  'Sin Prisa',
  'Calma',
  'Solo un Salto',
  'Pista Segura',
  'Último Paso',
  'Tranquilidad',
  'Nivel Amable',
  'Camino Recto',
  'Sin Trucos',
  'Directo a Meta',
  'Otro Intento',
  'Pan Comido',
  'Bienvenidos',
  'Qué Suerte',
  'Poca Cosa',
  'Suerte Doble',
  'Por Aquí',
  'No Mires',
];

function ironicName(id: number): string {
  const base = IRONIC_NAMES[(id - 4) % IRONIC_NAMES.length];
  return `${id}. ${base}`;
}

function buildTutorialLevels(): LevelDefinition[] {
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
            { col: 9, row: 14 },
            { col: 10, row: 13 },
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

function buildDungeonLevel(idxInTheme: number): LevelDefinition {
  const id = idxInTheme + 1;
  const tier = Math.floor(idxInTheme / 8); // 0..4
  const arch = idxInTheme % 8;
  const g = makeGrid();
  const buttons: ButtonDef[] = [];
  const triggers: TriggerRule[] = [];
  const p1 = { col: 2, row: 13 };
  const p2 = { col: 4, row: 13 };
  const delayBase = Math.max(4, 16 - tier * 3);

  if (arch === 0) {
    // Islas estrechas con doble engaño: colapsa suelo + caen pinchos en isla segura
    fill(g, 0, 14, 7, 4, '#');
    fill(g, 10, 14, 4, 4, '#');
    fill(g, 17, 13, 4, 5, '#');
    fill(g, 24, 12, 7, 6, '#');
    fill(g, 9, 8, 12, 1, '#');
    g[11][28] = 'G';
    triggers.push(
      {
        id: 'rm_is1',
        once: true,
        delayTicks: delayBase,
        condition: { type: 'onZoneEnter', rect: { col: 9, row: 11, w: 3, h: 3 }, who: 'any' },
        action: { type: 'removeTiles', tiles: [{ col: 12, row: 14, w: 2, h: 1 }] },
      },
      {
        id: 'sp_ceil',
        once: true,
        delayTicks: Math.max(6, 14 - tier * 2),
        condition: { type: 'onZoneEnter', rect: { col: 16, row: 10, w: 3, h: 3 }, who: 'any' },
        action: { type: 'spawnSpikes', dir: 'down', tiles: [{ col: 17, row: 9, w: 3, h: 1 }] },
      },
      {
        id: 'sp_goal',
        once: true,
        condition: { type: 'onBothNearGoal', radiusTiles: 2.4 },
        action: { type: 'moveGoal', to: { col: 29, row: 11 } },
      },
      {
        id: 'rm_end',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 24, row: 9, w: 2, h: 3 }, who: 'any' },
        action: { type: 'fakeFloor', tiles: [{ col: 26, row: 12 }] },
      }
    );
  } else if (arch === 1) {
    // Puerta que huye 2 veces + pinchos sorpresa en el suelo
    fill(g, 0, 14, 32, 4, '#');
    const balX = clamp(15 + (tier % 3), 14, 17);
    g[13][10] = 'G';
    fill(g, balX, 11, 31 - balX, 3, '#');
    fill(g, balX + 1, 12, 3, 2, '.');
    g[10][balX + 2] = 'B';
    buttons.push({ id: 'b1', col: balX + 2, row: 10 });
    fill(g, 6, 8, 6, 1, '#');
    triggers.push(
      {
        id: 'flee_1',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 8, row: 11, w: 3, h: 3 }, who: 'any' },
        action: { type: 'moveGoal', to: { col: balX + 6, row: 10 } },
      },
      {
        id: 'spike_floor',
        once: true,
        condition: { type: 'onJumpCount', count: 2 },
        action: { type: 'spawnSpikes', dir: 'up', tiles: [{ col: 11, row: 13, w: 2, h: 1 }] },
      },
      {
        id: 'st_b1',
        once: true,
        condition: { type: 'onButtonPress', buttonId: 'b1' },
        action: { type: 'spawnTiles', tiles: [{ col: balX - 2, row: 13 }, { col: balX - 1, row: 12 }] },
      },
      {
        id: 'ceil_stack',
        once: true,
        delayTicks: delayBase,
        condition: { type: 'onPlayersStacked' },
        action: { type: 'spawnSpikes', dir: 'down', tiles: [{ col: 8, row: 9, w: 3, h: 1 }] },
      },
      {
        id: 'flee_2',
        once: true,
        condition: { type: 'onBothNearGoal', radiusTiles: 2.5 },
        action: { type: 'moveGoal', to: { col: 28, row: 10 } },
      }
    );
  } else if (arch === 2) {
    // Puente con botón traidor + hueco tras cruzar + pincho al aterrizar
    fill(g, 0, 13, 9, 5, '#');
    fill(g, 9, 13, 10, 5, '.');
    fill(g, 19, 13, 13, 5, '#');
    p1.row = 12;
    p2.row = 12;
    g[12][7] = 'B';
    g[12][25] = 'B';
    g[12][29] = 'G';
    buttons.push({ id: 'b1', col: 7, row: 12 }, { id: 'b2', col: 25, row: 12 });
    fill(g, 21, 14, 2, 2, '.');
    fill(g, 21, 16, 2, 1, '^');
    triggers.push(
      {
        id: 'br_on',
        once: false,
        condition: { type: 'onButtonPress', buttonId: 'b1' },
        action: { type: 'spawnTiles', tiles: [{ col: 9, row: 13, w: 10, h: 1 }] },
      },
      {
        id: 'br_off',
        once: false,
        condition: { type: 'onButtonRelease', buttonId: 'b1' },
        action: { type: 'spawnSpikes', dir: 'up', tiles: [{ col: 9, row: 13, w: 10, h: 1 }] },
      },
      {
        id: 'rm_after',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 19, row: 9, w: 2, h: 4 }, who: 'any' },
        action: { type: 'removeTiles', tiles: [{ col: 21, row: 13, w: 2, h: 1 }] },
      },
      {
        id: 'rescue_sky',
        once: true,
        condition: { type: 'onButtonPress', buttonId: 'b2' },
        action: { type: 'spawnTiles', tiles: [{ col: 10, row: 11, w: 8, h: 1 }] },
      },
      {
        id: 'troll_btn',
        once: true,
        delayTicks: Math.max(12, 28 - tier * 4),
        condition: { type: 'onButtonPress', buttonId: 'b1' },
        action: { type: 'spawnSpikes', dir: 'up', tiles: [{ col: 5, row: 12 }] },
      }
    );
  } else if (arch === 3) {
    // Pasillo de techo bajo con pinchos por salto individual y salto conjunto
    fill(g, 0, 14, 32, 4, '#');
    fill(g, 5, 8, 17, 2, '#');
    fill(g, 9, 13, 2, 1, '^');
    fill(g, 14, 13, 2, 1, '^');
    fill(g, 19, 13, 2, 1, '^');
    fill(g, 24, 11, 7, 3, '#');
    g[10][28] = 'G';
    triggers.push(
      {
        id: 'c1',
        once: true,
        condition: { type: 'onJumpCount', count: 2 },
        action: { type: 'spawnSpikes', dir: 'down', tiles: [{ col: 7, row: 10, w: 3, h: 1 }] },
      },
      {
        id: 'c2',
        once: true,
        condition: { type: 'onJumpCount', count: 2, simultaneousWindowTicks: 22 },
        action: { type: 'spawnSpikes', dir: 'down', tiles: [{ col: 12, row: 10, w: 4, h: 1 }] },
      },
      {
        id: 'c3',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 17, row: 10, w: 2, h: 4 }, who: 'any' },
        action: { type: 'spawnSpikes', dir: 'down', tiles: [{ col: 17, row: 10, w: 3, h: 1 }] },
      },
      {
        id: 'rm_ledge',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 22, row: 9, w: 2, h: 4 }, who: 'any' },
        action: { type: 'fakeFloor', tiles: [{ col: 24, row: 11 }] },
      }
    );
  } else if (arch === 4) {
    // Salto de fe con bloques fantasma sobre foso de pinchos
    fill(g, 0, 14, 7, 4, '#');
    fill(g, 7, 14, 18, 4, '.');
    fill(g, 7, 16, 18, 1, '^');
    fill(g, 9, 13, 3, 1, '#');
    fill(g, 14, 12, 3, 1, '#');
    fill(g, 19, 12, 3, 1, '#');
    fill(g, 25, 13, 7, 5, '#');
    g[12][28] = 'G';
    triggers.push(
      {
        id: 'ff1',
        once: true,
        delayTicks: Math.max(8, 22 - tier * 3),
        condition: { type: 'onZoneEnter', rect: { col: 9, row: 11, w: 2, h: 2 }, who: 'any' },
        action: { type: 'fakeFloor', tiles: [{ col: 11, row: 13 }] },
      },
      {
        id: 'ff2',
        once: true,
        delayTicks: Math.max(8, 20 - tier * 3),
        condition: { type: 'onZoneEnter', rect: { col: 14, row: 10, w: 2, h: 2 }, who: 'any' },
        action: { type: 'fakeFloor', tiles: [{ col: 16, row: 12 }] },
      },
      {
        id: 'ff3',
        once: true,
        delayTicks: Math.max(8, 18 - tier * 2),
        condition: { type: 'onZoneEnter', rect: { col: 19, row: 10, w: 2, h: 2 }, who: 'any' },
        action: { type: 'fakeFloor', tiles: [{ col: 21, row: 12 }] },
      },
      {
        id: 'goal_shift',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 25, row: 10, w: 2, h: 3 }, who: 'any' },
        action: { type: 'spawnSpikes', dir: 'up', tiles: [{ col: 26, row: 12 }] },
      }
    );
  } else if (arch === 5) {
    // Emboscada doble al apilarse + botón aéreo
    fill(g, 0, 14, 32, 4, '#');
    fill(g, 11, 11, 6, 3, '#');
    fill(g, 17, 13, 5, 1, '^');
    fill(g, 22, 11, 9, 3, '#');
    fill(g, 10, 7, 8, 1, '#');
    g[10][13] = 'B';
    g[10][28] = 'G';
    buttons.push({ id: 'b1', col: 13, row: 10 });
    triggers.push(
      {
        id: 'bridge_air',
        once: true,
        condition: { type: 'onButtonPress', buttonId: 'b1' },
        action: {
          type: 'spawnTiles',
          tiles: [
            { col: 18, row: 11, w: 3, h: 1 },
            { col: 9, row: 13 },
            { col: 10, row: 12 },
          ],
        },
      },
      {
        id: 'stack_trap',
        once: true,
        delayTicks: Math.max(8, 18 - tier * 2),
        condition: { type: 'onPlayersStacked' },
        action: { type: 'spawnSpikes', dir: 'down', tiles: [{ col: 10, row: 8, w: 3, h: 1 }] },
      },
      {
        id: 'fake_last',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 22, row: 8, w: 2, h: 3 }, who: 'any' },
        action: { type: 'fakeFloor', tiles: [{ col: 24, row: 11 }] },
      },
      {
        id: 'sp_last',
        once: true,
        condition: { type: 'onBothNearGoal', radiusTiles: 2.3 },
        action: { type: 'spawnSpikes', dir: 'up', tiles: [{ col: 26, row: 10 }] },
      }
    );
  } else if (arch === 6) {
    // Suelo que se abre en cascada detrás y delante
    fill(g, 0, 14, 32, 4, '#');
    fill(g, 8, 14, 3, 2, '.');
    fill(g, 8, 14, 3, 1, '#');
    fill(g, 8, 16, 3, 1, '^');
    fill(g, 15, 14, 3, 2, '.');
    fill(g, 15, 14, 3, 1, '#');
    fill(g, 15, 16, 3, 1, '^');
    fill(g, 23, 12, 8, 2, '#');
    g[11][28] = 'G';
    triggers.push(
      {
        id: 'cas1',
        once: true,
        delayTicks: Math.max(4, 14 - tier * 2),
        condition: { type: 'onZoneEnter', rect: { col: 6, row: 10, w: 2, h: 4 }, who: 'any' },
        action: { type: 'removeTiles', tiles: [{ col: 8, row: 14, w: 3, h: 1 }] },
      },
      {
        id: 'cas2',
        once: true,
        delayTicks: Math.max(4, 12 - tier * 2),
        condition: { type: 'onZoneEnter', rect: { col: 13, row: 10, w: 2, h: 4 }, who: 'any' },
        action: { type: 'removeTiles', tiles: [{ col: 15, row: 14, w: 3, h: 1 }] },
      },
      {
        id: 'cas3',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 20, row: 10, w: 2, h: 4 }, who: 'any' },
        action: { type: 'spawnSpikes', dir: 'up', tiles: [{ col: 21, row: 13 }] },
      },
      {
        id: 'cas_goal',
        once: true,
        condition: { type: 'onBothNearGoal', radiusTiles: 2.1 },
        action: { type: 'moveGoal', to: { col: 25, row: 11 } },
      }
    );
  } else {
    // Combo Mazmorra: pared + techo + botón + puerta fugitiva
    fill(g, 0, 14, 32, 4, '#');
    fill(g, 12, 11, 9, 3, '#');
    fill(g, 21, 13, 4, 1, '^');
    fill(g, 25, 11, 6, 3, '#');
    fill(g, 12, 7, 7, 1, '#');
    g[10][16] = 'B';
    g[10][19] = 'G';
    buttons.push({ id: 'b1', col: 16, row: 10 });
    triggers.push(
      {
        id: 'cm_st',
        once: true,
        condition: { type: 'onButtonPress', buttonId: 'b1' },
        action: { type: 'spawnTiles', tiles: [{ col: 10, row: 13 }, { col: 11, row: 12 }] },
      },
      {
        id: 'cm_ceil',
        once: true,
        condition: { type: 'onJumpCount', count: 3 },
        action: { type: 'spawnSpikes', dir: 'down', tiles: [{ col: 13, row: 8, w: 4, h: 1 }] },
      },
      {
        id: 'cm_flee',
        once: true,
        condition: { type: 'onBothNearGoal', radiusTiles: 2.4 },
        action: { type: 'moveGoal', to: { col: 29, row: 10 } },
      },
      {
        id: 'cm_fake',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 18, row: 8, w: 2, h: 3 }, who: 'any' },
        action: { type: 'fakeFloor', tiles: [{ col: 20, row: 11 }] },
      }
    );
  }

  return {
    id,
    themeId: 'dungeon',
    name: ironicName(id),
    grid: toGridStrings(g),
    spawns: { p1, p2 },
    buttons,
    triggers,
  };
}

function buildFactoryLevel(idxInTheme: number): LevelDefinition {
  const id = 41 + idxInTheme;
  const tier = Math.floor(idxInTheme / 8);
  const arch = idxInTheme % 8;
  const g = makeGrid();
  const movingEntities: MovingEntityDef[] = [];
  const buttons: ButtonDef[] = [];
  const triggers: TriggerRule[] = [];
  const p1 = { col: 2, row: 13 };
  const p2 = { col: 4, row: 13 };
  const period = Math.max(70, 148 - tier * 17);

  if (arch === 0) {
    // Doble cinta sobre vacío real + sierras cruzadas
    fill(g, 0, 14, 7, 4, '#');
    fill(g, 24, 14, 8, 4, '#');
    g[13][28] = 'G';
    movingEntities.push(
      { id: 'f_p1', kind: 'platform', fromCol: 8, fromRow: 14, toCol: 14, toRow: 13, w: 2.6, h: 0.7, periodTicks: period + 36 },
      { id: 'f_p2', kind: 'platform', fromCol: 16, fromRow: 12.5, toCol: 21, toRow: 14, w: 2.6, h: 0.7, periodTicks: period + 36, phaseTicks: Math.round((period + 36) / 2) },
      { id: 'f_s1', kind: 'saw', fromCol: 15, fromRow: 7.5, toCol: 15, toRow: 12.8, w: 1.2, h: 1.2, periodTicks: period },
      { id: 'f_s2', kind: 'saw', fromCol: 21, fromRow: 12.5, toCol: 21, toRow: 8, w: 1.1, h: 1.1, periodTicks: period + 12 }
    );
  } else if (arch === 1) {
    // Corredor de 4 sierras desfasadas
    fill(g, 0, 14, 32, 4, '#');
    fill(g, 25, 11, 6, 3, '#');
    g[10][28] = 'G';
    for (let i = 0; i < 4; i++) {
      const col = 8 + i * 4.2;
      movingEntities.push({
        id: `fs_${i}`,
        kind: 'saw',
        fromCol: col,
        fromRow: 13,
        toCol: col,
        toRow: 8.5,
        w: 1.2,
        h: 1.2,
        periodTicks: period + i * 8,
        phaseTicks: i * 24,
      });
    }
    triggers.push({
      id: 'f_end_sp',
      once: true,
      condition: { type: 'onZoneEnter', rect: { col: 22, row: 10, w: 2, h: 4 }, who: 'any' },
      action: { type: 'spawnSpikes', dir: 'up', tiles: [{ col: 23, row: 13 }] },
    });
  } else if (arch === 2) {
    // Elevadores verticales con techo y sierras horizontales
    fill(g, 0, 14, 7, 4, '#');
    fill(g, 13, 11, 5, 1, '#');
    fill(g, 23, 9, 9, 9, '#');
    g[8][28] = 'G';
    movingEntities.push(
      { id: 'el1', kind: 'platform', fromCol: 8, fromRow: 14, toCol: 8, toRow: 11, w: 2.6, h: 0.7, periodTicks: period + 26 },
      { id: 'el2', kind: 'platform', fromCol: 18.8, fromRow: 13.5, toCol: 18.8, toRow: 9, w: 2.6, h: 0.7, periodTicks: period + 26, phaseTicks: 45 },
      { id: 'el_s', kind: 'saw', fromCol: 12, fromRow: 9.8, toCol: 18, toRow: 9.8, w: 1.1, h: 1.1, periodTicks: period + 10 }
    );
  } else if (arch === 3) {
    // Dominó con retardos escalonados + prensa en el techo
    fill(g, 0, 14, 32, 4, '#');
    fill(g, 6, 8, 20, 2, '#');
    fill(g, 10, 15, 10, 2, '.');
    fill(g, 10, 16, 10, 1, '^');
    fill(g, 25, 12, 6, 2, '#');
    g[11][28] = 'G';
    for (let i = 0; i < 4; i++) {
      triggers.push({
        id: `dom_${i}`,
        once: true,
        delayTicks: Math.max(8, 16 + i * 10 - tier * 2),
        condition: { type: 'onZoneEnter', rect: { col: 7 + i, row: 11, w: 2, h: 3 }, who: 'any' },
        action: { type: 'removeTiles', tiles: [{ col: 10 + i * 2, row: 14, w: 2, h: 1 }] },
      });
    }
    triggers.push({
      id: 'press_c',
      once: true,
      delayTicks: Math.max(10, 26 - tier * 4),
      condition: { type: 'onZoneEnter', rect: { col: 12, row: 10, w: 4, h: 4 }, who: 'any' },
      action: { type: 'spawnSpikes', dir: 'down', tiles: [{ col: 12, row: 10, w: 4, h: 1 }] },
    });
  } else if (arch === 4) {
    // Sierras horizontales a dos alturas
    fill(g, 0, 14, 32, 4, '#');
    g[13][28] = 'G';
    movingEntities.push(
      { id: 'hs1', kind: 'saw', fromCol: 7, fromRow: 13, toCol: 17, toRow: 13, w: 1.2, h: 1.2, periodTicks: period + 18 },
      { id: 'hs2', kind: 'saw', fromCol: 16, fromRow: 10.6, toCol: 25, toRow: 10.6, w: 1.2, h: 1.2, periodTicks: period },
      { id: 'hs3', kind: 'saw', fromCol: 24, fromRow: 13, toCol: 14, toRow: 13, w: 1.1, h: 1.1, periodTicks: period + 26 }
    );
    triggers.push({
      id: 'hs_hop',
      once: true,
      condition: { type: 'onBothNearGoal', radiusTiles: 2.3 },
      action: { type: 'moveGoal', to: { col: 26, row: 13 } },
    });
  } else if (arch === 5) {
    // Grúa activada por botón + trampa retardada bajo el botón
    fill(g, 0, 14, 9, 4, '#');
    fill(g, 22, 14, 10, 4, '#');
    g[13][7] = 'B';
    g[13][28] = 'G';
    buttons.push({ id: 'b1', col: 7, row: 13 });
    triggers.push(
      {
        id: 'crane_on',
        once: true,
        condition: { type: 'onButtonPress', buttonId: 'b1' },
        action: { type: 'spawnTiles', tiles: [{ col: 21, row: 14 }] },
      },
      {
        id: 'crane_troll',
        once: true,
        delayTicks: Math.max(24, 52 - tier * 6),
        condition: { type: 'onButtonPress', buttonId: 'b1' },
        action: { type: 'spawnSpikes', dir: 'up', tiles: [{ col: 6, row: 13 }] },
      }
    );
    movingEntities.push(
      { id: 'cr_p', kind: 'platform', fromCol: 10, fromRow: 14, toCol: 18, toRow: 14, w: 2.6, h: 0.7, periodTicks: period + 14, triggerBit: 0 },
      { id: 'cr_s', kind: 'saw', fromCol: 15, fromRow: 8, toCol: 15, toRow: 13, w: 1.2, h: 1.2, periodTicks: period + 6 }
    );
  } else if (arch === 6) {
    // Plataforma + sierra + botón cooperativo
    fill(g, 0, 14, 32, 4, '#');
    fill(g, 11, 11, 10, 3, '#');
    fill(g, 21, 13, 3, 1, '^');
    fill(g, 24, 11, 7, 3, '#');
    g[10][15] = 'B';
    g[10][28] = 'G';
    buttons.push({ id: 'b1', col: 15, row: 10 });
    triggers.push(
      {
        id: 'f6_st',
        once: true,
        condition: { type: 'onButtonPress', buttonId: 'b1' },
        action: { type: 'spawnTiles', tiles: [{ col: 9, row: 13 }, { col: 10, row: 12 }] },
      },
      {
        id: 'f6_rm',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 19, row: 8, w: 2, h: 3 }, who: 'any' },
        action: { type: 'fakeFloor', tiles: [{ col: 20, row: 11 }] },
      }
    );
    movingEntities.push(
      { id: 'f6_s1', kind: 'saw', fromCol: 12, fromRow: 10, toCol: 19, toRow: 10, w: 1.1, h: 1.1, periodTicks: period + 10 },
      { id: 'f6_s2', kind: 'saw', fromCol: 26, fromRow: 7, toCol: 26, toRow: 10, w: 1.1, h: 1.1, periodTicks: period + 6 }
    );
  } else {
    // Fábrica final de tramo: todo vacío + elevadores + sierras
    fill(g, 0, 14, 7, 4, '#');
    fill(g, 14, 12, 3, 6, '#');
    fill(g, 24, 11, 8, 7, '#');
    g[10][28] = 'G';
    movingEntities.push(
      { id: 'fm_p1', kind: 'platform', fromCol: 8, fromRow: 14, toCol: 11, toRow: 12, w: 2.5, h: 0.7, periodTicks: period + 18 },
      { id: 'fm_p2', kind: 'platform', fromCol: 18, fromRow: 13.5, toCol: 20.5, toRow: 11, w: 2.5, h: 0.7, periodTicks: period + 18 },
      { id: 'fm_s1', kind: 'saw', fromCol: 15.5, fromRow: 7.5, toCol: 15.5, toRow: 11, w: 1.2, h: 1.2, periodTicks: period },
      { id: 'fm_s2', kind: 'saw', fromCol: 25, fromRow: 6, toCol: 25, toRow: 10, w: 1.1, h: 1.1, periodTicks: period + 12 }
    );
    triggers.push({
      id: 'fm_goal',
      once: true,
      condition: { type: 'onBothNearGoal', radiusTiles: 2.1 },
      action: { type: 'moveGoal', to: { col: 29, row: 10 } },
    });
  }

  return {
    id,
    themeId: 'factory',
    name: ironicName(id),
    grid: toGridStrings(g),
    spawns: { p1, p2 },
    buttons,
    movingEntities,
    triggers,
  };
}

function buildIceLevel(idxInTheme: number): LevelDefinition {
  const id = 81 + idxInTheme;
  const tier = Math.floor(idxInTheme / 8);
  const arch = idxInTheme % 8;
  const g = makeGrid();
  const buttons: ButtonDef[] = [];
  const movingEntities: MovingEntityDef[] = [];
  const triggers: TriggerRule[] = [];
  const p1 = { col: 2, row: 14 };
  const p2 = { col: 4, row: 14 };
  const wind = 64 + tier * 6; // máx ~88 px/s

  if (arch === 0) {
    // Islas cortas de hielo sobre vacío
    fill(g, 0, 15, 6, 3, '#');
    fill(g, 8, 15, 3, 1, 'I');
    fill(g, 13, 14, 3, 1, 'I');
    fill(g, 18, 13, 3, 1, 'I');
    fill(g, 24, 13, 8, 5, '#');
    fill(g, 24, 13, 3, 1, 'I');
    g[12][28] = 'G';
    triggers.push(
      {
        id: 'iw_0',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 8, row: 11, w: 3, h: 4 }, who: 'any' },
        action: { type: 'setWind', vx: wind },
      },
      {
        id: 'iw_rev',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 17, row: 9, w: 3, h: 4 }, who: 'any' },
        action: { type: 'setWind', vx: -wind },
      }
    );
  } else if (arch === 1) {
    // Pista larga de hielo con cambio brusco de viento y pinchos
    fill(g, 0, 15, 32, 3, '#');
    fill(g, 5, 15, 22, 1, 'I');
    fill(g, 11, 14, 2, 1, '^');
    fill(g, 17, 14, 2, 1, '^');
    fill(g, 23, 14, 2, 1, '^');
    g[14][28] = 'G';
    triggers.push(
      {
        id: 'iw1',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 6, row: 10, w: 3, h: 5 }, who: 'any' },
        action: { type: 'setWind', vx: -wind },
      },
      {
        id: 'iw2',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 15, row: 10, w: 3, h: 5 }, who: 'any' },
        action: { type: 'setWind', vx: wind },
      },
      {
        id: 'is_end',
        once: true,
        condition: { type: 'onBothNearGoal', radiusTiles: 2.3 },
        action: { type: 'moveGoal', to: { col: 26, row: 14 } },
      }
    );
  } else if (arch === 2) {
    // Lluvia escalonada de estalactitas sobre pista de hielo
    fill(g, 0, 15, 32, 3, '#');
    fill(g, 6, 15, 20, 1, 'I');
    fill(g, 7, 8, 19, 2, '#');
    g[14][28] = 'G';
    for (let i = 0; i < 4; i++) {
      triggers.push({
        id: `ic_${i}`,
        once: true,
        delayTicks: Math.max(8, 22 - tier * 3),
        condition: { type: 'onZoneEnter', rect: { col: 7 + i * 4, row: 10, w: 3, h: 5 }, who: 'any' },
        action: { type: 'spawnSpikes', dir: 'down', tiles: [{ col: 9 + i * 4, row: 10, w: 2, h: 1 }] },
      });
    }
    triggers.push({
      id: 'ic_w',
      once: true,
      condition: { type: 'onZoneEnter', rect: { col: 12, row: 10, w: 2, h: 5 }, who: 'any' },
      action: { type: 'setWind', vx: wind },
    });
  } else if (arch === 3) {
    // Puente de hielo falso sobre pinchos
    fill(g, 0, 15, 8, 3, '#');
    fill(g, 8, 15, 16, 1, 'I');
    fill(g, 8, 17, 16, 1, '^');
    fill(g, 24, 15, 8, 3, '#');
    g[14][28] = 'G';
    triggers.push(
      {
        id: 'fi1',
        once: true,
        delayTicks: Math.max(6, 18 - tier * 3),
        condition: { type: 'onZoneEnter', rect: { col: 9, row: 11, w: 2, h: 4 }, who: 'any' },
        action: { type: 'fakeFloor', tiles: [{ col: 11, row: 15, w: 2, h: 1 }] },
      },
      {
        id: 'fi2',
        once: true,
        delayTicks: Math.max(6, 16 - tier * 2),
        condition: { type: 'onZoneEnter', rect: { col: 14, row: 11, w: 2, h: 4 }, who: 'any' },
        action: { type: 'fakeFloor', tiles: [{ col: 16, row: 15, w: 2, h: 1 }] },
      },
      {
        id: 'fi3',
        once: true,
        delayTicks: Math.max(6, 14 - tier * 2),
        condition: { type: 'onZoneEnter', rect: { col: 19, row: 11, w: 2, h: 4 }, who: 'any' },
        action: { type: 'fakeFloor', tiles: [{ col: 21, row: 15, w: 2, h: 1 }] },
      }
    );
  } else if (arch === 4) {
    // Slalom de hielo con sierras
    fill(g, 0, 15, 9, 3, '#');
    fill(g, 5, 15, 4, 1, 'I');
    fill(g, 12, 15, 8, 3, 'I');
    fill(g, 23, 15, 9, 3, '#');
    fill(g, 23, 15, 4, 1, 'I');
    g[14][28] = 'G';
    const sp = Math.max(72, 125 - tier * 12);
    movingEntities.push(
      { id: 'is1', kind: 'saw', fromCol: 14, fromRow: 10.5, toCol: 14, toRow: 14, w: 1.1, h: 1.1, periodTicks: sp },
      { id: 'is2', kind: 'saw', fromCol: 18, fromRow: 14, toCol: 18, toRow: 10.5, w: 1.1, h: 1.1, periodTicks: sp }
    );
    triggers.push({
      id: 'is_wind',
      once: true,
      condition: { type: 'onZoneEnter', rect: { col: 10, row: 10, w: 3, h: 5 }, who: 'any' },
      action: { type: 'setWind', vx: tier % 2 === 0 ? wind : -wind },
    });
  } else if (arch === 5) {
    // Muro cooperativo resbaladizo contra viento
    fill(g, 0, 15, 32, 3, '#');
    fill(g, 12, 12, 19, 3, '#');
    fill(g, 12, 12, 13, 1, 'I');
    g[11][17] = 'B';
    g[11][28] = 'G';
    buttons.push({ id: 'b1', col: 17, row: 11 });
    triggers.push(
      {
        id: 'ic_wcoop',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 5, row: 10, w: 3, h: 5 }, who: 'any' },
        action: { type: 'setWind', vx: -wind },
      },
      {
        id: 'ic_st',
        once: true,
        condition: { type: 'onButtonPress', buttonId: 'b1' },
        action: { type: 'spawnTiles', tiles: [{ col: 10, row: 14 }, { col: 11, row: 13 }] },
      },
      {
        id: 'ic_sp',
        once: true,
        delayTicks: Math.max(8, 18 - tier * 2),
        condition: { type: 'onButtonPress', buttonId: 'b1' },
        action: { type: 'spawnSpikes', dir: 'up', tiles: [{ col: 21, row: 11 }] },
      }
    );
  } else if (arch === 6) {
    // Plataforma móvil sobre vacío con viento cruzado y sierra
    fill(g, 0, 15, 8, 3, '#');
    fill(g, 23, 13, 9, 5, '#');
    fill(g, 23, 13, 4, 1, 'I');
    g[12][28] = 'G';
    movingEntities.push(
      { id: 'ig_p', kind: 'platform', fromCol: 9, fromRow: 15, toCol: 19, toRow: 13, w: 2.6, h: 0.7, periodTicks: Math.max(80, 140 - tier * 12) },
      { id: 'ig_s', kind: 'saw', fromCol: 14, fromRow: 9, toCol: 14, toRow: 13, w: 1.1, h: 1.1, periodTicks: Math.max(70, 118 - tier * 10) }
    );
    triggers.push({
      id: 'ig_w',
      once: true,
      condition: { type: 'onZoneEnter', rect: { col: 8, row: 9, w: 4, h: 6 }, who: 'any' },
      action: { type: 'setWind', vx: wind * (tier % 2 === 0 ? 1 : -1) },
    });
  } else {
    // Ventisca: hielo + doble cambio de viento + puerta huidiza
    fill(g, 0, 15, 32, 3, '#');
    fill(g, 6, 15, 22, 1, 'I');
    fill(g, 11, 14, 2, 1, '^');
    fill(g, 19, 14, 2, 1, '^');
    g[14][28] = 'G';
    triggers.push(
      {
        id: 'bl_w1',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 6, row: 11, w: 2, h: 4 }, who: 'any' },
        action: { type: 'setWind', vx: wind },
      },
      {
        id: 'bl_w2',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 15, row: 11, w: 2, h: 4 }, who: 'any' },
        action: { type: 'setWind', vx: -wind },
      },
      {
        id: 'bl_g',
        once: true,
        condition: { type: 'onBothNearGoal', radiusTiles: 2.2 },
        action: { type: 'moveGoal', to: { col: 25, row: 14 } },
      }
    );
  }

  return {
    id,
    themeId: 'ice',
    name: ironicName(id),
    grid: toGridStrings(g),
    spawns: { p1, p2 },
    buttons,
    movingEntities,
    triggers,
  };
}

function buildGravityLevel(idxInTheme: number): LevelDefinition {
  const id = 121 + idxInTheme;
  const tier = Math.floor(idxInTheme / 8);
  const arch = idxInTheme % 8;
  const g = makeGrid();
  const buttons: ButtonDef[] = [];
  const lasers: LaserDef[] = [];
  const triggers: TriggerRule[] = [];
  const p1 = { col: 2, row: 14 };
  const p2 = { col: 4, row: 14 };
  const laserOff = Math.max(42, 72 - tier * 7);

  if (arch === 0) {
    // Cadena de trampolines sobre vacío + láseres sincronizados
    fill(g, 0, 15, 7, 3, '#');
    g[15][6] = 'J';
    fill(g, 11, 13, 3, 1, '#');
    g[13][13] = 'J';
    fill(g, 18, 12, 3, 1, '#');
    g[12][20] = 'J';
    fill(g, 24, 11, 8, 7, '#');
    g[10][28] = 'G';
    lasers.push(
      { id: 'gl1', orientation: 'v', col: 16, row: 1, length: 14, onTicks: 38, offTicks: laserOff },
      { id: 'gl2', orientation: 'v', col: 22, row: 1, length: 14, onTicks: 38, offTicks: laserOff, offsetTicks: 24 }
    );
  } else if (arch === 1) {
    // Gravedad alterna techo/suelo con pinchos opuestos
    fill(g, 0, 15, 32, 3, '#');
    fill(g, 11, 1, 11, 1, '#');
    fill(g, 12, 14, 9, 1, '^');
    g[14][8] = 'B';
    g[14][28] = 'G';
    buttons.push({ id: 'b1', col: 8, row: 14 });
    triggers.push(
      {
        id: 'gv_up',
        once: true,
        condition: { type: 'onButtonPress', buttonId: 'b1' },
        action: { type: 'gravityFlip', inverted: true },
      },
      {
        id: 'gv_dn',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 20, row: 1, w: 3, h: 6 }, who: 'any' },
        action: { type: 'gravityFlip', inverted: false },
      },
      {
        id: 'gv_sp',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 15, row: 1, w: 2, h: 5 }, who: 'any' },
        action: { type: 'spawnSpikes', dir: 'down', tiles: [{ col: 17, row: 2 }] },
      }
    );
  } else if (arch === 2) {
    // Swap en zonas estrechas con pinchos
    fill(g, 0, 15, 32, 3, '#');
    fill(g, 10, 13, 2, 2, '#');
    fill(g, 16, 14, 2, 1, '^');
    fill(g, 22, 14, 2, 1, '^');
    g[14][28] = 'G';
    triggers.push(
      {
        id: 'sw1',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 14, row: 10, w: 2, h: 5 }, who: 'any' },
        action: { type: 'swapPlayers' },
      },
      {
        id: 'sw2',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 20, row: 10, w: 2, h: 5 }, who: 'any' },
        action: { type: 'swapPlayers' },
      },
      {
        id: 'sw_g',
        once: true,
        condition: { type: 'onBothNearGoal', radiusTiles: 2.3 },
        action: { type: 'moveGoal', to: { col: 25, row: 14 } },
      }
    );
  } else if (arch === 3) {
    // Láseres cruzados horizontales y verticales
    fill(g, 0, 15, 32, 3, '#');
    g[14][28] = 'G';
    for (let i = 0; i < 4; i++) {
      lasers.push({
        id: `lv_${i}`,
        orientation: 'v',
        col: 8 + i * 4.5,
        row: 1,
        length: 14,
        onTicks: 38,
        offTicks: laserOff,
        offsetTicks: i * 20,
      });
    }
    lasers.push({
      id: 'lh_cross',
      orientation: 'h',
      col: 1,
      row: 12,
      length: 26,
      onTicks: 34,
      offTicks: laserOff + 14,
    });
  } else if (arch === 4) {
    // Rebote bajo láser horizontal
    fill(g, 0, 15, 32, 3, '#');
    g[15][7] = 'J';
    g[15][16] = 'J';
    fill(g, 11, 12, 3, 3, '#');
    fill(g, 20, 11, 11, 4, '#');
    g[10][28] = 'G';
    lasers.push(
      { id: 'lb1', orientation: 'h', col: 1, row: 7, length: 24, onTicks: 36, offTicks: laserOff },
      { id: 'lb2', orientation: 'v', col: 24, row: 1, length: 10, onTicks: 36, offTicks: laserOff, offsetTicks: 26 }
    );
  } else if (arch === 5) {
    // Trampolín trampa: al rebotar salen pinchos arriba
    fill(g, 0, 15, 32, 3, '#');
    g[15][9] = 'J';
    fill(g, 7, 5, 6, 1, '#');
    g[15][18] = 'J';
    fill(g, 16, 5, 6, 1, '#');
    fill(g, 24, 12, 7, 3, '#');
    g[11][28] = 'G';
    triggers.push(
      {
        id: 'bt1',
        once: true,
        delayTicks: Math.max(4, 10 - tier),
        condition: { type: 'onZoneEnter', rect: { col: 8, row: 8, w: 3, h: 4 }, who: 'any' },
        action: { type: 'spawnSpikes', dir: 'down', tiles: [{ col: 9, row: 6, w: 2, h: 1 }] },
      },
      {
        id: 'bt2',
        once: true,
        delayTicks: Math.max(4, 10 - tier),
        condition: { type: 'onZoneEnter', rect: { col: 17, row: 8, w: 3, h: 4 }, who: 'any' },
        action: { type: 'spawnSpikes', dir: 'down', tiles: [{ col: 18, row: 6, w: 2, h: 1 }] },
      }
    );
  } else if (arch === 6) {
    // Apilarse dispara swap + láser protector
    fill(g, 0, 15, 32, 3, '#');
    fill(g, 12, 12, 8, 3, '#');
    g[11][15] = 'B';
    g[14][28] = 'G';
    buttons.push({ id: 'b1', col: 15, row: 11 });
    lasers.push({ id: 'ls_g', orientation: 'v', col: 23, row: 1, length: 14, onTicks: 38, offTicks: laserOff });
    triggers.push(
      {
        id: 'st_sw',
        once: true,
        delayTicks: Math.max(8, 16 - tier * 2),
        condition: { type: 'onPlayersStacked' },
        action: { type: 'swapPlayers' },
      },
      {
        id: 'st_ok',
        once: true,
        condition: { type: 'onButtonPress', buttonId: 'b1' },
        action: { type: 'spawnTiles', tiles: [{ col: 10, row: 14 }, { col: 11, row: 13 }] },
      }
    );
  } else {
    // Paradoja: trampolín + gravedad + swap + láser
    fill(g, 0, 15, 32, 3, '#');
    g[15][7] = 'J';
    fill(g, 12, 10, 8, 1, '#');
    g[14][28] = 'G';
    lasers.push(
      { id: 'px1', orientation: 'v', col: 22, row: 1, length: 14, onTicks: 40, offTicks: laserOff },
      { id: 'px2', orientation: 'h', col: 10, row: 5, length: 12, onTicks: 32, offTicks: laserOff + 12 }
    );
    triggers.push(
      {
        id: 'px_g',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 13, row: 7, w: 2, h: 3 }, who: 'any' },
        action: { type: 'gravityFlip', inverted: true },
      },
      {
        id: 'px_ug',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 18, row: 1, w: 3, h: 5 }, who: 'any' },
        action: { type: 'gravityFlip', inverted: false },
      },
      {
        id: 'px_sw',
        once: true,
        condition: { type: 'onBothNearGoal', radiusTiles: 2.5 },
        action: { type: 'swapPlayers' },
      }
    );
  }

  return {
    id,
    themeId: 'gravity',
    name: ironicName(id),
    grid: toGridStrings(g),
    spawns: { p1, p2 },
    buttons,
    lasers,
    triggers,
  };
}

function buildInfernoLevel(idxInTheme: number): LevelDefinition {
  const id = 161 + idxInTheme;
  const tier = Math.floor(idxInTheme / 8);
  const arch = idxInTheme % 8;
  const g = makeGrid();
  const buttons: ButtonDef[] = [];
  const movingEntities: MovingEntityDef[] = [];
  const lasers: LaserDef[] = [];
  const triggers: TriggerRule[] = [];
  const p1 = { col: 2, row: 14 };
  const p2 = { col: 4, row: 14 };
  const sawPeriod = Math.max(66, 118 - tier * 11);
  const laserOff = Math.max(40, 68 - tier * 6);

  if (arch === 0) {
    // Inversión repentina en pleno salto + doble botón
    fill(g, 0, 15, 32, 3, '#');
    fill(g, 13, 12, 7, 3, '#');
    g[11][15] = 'B';
    g[11][18] = 'B';
    fill(g, 9, 14, 2, 1, '^');
    fill(g, 24, 12, 7, 3, '#');
    g[11][28] = 'G';
    buttons.push({ id: 'b1', col: 15, row: 11 }, { id: 'b2', col: 18, row: 11 });
    triggers.push(
      {
        id: 'ii1',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 6, row: 10, w: 2, h: 5 }, who: 'any' },
        action: { type: 'invertControls', active: true },
      },
      {
        id: 'ii_st',
        once: true,
        condition: { type: 'onButtonPress', buttonId: 'b1' },
        action: { type: 'spawnTiles', tiles: [{ col: 11, row: 14 }, { col: 12, row: 13 }] },
      },
      {
        id: 'ii_off',
        once: true,
        condition: { type: 'onButtonPress', buttonId: 'b2' },
        action: { type: 'invertControls', active: false },
      },
      {
        id: 'ii_end',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 25, row: 9, w: 2, h: 3 }, who: 'any' },
        action: { type: 'invertControls', active: true },
      }
    );
  } else if (arch === 1) {
    // Cuerda estricta onPlayerSeparated + sierras + pinchos
    fill(g, 0, 15, 32, 3, '#');
    fill(g, 9, 14, 2, 1, '^');
    fill(g, 17, 14, 2, 1, '^');
    fill(g, 23, 14, 2, 1, '^');
    g[14][28] = 'G';
    movingEntities.push(
      { id: 'is_a', kind: 'saw', fromCol: 13, fromRow: 10, toCol: 13, toRow: 14, w: 1.2, h: 1.2, periodTicks: sawPeriod },
      { id: 'is_b', kind: 'saw', fromCol: 20, fromRow: 14, toCol: 20, toRow: 10, w: 1.2, h: 1.2, periodTicks: sawPeriod }
    );
    triggers.push({
      id: 'tight_rope',
      once: false,
      condition: { type: 'onPlayerSeparated', maxDistTiles: Math.max(4.5, 6.4 - tier * 0.4) },
      action: { type: 'invertControls', active: true },
    });
  } else if (arch === 2) {
    // Hielo + viento + inversión + láser
    fill(g, 0, 15, 32, 3, '#');
    fill(g, 6, 15, 20, 1, 'I');
    g[14][28] = 'G';
    lasers.push({ id: 'ih_l', orientation: 'v', col: 18, row: 1, length: 14, onTicks: 36, offTicks: laserOff });
    triggers.push(
      {
        id: 'ih_i',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 7, row: 11, w: 3, h: 4 }, who: 'any' },
        action: { type: 'invertControls', active: true },
      },
      {
        id: 'ih_w',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 12, row: 11, w: 3, h: 4 }, who: 'any' },
        action: { type: 'setWind', vx: 60 + tier * 6 },
      },
      {
        id: 'ih_r',
        once: true,
        condition: { type: 'onBothNearGoal', radiusTiles: 2.3 },
        action: { type: 'moveGoal', to: { col: 25, row: 14 } },
      }
    );
  } else if (arch === 3) {
    // Triple sierra + gravedad + controles espejo
    fill(g, 0, 15, 32, 3, '#');
    g[14][28] = 'G';
    movingEntities.push(
      { id: 'ms1', kind: 'saw', fromCol: 8, fromRow: 14, toCol: 13, toRow: 14, w: 1.2, h: 1.2, periodTicks: sawPeriod },
      { id: 'ms2', kind: 'saw', fromCol: 15, fromRow: 10.5, toCol: 20, toRow: 10.5, w: 1.2, h: 1.2, periodTicks: sawPeriod },
      { id: 'ms3', kind: 'saw', fromCol: 18, fromRow: 14, toCol: 24, toRow: 14, w: 1.2, h: 1.2, periodTicks: sawPeriod }
    );
    triggers.push(
      {
        id: 'ms_inv',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 12, row: 10, w: 2, h: 5 }, who: 'any' },
        action: { type: 'invertControls', active: true },
      },
      {
        id: 'ms_un',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 24, row: 10, w: 2, h: 5 }, who: 'any' },
        action: { type: 'invertControls', active: false },
      }
    );
  } else if (arch === 4) {
    // Triple troleo de puerta + suelo falso + swap
    fill(g, 0, 15, 32, 3, '#');
    g[14][12] = 'G';
    fill(g, 18, 13, 13, 2, '#');
    fill(g, 21, 14, 2, 1, '^');
    triggers.push(
      {
        id: 'tr_g1',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 10, row: 11, w: 3, h: 4 }, who: 'any' },
        action: { type: 'moveGoal', to: { col: 20, row: 12 } },
      },
      {
        id: 'tr_ff',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 18, row: 10, w: 2, h: 3 }, who: 'any' },
        action: { type: 'fakeFloor', tiles: [{ col: 21, row: 13 }] },
      },
      {
        id: 'tr_g2',
        once: true,
        condition: { type: 'onBothNearGoal', radiusTiles: 2.3 },
        action: { type: 'moveGoal', to: { col: 28, row: 12 } },
      },
      {
        id: 'tr_sw',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 25, row: 9, w: 2, h: 3 }, who: 'any' },
        action: { type: 'swapPlayers' },
      }
    );
  } else if (arch === 5) {
    // Trampolín + láser + espejo + gravedad
    fill(g, 0, 15, 32, 3, '#');
    g[15][8] = 'J';
    fill(g, 12, 11, 8, 1, '#');
    g[14][28] = 'G';
    lasers.push(
      { id: 'il_1', orientation: 'v', col: 21, row: 1, length: 14, onTicks: 38, offTicks: laserOff },
      { id: 'il_2', orientation: 'h', col: 10, row: 7, length: 14, onTicks: 34, offTicks: laserOff + 10 }
    );
    triggers.push(
      {
        id: 'il_inv',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 12, row: 8, w: 3, h: 3 }, who: 'any' },
        action: { type: 'invertControls', active: true },
      },
      {
        id: 'il_grav',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 17, row: 8, w: 2, h: 3 }, who: 'any' },
        action: { type: 'gravityFlip', inverted: true },
      },
      {
        id: 'il_ug',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 22, row: 1, w: 4, h: 6 }, who: 'any' },
        action: { type: 'gravityFlip', inverted: false },
      }
    );
  } else if (arch === 6) {
    // Puente botón + sierra + swap + espejo
    fill(g, 0, 15, 9, 3, '#');
    fill(g, 9, 15, 12, 3, '.');
    fill(g, 21, 15, 11, 3, '#');
    g[14][7] = 'B';
    g[14][25] = 'B';
    g[14][28] = 'G';
    buttons.push({ id: 'b1', col: 7, row: 14 }, { id: 'b2', col: 25, row: 14 });
    movingEntities.push({ id: 'ib_s', kind: 'saw', fromCol: 14, fromRow: 9, toCol: 14, toRow: 13.5, w: 1.1, h: 1.1, periodTicks: sawPeriod });
    triggers.push(
      {
        id: 'ib_on',
        once: false,
        condition: { type: 'onButtonPress', buttonId: 'b1' },
        action: { type: 'spawnTiles', tiles: [{ col: 9, row: 15, w: 12, h: 1 }] },
      },
      {
        id: 'ib_off',
        once: false,
        condition: { type: 'onButtonRelease', buttonId: 'b1' },
        action: { type: 'spawnSpikes', dir: 'up', tiles: [{ col: 9, row: 15, w: 12, h: 1 }] },
      },
      {
        id: 'ib_res',
        once: true,
        condition: { type: 'onButtonPress', buttonId: 'b2' },
        action: { type: 'spawnTiles', tiles: [{ col: 11, row: 13, w: 8, h: 1 }] },
      },
      {
        id: 'ib_sw',
        once: true,
        condition: { type: 'onBothNearGoal', radiusTiles: 2.3 },
        action: { type: 'swapPlayers' },
      }
    );
  } else {
    // Finale / Nivel 200: Corona del Diablo (todas las mecánicas)
    fill(g, 0, 15, 32, 3, '#');
    fill(g, 6, 15, 6, 1, 'I');
    g[15][12] = 'J';
    fill(g, 16, 11, 7, 1, '#');
    g[14][28] = 'G';
    lasers.push(
      { id: 'cl1', orientation: 'v', col: 24, row: 1, length: 14, onTicks: 38, offTicks: laserOff },
      { id: 'cl2', orientation: 'h', col: 14, row: 6, length: 12, onTicks: 32, offTicks: laserOff + 10 }
    );
    movingEntities.push({
      id: 'cs1',
      kind: 'saw',
      fromCol: 17,
      fromRow: 8,
      toCol: 22,
      toRow: 8,
      w: 1.1,
      h: 1.1,
      periodTicks: sawPeriod,
    });
    triggers.push(
      {
        id: 'c_w',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 6, row: 11, w: 2, h: 4 }, who: 'any' },
        action: { type: 'setWind', vx: 58 },
      },
      {
        id: 'c_inv',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 16, row: 8, w: 2, h: 3 }, who: 'any' },
        action: { type: 'invertControls', active: true },
      },
      {
        id: 'c_sw',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 20, row: 8, w: 2, h: 3 }, who: 'any' },
        action: { type: 'swapPlayers' },
      },
      {
        id: 'c_uninv',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 25, row: 11, w: 2, h: 4 }, who: 'any' },
        action: { type: 'invertControls', active: false },
      },
      {
        id: 'c_goal',
        once: true,
        condition: { type: 'onBothNearGoal', radiusTiles: 2.0 },
        action: { type: 'moveGoal', to: { col: 29, row: 14 } },
      }
    );
  }

  return {
    id,
    themeId: 'inferno',
    name: id === 200 ? '200. Corona del Diablo' : ironicName(id),
    grid: toGridStrings(g),
    spawns: { p1, p2 },
    buttons,
    movingEntities,
    lasers,
    triggers,
  };
}

const outDir = resolve(process.cwd(), 'src/levels');
mkdirSync(outDir, { recursive: true });

const theme1: LevelDefinition[] = [...buildTutorialLevels()];
for (let i = 3; i < 40; i++) {
  theme1.push(buildDungeonLevel(i));
}
const theme2: LevelDefinition[] = Array.from({ length: 40 }, (_, i) => buildFactoryLevel(i));
const theme3: LevelDefinition[] = Array.from({ length: 40 }, (_, i) => buildIceLevel(i));
const theme4: LevelDefinition[] = Array.from({ length: 40 }, (_, i) => buildGravityLevel(i));
const theme5: LevelDefinition[] = Array.from({ length: 40 }, (_, i) => buildInfernoLevel(i));

const bundles: Array<{ file: string; themeId: ThemeId; levels: LevelDefinition[] }> = [
  { file: 'theme1_dungeon.json', themeId: 'dungeon', levels: theme1 },
  { file: 'theme2_factory.json', themeId: 'factory', levels: theme2 },
  { file: 'theme3_ice.json', themeId: 'ice', levels: theme3 },
  { file: 'theme4_gravity.json', themeId: 'gravity', levels: theme4 },
  { file: 'theme5_inferno.json', themeId: 'inferno', levels: theme5 },
];

let total = 0;
for (const bundle of bundles) {
  for (const lvl of bundle.levels) {
    const errs = validateLevelDefinition(lvl);
    if (errs.length > 0) {
      throw new Error(`Validación fallida en ${bundle.file}:\n${errs.join('\n')}`);
    }
    if (lvl.id >= 4 && lvl.subtitle !== undefined) {
      throw new Error(`Nivel ${lvl.id} NO debe tener subtitle (solo tutorial 1–3).`);
    }
  }
  writeFileSync(resolve(outDir, bundle.file), JSON.stringify(bundle.levels, null, 2) + '\n', 'utf-8');
  console.log(`✓ ${bundle.file}: ${bundle.levels.length} niveles válidos`);
  total += bundle.levels.length;
}
console.log(`\nTotal generado: ${total} niveles (solo 1–3 tutorial, 4–200 sin spoilers).`);
