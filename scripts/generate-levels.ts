import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

function buildDungeonLevel(idxInTheme: number): LevelDefinition {
  const id = idxInTheme + 1;
  const tier = Math.floor(idxInTheme / 8); // 0..4
  const arch = idxInTheme % 8;
  const names = [
    'Impulso Amigo',
    'Suelo Traidor',
    'Puerta Huidiza',
    'Botón de Confianza',
    'Techo de Sustos',
    'Agujero Sorpresa',
    'Escalera Fantasma',
    'Trampa Doble',
  ];
  const g = makeGrid();
  fill(g, 0, 15, GRID_COLS, 3, '#');

  const buttons: ButtonDef[] = [];
  const triggers: TriggerRule[] = [];
  const p1 = { col: 2, row: 14 };
  const p2 = { col: 4, row: 14 };

  if (arch === 0) {
    // Muro cooperativo de 3 bloques + botón escalera + fakeFloor antes de meta
    const wallX = clamp(10 + (tier % 3), 9, 13);
    const pitX = clamp(21 + (tier % 2), 20, 23);
    const pitW = 2 + Math.min(2, Math.floor(tier / 2));
    fill(g, wallX, 12, 32 - wallX - 1, 3, '#');
    fill(g, wallX + 1, 13, pitX - wallX - 2, 2, '.');
    fill(g, pitX, 12, pitW, 3, '.');
    fill(g, pitX, 14, pitW, 1, '^');
    g[11][wallX + 3] = 'B';
    g[11][28] = 'G';
    buttons.push({ id: 'b1', col: wallX + 3, row: 11 });
    triggers.push({
      id: 'coop_stairs',
      once: true,
      condition: { type: 'onButtonPress', buttonId: 'b1' },
      action: {
        type: 'spawnTiles',
        tiles: [
          { col: wallX - 2, row: 14 },
          { col: wallX - 1, row: 13 },
        ],
      },
    });
    triggers.push({
      id: 'fake_edge',
      once: true,
      condition: { type: 'onZoneEnter', rect: { col: pitX - 2, row: 9, w: 2, h: 3 }, who: 'any' },
      action: { type: 'fakeFloor', tiles: [{ col: pitX - 1, row: 12 }] },
    });
  } else if (arch === 1) {
    // Serie de suelos falsos sobre pinchos
    const startPit = 9;
    const count = 2 + Math.min(2, Math.floor(tier / 2));
    for (let i = 0; i < count; i++) {
      const px = startPit + i * 6;
      fill(g, px, 15, 2, 1, '^');
      fill(g, px, 15, 2, 0, '.');
      fill(g, px, 12, 2, 1, '#');
      triggers.push({
        id: `fake_${i}`,
        once: true,
        delayTicks: Math.max(0, 12 - tier * 2),
        condition: { type: 'onZoneEnter', rect: { col: px - 2, row: 11, w: 2, h: 4 }, who: 'any' },
        action: { type: 'fakeFloor', tiles: [{ col: px, row: 12, w: 2, h: 1 }] },
      });
    }
    fill(g, 26, 13, 5, 2, '#');
    g[12][28] = 'G';
  } else if (arch === 2) {
    // Puerta huidiza hacia balcón cooperativo y segundo escape
    const balX = clamp(16 + (tier % 3), 15, 19);
    g[14][11] = 'G';
    fill(g, balX, 12, 31 - balX, 3, '#');
    fill(g, balX + 1, 13, 3, 2, '.');
    g[11][balX + 2] = 'B';
    buttons.push({ id: 'b1', col: balX + 2, row: 11 });
    triggers.push({
      id: 'flee_1',
      once: true,
      condition: { type: 'onZoneEnter', rect: { col: 9, row: 12, w: 3, h: 3 }, who: 'any' },
      action: { type: 'moveGoal', to: { col: balX + 5, row: 11 } },
    });
    triggers.push({
      id: 'stairs_b1',
      once: true,
      condition: { type: 'onButtonPress', buttonId: 'b1' },
      action: {
        type: 'spawnTiles',
        tiles: [
          { col: balX - 2, row: 14 },
          { col: balX - 1, row: 13 },
        ],
      },
    });
    triggers.push({
      id: 'flee_2',
      once: true,
      condition: { type: 'onBothNearGoal', radiusTiles: 2.3 },
      action: { type: 'moveGoal', to: { col: 28, row: 11 } },
    });
  } else if (arch === 3) {
    // Botón puente que se convierte en pinchos al soltarlo + puente superior de rescate
    fill(g, 0, 13, 10, 5, '#');
    fill(g, 10, 13, 9, 5, '.');
    fill(g, 19, 13, 13, 5, '#');
    p1.row = 12;
    p2.row = 12;
    g[12][8] = 'B';
    g[12][25] = 'B';
    g[12][29] = 'G';
    buttons.push({ id: 'b1', col: 8, row: 12 }, { id: 'b2', col: 25, row: 12 });
    triggers.push({
      id: 'bridge_hold',
      once: false,
      condition: { type: 'onButtonPress', buttonId: 'b1' },
      action: { type: 'spawnTiles', tiles: [{ col: 10, row: 13, w: 9, h: 1 }] },
    });
    triggers.push({
      id: 'bridge_spikes',
      once: false,
      condition: { type: 'onButtonRelease', buttonId: 'b1' },
      action: { type: 'spawnSpikes', dir: 'up', tiles: [{ col: 10, row: 13, w: 9, h: 1 }] },
    });
    if (tier >= 1) {
      fill(g, 22, 14, 1, 2, '.');
      g[15][22] = '^';
      triggers.push({
        id: 'trap_gap',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 20, row: 10, w: 2, h: 3 }, who: 'any' },
        action: { type: 'removeTiles', tiles: [{ col: 22, row: 13 }] },
      });
    }
    triggers.push({
      id: 'rescue_bridge',
      once: true,
      condition: { type: 'onButtonPress', buttonId: 'b2' },
      action: { type: 'spawnTiles', tiles: [{ col: 11, row: 11, w: 7, h: 1 }] },
    });
  } else if (arch === 4) {
    // Techo sorpresa con onJumpCount normal y simultáneo
    fill(g, 5, 9, 17, 2, '#');
    fill(g, 10, 14, 2, 1, '^');
    fill(g, 16, 14, 2, 1, '^');
    fill(g, 23, 12, 8, 3, '#');
    g[11][28] = 'G';
    triggers.push({
      id: 'ceil_jump',
      once: true,
      condition: { type: 'onJumpCount', count: Math.max(2, 3 - Math.floor(tier / 2)) },
      action: { type: 'spawnSpikes', dir: 'down', tiles: [{ col: 7, row: 11, w: 3, h: 1 }] },
    });
    triggers.push({
      id: 'ceil_sync',
      once: true,
      condition: { type: 'onJumpCount', count: 2, simultaneousWindowTicks: 20 },
      action: { type: 'spawnSpikes', dir: 'down', tiles: [{ col: 13, row: 11, w: 4, h: 1 }] },
    });
  } else if (arch === 5) {
    // Huecos que desaparecen al caminar + escalón cooperativo
    const gx = 10 + (tier % 2);
    fill(g, gx, 15, 2, 3, '.');
    fill(g, gx, 15, 2, 1, '#');
    fill(g, 17, 15, 2, 3, '.');
    fill(g, 17, 15, 2, 1, '#');
    fill(g, 24, 13, 7, 2, '#');
    g[12][28] = 'G';
    triggers.push({
      id: 'rm_1',
      once: true,
      condition: { type: 'onZoneEnter', rect: { col: gx - 2, row: 12, w: 2, h: 3 }, who: 'any' },
      action: { type: 'removeTiles', tiles: [{ col: gx, row: 15, w: 2, h: 1 }] },
    });
    triggers.push({
      id: 'rm_2',
      once: true,
      delayTicks: Math.max(0, 14 - tier * 3),
      condition: { type: 'onZoneEnter', rect: { col: 15, row: 12, w: 2, h: 3 }, who: 'any' },
      action: { type: 'removeTiles', tiles: [{ col: 17, row: 15, w: 2, h: 1 }] },
    });
  } else if (arch === 6) {
    // Dos plataformas y escalera fantasma activada por botón
    fill(g, 11, 12, 5, 3, '#');
    fill(g, 21, 11, 10, 4, '#');
    g[11][13] = 'B';
    g[10][28] = 'G';
    fill(g, 16, 14, 5, 1, '^');
    buttons.push({ id: 'b1', col: 13, row: 11 });
    triggers.push({
      id: 'bridge_top',
      once: true,
      condition: { type: 'onButtonPress', buttonId: 'b1' },
      action: {
        type: 'spawnTiles',
        tiles: [
          { col: 17, row: 11, w: 3, h: 1 },
          { col: 9, row: 14 },
          { col: 10, row: 13 },
        ],
      },
    });
    triggers.push({
      id: 'spike_surprise',
      once: true,
      condition: { type: 'onZoneEnter', rect: { col: 22, row: 8, w: 2, h: 3 }, who: 'any' },
      action: { type: 'spawnSpikes', dir: 'up', tiles: [{ col: 25, row: 10 }] },
    });
  } else {
    // Trampa doble: pared + botón + puerta tímida + techo
    fill(g, 12, 12, 10, 3, '#');
    fill(g, 22, 14, 3, 1, '^');
    fill(g, 25, 12, 6, 3, '#');
    fill(g, 13, 8, 6, 1, '#');
    g[11][16] = 'B';
    g[11][20] = 'G';
    buttons.push({ id: 'b1', col: 16, row: 11 });
    triggers.push({
      id: 'stairs_d',
      once: true,
      condition: { type: 'onButtonPress', buttonId: 'b1' },
      action: {
        type: 'spawnTiles',
        tiles: [
          { col: 10, row: 14 },
          { col: 11, row: 13 },
        ],
      },
    });
    triggers.push({
      id: 'ceil_d',
      once: true,
      condition: { type: 'onPlayersStacked' },
      action: { type: 'spawnSpikes', dir: 'down', tiles: [{ col: 14, row: 9, w: 3, h: 1 }] },
    });
    triggers.push({
      id: 'flee_d',
      once: true,
      condition: { type: 'onBothNearGoal', radiusTiles: 2.2 },
      action: { type: 'moveGoal', to: { col: 28, row: 11 } },
    });
  }

  return {
    id,
    themeId: 'dungeon',
    name: `${id}. ${names[arch]}${tier > 0 ? ` ${'I'.repeat(tier + 1)}` : ''}`,
    subtitle: 'Mazmorra Engañosa · Desconfía de cada bloque',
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
  const names = [
    'Cinta Engañosa',
    'Sierra Patrulla',
    'Elevador Gemelo',
    'Prensa Retardada',
    'Reloj de Sierras',
    'Puente Grúa',
    'Túnel Industrial',
    'Fábrica Loca',
  ];
  const g = makeGrid();
  const movingEntities: MovingEntityDef[] = [];
  const buttons: ButtonDef[] = [];
  const triggers: TriggerRule[] = [];
  const p1 = { col: 2, row: 13 };
  const p2 = { col: 4, row: 13 };
  const speedScale = Math.max(85, 190 - tier * 20);

  if (arch === 0) {
    fill(g, 0, 14, 8, 4, '#');
    fill(g, 23, 14, 9, 4, '#');
    g[13][28] = 'G';
    movingEntities.push({
      id: 'p_main',
      kind: 'platform',
      fromCol: 9,
      fromRow: 14,
      toCol: 19,
      toRow: 14,
      w: 3,
      h: 0.7,
      periodTicks: speedScale + 30,
    });
    if (tier >= 1) {
      movingEntities.push({
        id: 's_mid',
        kind: 'saw',
        fromCol: 15,
        fromRow: 8,
        toCol: 15,
        toRow: 12.5,
        w: 1.2,
        h: 1.2,
        periodTicks: speedScale,
      });
    }
  } else if (arch === 1) {
    fill(g, 0, 14, 32, 4, '#');
    fill(g, 24, 12, 7, 2, '#');
    g[11][28] = 'G';
    const sawCount = 2 + Math.min(2, Math.floor(tier / 2));
    for (let i = 0; i < sawCount; i++) {
      const col = 9 + i * 5;
      movingEntities.push({
        id: `saw_${i}`,
        kind: 'saw',
        fromCol: col,
        fromRow: 13,
        toCol: col,
        toRow: 9.5,
        w: 1.2,
        h: 1.2,
        periodTicks: speedScale + i * 16,
        phaseTicks: i * 30,
      });
    }
  } else if (arch === 2) {
    fill(g, 0, 14, 8, 4, '#');
    fill(g, 13, 11, 5, 1, '#');
    fill(g, 23, 10, 9, 8, '#');
    g[9][28] = 'G';
    movingEntities.push(
      {
        id: 'elev_1',
        kind: 'platform',
        fromCol: 8.5,
        fromRow: 14,
        toCol: 8.5,
        toRow: 11,
        w: 3,
        h: 0.7,
        periodTicks: speedScale + 20,
      },
      {
        id: 'elev_2',
        kind: 'platform',
        fromCol: 18.8,
        fromRow: 13.5,
        toCol: 18.8,
        toRow: 10,
        w: 3,
        h: 0.7,
        periodTicks: speedScale + 20,
        phaseTicks: Math.round((speedScale + 20) / 2),
      }
    );
  } else if (arch === 3) {
    fill(g, 0, 14, 32, 4, '#');
    fill(g, 8, 8, 16, 2, '#');
    fill(g, 24, 12, 7, 2, '#');
    g[11][28] = 'G';
    triggers.push({
      id: 'delay_spikes_1',
      once: true,
      delayTicks: Math.max(20, 48 - tier * 6),
      condition: { type: 'onZoneEnter', rect: { col: 7, row: 11, w: 3, h: 3 }, who: 'any' },
      action: { type: 'spawnSpikes', dir: 'down', tiles: [{ col: 10, row: 10, w: 3, h: 1 }] },
    });
    triggers.push({
      id: 'delay_fake_floor',
      once: true,
      delayTicks: Math.max(18, 42 - tier * 5),
      condition: { type: 'onZoneEnter', rect: { col: 15, row: 11, w: 3, h: 3 }, who: 'any' },
      action: { type: 'removeTiles', tiles: [{ col: 17, row: 14, w: 2, h: 1 }] },
    });
    fill(g, 17, 15, 2, 1, '^');
  } else if (arch === 4) {
    fill(g, 0, 14, 32, 4, '#');
    g[13][28] = 'G';
    movingEntities.push(
      {
        id: 'hsaw_1',
        kind: 'saw',
        fromCol: 8,
        fromRow: 13,
        toCol: 17,
        toRow: 13,
        w: 1.2,
        h: 1.2,
        periodTicks: speedScale + 30,
      },
      {
        id: 'hsaw_2',
        kind: 'saw',
        fromCol: 18,
        fromRow: 10.5,
        toCol: 25,
        toRow: 10.5,
        w: 1.2,
        h: 1.2,
        periodTicks: speedScale + 10,
      }
    );
  } else if (arch === 5) {
    fill(g, 0, 14, 9, 4, '#');
    fill(g, 22, 14, 10, 4, '#');
    g[13][7] = 'B';
    g[13][28] = 'G';
    buttons.push({ id: 'b1', col: 7, row: 13 });
    triggers.push({
      id: 'crane_enable',
      once: true,
      condition: { type: 'onButtonPress', buttonId: 'b1' },
      action: { type: 'spawnTiles', tiles: [{ col: 21, row: 14 }] },
    });
    movingEntities.push({
      id: 'crane_plat',
      kind: 'platform',
      fromCol: 10,
      fromRow: 14,
      toCol: 18,
      toRow: 14,
      w: 3,
      h: 0.7,
      periodTicks: speedScale + 10,
      triggerBit: 0,
    });
  } else if (arch === 6) {
    fill(g, 0, 14, 32, 4, '#');
    fill(g, 11, 11, 10, 3, '#');
    fill(g, 22, 13, 2, 1, '^');
    g[10][15] = 'B';
    g[13][28] = 'G';
    buttons.push({ id: 'b1', col: 15, row: 10 });
    triggers.push({
      id: 'stairs_f',
      once: true,
      condition: { type: 'onButtonPress', buttonId: 'b1' },
      action: {
        type: 'spawnTiles',
        tiles: [
          { col: 9, row: 13 },
          { col: 10, row: 12 },
        ],
      },
    });
    movingEntities.push({
      id: 'tunnel_saw',
      kind: 'saw',
      fromCol: 12,
      fromRow: 10,
      toCol: 19,
      toRow: 10,
      w: 1.1,
      h: 1.1,
      periodTicks: speedScale + 20,
    });
  } else {
    fill(g, 0, 14, 8, 4, '#');
    fill(g, 14, 12, 4, 6, '#');
    fill(g, 23, 12, 9, 6, '#');
    g[11][28] = 'G';
    movingEntities.push(
      {
        id: 'mix_p1',
        kind: 'platform',
        fromCol: 9,
        fromRow: 14,
        toCol: 11,
        toRow: 12,
        w: 2.8,
        h: 0.7,
        periodTicks: speedScale + 15,
      },
      {
        id: 'mix_p2',
        kind: 'platform',
        fromCol: 18.5,
        fromRow: 13.5,
        toCol: 20,
        toRow: 11.5,
        w: 2.8,
        h: 0.7,
        periodTicks: speedScale + 15,
      },
      {
        id: 'mix_s',
        kind: 'saw',
        fromCol: 16,
        fromRow: 8,
        toCol: 16,
        toRow: 11,
        w: 1.2,
        h: 1.2,
        periodTicks: speedScale,
      }
    );
    triggers.push({
      id: 'goal_hop_f',
      once: true,
      condition: { type: 'onBothNearGoal', radiusTiles: 2.2 },
      action: { type: 'moveGoal', to: { col: 25, row: 11 } },
    });
  }

  return {
    id,
    themeId: 'factory',
    name: `${id}. ${names[arch]}${tier > 0 ? ` ${'I'.repeat(tier + 1)}` : ''}`,
    subtitle: 'Fábrica Mecánica · Sincroniza con las sierras',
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
  const names = [
    'Pista de Hielo',
    'Viento Helado',
    'Estalactita Tímida',
    'Puente de Escarcha',
    'Frenado Imposible',
    'Vendaval Coop',
    'Glaciar Traidor',
    'Ventisca Final',
  ];
  const g = makeGrid();
  const buttons: ButtonDef[] = [];
  const movingEntities: MovingEntityDef[] = [];
  const triggers: TriggerRule[] = [];
  const p1 = { col: 2, row: 14 };
  const p2 = { col: 4, row: 14 };
  const windPower = 48 + tier * 10;

  if (arch === 0) {
    fill(g, 0, 15, 32, 3, '#');
    fill(g, 6, 15, 19, 1, 'I');
    fill(g, 13, 14, 2, 1, '^');
    fill(g, 20, 14, 2, 1, '^');
    g[14][28] = 'G';
  } else if (arch === 1) {
    fill(g, 0, 15, 32, 3, '#');
    fill(g, 7, 15, 16, 1, 'I');
    fill(g, 24, 13, 7, 2, '#');
    g[12][28] = 'G';
    triggers.push({
      id: 'wind_push',
      once: true,
      condition: { type: 'onZoneEnter', rect: { col: 6, row: 10, w: 3, h: 5 }, who: 'any' },
      action: { type: 'setWind', vx: tier % 2 === 0 ? -windPower : windPower },
    });
  } else if (arch === 2) {
    fill(g, 0, 15, 32, 3, '#');
    fill(g, 6, 15, 18, 1, 'I');
    fill(g, 7, 8, 17, 2, '#');
    g[14][28] = 'G';
    triggers.push({
      id: 'icicle_1',
      once: true,
      delayTicks: Math.max(12, 32 - tier * 5),
      condition: { type: 'onZoneEnter', rect: { col: 9, row: 10, w: 3, h: 5 }, who: 'any' },
      action: { type: 'spawnSpikes', dir: 'down', tiles: [{ col: 11, row: 10, w: 3, h: 1 }] },
    });
    triggers.push({
      id: 'icicle_2',
      once: true,
      delayTicks: Math.max(12, 28 - tier * 4),
      condition: { type: 'onZoneEnter', rect: { col: 16, row: 10, w: 3, h: 5 }, who: 'any' },
      action: { type: 'spawnSpikes', dir: 'down', tiles: [{ col: 18, row: 10, w: 3, h: 1 }] },
    });
  } else if (arch === 4) {
    fill(g, 0, 15, 11, 3, '#');
    fill(g, 5, 15, 6, 1, 'I');
    fill(g, 14, 15, 6, 3, 'I');
    fill(g, 23, 15, 9, 3, '#');
    fill(g, 23, 15, 4, 1, 'I');
    g[14][28] = 'G';
    movingEntities.push({
      id: 'ice_saw',
      kind: 'saw',
      fromCol: 17,
      fromRow: 11,
      toCol: 17,
      toRow: 14,
      w: 1.1,
      h: 1.1,
      periodTicks: Math.max(85, 150 - tier * 15),
    });
  } else if (arch === 5) {
    fill(g, 0, 15, 32, 3, '#');
    fill(g, 12, 12, 19, 3, '#');
    fill(g, 12, 12, 14, 1, 'I');
    g[11][16] = 'B';
    g[11][28] = 'G';
    buttons.push({ id: 'b1', col: 16, row: 11 });
    triggers.push({
      id: 'wind_coop',
      once: true,
      condition: { type: 'onZoneEnter', rect: { col: 5, row: 10, w: 3, h: 5 }, who: 'any' },
      action: { type: 'setWind', vx: -windPower },
    });
    triggers.push({
      id: 'stairs_ice',
      once: true,
      condition: { type: 'onButtonPress', buttonId: 'b1' },
      action: {
        type: 'spawnTiles',
        tiles: [
          { col: 10, row: 14 },
          { col: 11, row: 13 },
        ],
      },
    });
  } else if (arch === 3) {
    fill(g, 0, 15, 10, 3, '#');
    fill(g, 10, 15, 10, 1, 'I');
    fill(g, 20, 15, 12, 3, '#');
    fill(g, 20, 15, 5, 1, 'I');
    g[14][28] = 'G';
    triggers.push({
      id: 'fake_ice_1',
      once: true,
      delayTicks: Math.max(12, 26 - tier * 3),
      condition: { type: 'onZoneEnter', rect: { col: 11, row: 12, w: 3, h: 3 }, who: 'any' },
      action: { type: 'fakeFloor', tiles: [{ col: 13, row: 15, w: 2, h: 1 }] },
    });
    triggers.push({
      id: 'fake_ice_2',
      once: true,
      delayTicks: Math.max(12, 24 - tier * 3),
      condition: { type: 'onZoneEnter', rect: { col: 16, row: 12, w: 3, h: 3 }, who: 'any' },
      action: { type: 'fakeFloor', tiles: [{ col: 17, row: 15, w: 2, h: 1 }] },
    });
  } else if (arch === 6) {
    fill(g, 0, 15, 9, 3, '#');
    fill(g, 22, 14, 10, 4, '#');
    fill(g, 22, 14, 5, 1, 'I');
    g[13][28] = 'G';
    movingEntities.push({
      id: 'ice_plat',
      kind: 'platform',
      fromCol: 10,
      fromRow: 15,
      toCol: 18,
      toRow: 13.5,
      w: 3,
      h: 0.7,
      periodTicks: Math.max(95, 165 - tier * 15),
    });
    triggers.push({
      id: 'wind_glacier',
      once: true,
      condition: { type: 'onZoneEnter', rect: { col: 8, row: 9, w: 4, h: 6 }, who: 'any' },
      action: { type: 'setWind', vx: windPower * (tier % 2 === 0 ? 1 : -1) },
    });
  } else {
    fill(g, 0, 15, 32, 3, '#');
    fill(g, 6, 15, 22, 1, 'I');
    fill(g, 11, 14, 2, 1, '^');
    fill(g, 19, 14, 2, 1, '^');
    g[14][28] = 'G';
    triggers.push({
      id: 'blizzard_wind',
      once: true,
      condition: { type: 'onZoneEnter', rect: { col: 6, row: 11, w: 2, h: 4 }, who: 'any' },
      action: { type: 'setWind', vx: windPower },
    });
    triggers.push({
      id: 'blizzard_goal',
      once: true,
      condition: { type: 'onBothNearGoal', radiusTiles: 2.2 },
      action: { type: 'moveGoal', to: { col: 25, row: 14 } },
    });
  }

  return {
    id,
    themeId: 'ice',
    name: `${id}. ${names[arch]}${tier > 0 ? ` ${'I'.repeat(tier + 1)}` : ''}`,
    subtitle: 'Caverna Helada · Controla el deslizamiento',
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
  const names = [
    'Salto Cuántico',
    'Techo es Suelo',
    'Cambio de Cuerpo',
    'Pasillo Láser',
    'Gravedad Doble',
    'Rebote Traidor',
    'Torre Apilada',
    'Paradoja Total',
  ];
  const g = makeGrid();
  fill(g, 0, 15, GRID_COLS, 3, '#');
  const buttons: ButtonDef[] = [];
  const lasers: LaserDef[] = [];
  const triggers: TriggerRule[] = [];
  const p1 = { col: 2, row: 14 };
  const p2 = { col: 4, row: 14 };
  const laserOff = Math.max(48, 92 - tier * 10);

  if (arch === 0) {
    // Trampolín 'J' para subir a balcón alto de 5 bloques
    g[15][8] = 'J';
    fill(g, 11, 10, 11, 2, '#');
    g[11][22] = '.';
    fill(g, 24, 12, 7, 3, '#');
    g[11][28] = 'G';
    if (tier >= 1) {
      lasers.push({ id: 'l1', orientation: 'v', col: 17, row: 1, length: 9, onTicks: 42, offTicks: laserOff });
    }
  } else if (arch === 1) {
    // Inversión de gravedad con botón para volver a bajar
    fill(g, 11, 1, 12, 2, '#');
    g[14][8] = 'B';
    g[2][19] = 'B';
    g[14][28] = 'G';
    buttons.push({ id: 'b1', col: 8, row: 14 }, { id: 'b2', col: 19, row: 2 });
    triggers.push({
      id: 'grav_up',
      once: true,
      condition: { type: 'onButtonPress', buttonId: 'b1' },
      action: { type: 'gravityFlip', inverted: true },
    });
    triggers.push({
      id: 'grav_down',
      once: true,
      condition: { type: 'onZoneEnter', rect: { col: 18, row: 1, w: 3, h: 4 }, who: 'any' },
      action: { type: 'gravityFlip', inverted: false },
    });
  } else if (arch === 2) {
    // Swap P1 <-> P2 en pleno avance
    fill(g, 12, 13, 2, 2, '#');
    fill(g, 20, 14, 2, 1, '^');
    g[14][28] = 'G';
    triggers.push({
      id: 'swap_mid',
      once: true,
      condition: { type: 'onZoneEnter', rect: { col: 15, row: 10, w: 2, h: 5 }, who: 'any' },
      action: { type: 'swapPlayers' },
    });
    triggers.push({
      id: 'swap_goal',
      once: true,
      condition: { type: 'onZoneEnter', rect: { col: 23, row: 11, w: 2, h: 4 }, who: 'any' },
      action: { type: 'swapPlayers' },
    });
  } else if (arch === 3) {
    // Pasillo de láseres intermitentes
    g[14][28] = 'G';
    const count = 2 + Math.min(2, Math.floor(tier / 2));
    for (let i = 0; i < count; i++) {
      lasers.push({
        id: `las_${i}`,
        orientation: 'v',
        col: 9 + i * 5,
        row: 1,
        length: 14,
        onTicks: 40,
        offTicks: laserOff,
        offsetTicks: i * 28,
      });
    }
  } else if (arch === 4) {
    // Doble salto con trampolines y láser horizontal
    g[15][7] = 'J';
    g[15][16] = 'J';
    fill(g, 11, 12, 4, 3, '#');
    fill(g, 20, 11, 11, 4, '#');
    g[10][28] = 'G';
    lasers.push({
      id: 'lh_1',
      orientation: 'h',
      col: 1,
      row: 8,
      length: 20,
      onTicks: 38,
      offTicks: laserOff,
    });
  } else if (arch === 5) {
    // Rebote que activa pinchos arriba en el techo
    g[15][10] = 'J';
    fill(g, 8, 5, 6, 1, '#');
    g[15][19] = 'J';
    fill(g, 23, 12, 8, 3, '#');
    g[11][28] = 'G';
    triggers.push({
      id: 'ceil_bounce_trap',
      once: true,
      condition: { type: 'onZoneEnter', rect: { col: 10, row: 7, w: 3, h: 4 }, who: 'any' },
      action: { type: 'spawnSpikes', dir: 'down', tiles: [{ col: 10, row: 6, w: 3, h: 1 }] },
    });
  } else if (arch === 6) {
    // onPlayersStacked dispara swapPlayers o láser
    fill(g, 12, 12, 8, 3, '#');
    g[11][15] = 'B';
    g[14][28] = 'G';
    buttons.push({ id: 'b1', col: 15, row: 11 });
    triggers.push({
      id: 'stack_swap',
      once: true,
      delayTicks: 18,
      condition: { type: 'onPlayersStacked' },
      action: { type: 'swapPlayers' },
    });
    triggers.push({
      id: 'stairs_g',
      once: true,
      condition: { type: 'onButtonPress', buttonId: 'b1' },
      action: {
        type: 'spawnTiles',
        tiles: [
          { col: 10, row: 14 },
          { col: 11, row: 13 },
        ],
      },
    });
  } else {
    // Paradoja: trampolín + gravedad + swap + láser
    g[15][7] = 'J';
    fill(g, 12, 10, 8, 1, '#');
    g[14][28] = 'G';
    lasers.push({ id: 'lp1', orientation: 'v', col: 22, row: 1, length: 14, onTicks: 40, offTicks: laserOff });
    triggers.push({
      id: 'par_grav',
      once: true,
      condition: { type: 'onZoneEnter', rect: { col: 13, row: 7, w: 2, h: 3 }, who: 'any' },
      action: { type: 'gravityFlip', inverted: true },
    });
    triggers.push({
      id: 'par_ungrav',
      once: true,
      condition: { type: 'onZoneEnter', rect: { col: 18, row: 1, w: 3, h: 5 }, who: 'any' },
      action: { type: 'gravityFlip', inverted: false },
    });
    triggers.push({
      id: 'par_swap',
      once: true,
      condition: { type: 'onBothNearGoal', radiusTiles: 2.5 },
      action: { type: 'swapPlayers' },
    });
  }

  return {
    id,
    themeId: 'gravity',
    name: `${id}. ${names[arch]}${tier > 0 ? ` ${'I'.repeat(tier + 1)}` : ''}`,
    subtitle: 'Laboratorio Cuántico · Cuidado con el espacio-tiempo',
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
  const names = [
    'Espejo Infernal',
    'Atados Juntos',
    'Hielo en Llamas',
    'Sierras del Revés',
    'Puerta Rebelde',
    'Salto Invertido',
    'Prueba de Fe',
    'Corona del Diablo',
  ];
  const g = makeGrid();
  fill(g, 0, 15, GRID_COLS, 3, '#');
  const buttons: ButtonDef[] = [];
  const movingEntities: MovingEntityDef[] = [];
  const lasers: LaserDef[] = [];
  const triggers: TriggerRule[] = [];
  const p1 = { col: 2, row: 14 };
  const p2 = { col: 4, row: 14 };

  if (arch === 0) {
    // Controles invertidos + muro cooperativo + botón restaurador
    fill(g, 13, 12, 7, 3, '#');
    g[11][15] = 'B';
    g[11][18] = 'B';
    g[14][10] = '^';
    fill(g, 24, 12, 7, 3, '#');
    g[11][28] = 'G';
    buttons.push({ id: 'b1', col: 15, row: 11 }, { id: 'b2', col: 18, row: 11 });
    triggers.push(
      {
        id: 'inv_on',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 6, row: 11, w: 2, h: 4 }, who: 'any' },
        action: { type: 'invertControls', active: true },
      },
      {
        id: 'st_inf',
        once: true,
        condition: { type: 'onButtonPress', buttonId: 'b1' },
        action: {
          type: 'spawnTiles',
          tiles: [
            { col: 11, row: 14 },
            { col: 12, row: 13 },
          ],
        },
      },
      {
        id: 'inv_off',
        once: true,
        condition: { type: 'onButtonPress', buttonId: 'b2' },
        action: { type: 'invertControls', active: false },
      }
    );
  } else if (arch === 1) {
    // Cuerda invisible: si se separan demasiado se invierten controles
    fill(g, 10, 14, 2, 1, '^');
    fill(g, 18, 14, 2, 1, '^');
    g[14][28] = 'G';
    triggers.push({
      id: 'sep_invert',
      once: false,
      condition: { type: 'onPlayerSeparated', maxDistTiles: Math.max(5, 8 - Math.floor(tier / 2)) },
      action: { type: 'invertControls', active: true },
    });
    movingEntities.push({
      id: 'inf_saw',
      kind: 'saw',
      fromCol: 14,
      fromRow: 10,
      toCol: 14,
      toRow: 14,
      w: 1.2,
      h: 1.2,
      periodTicks: Math.max(85, 140 - tier * 12),
    });
  } else if (arch === 2) {
    // Hielo + viento + controles invertidos
    fill(g, 6, 15, 19, 1, 'I');
    g[14][28] = 'G';
    triggers.push(
      {
        id: 'ice_inv',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 7, row: 11, w: 3, h: 4 }, who: 'any' },
        action: { type: 'invertControls', active: true },
      },
      {
        id: 'ice_w',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 14, row: 11, w: 3, h: 4 }, who: 'any' },
        action: { type: 'setWind', vx: 45 + tier * 8 },
      }
    );
  } else if (arch === 3) {
    // Sierras móviles + inversión de controles
    g[14][28] = 'G';
    movingEntities.push(
      {
        id: 'si_1',
        kind: 'saw',
        fromCol: 9,
        fromRow: 14,
        toCol: 14,
        toRow: 14,
        w: 1.2,
        h: 1.2,
        periodTicks: Math.max(80, 130 - tier * 12),
      },
      {
        id: 'si_2',
        kind: 'saw',
        fromCol: 17,
        fromRow: 14,
        toCol: 23,
        toRow: 14,
        w: 1.2,
        h: 1.2,
        periodTicks: Math.max(80, 120 - tier * 10),
      }
    );
    triggers.push({
      id: 'si_inv',
      once: true,
      condition: { type: 'onZoneEnter', rect: { col: 15, row: 10, w: 2, h: 5 }, who: 'any' },
      action: { type: 'invertControls', active: true },
    });
  } else if (arch === 4) {
    // Puerta rebelde que se escapa 2 veces + fakeFloor
    g[14][14] = 'G';
    fill(g, 19, 13, 12, 2, '#');
    fill(g, 22, 13, 2, 1, '#');
    fill(g, 22, 14, 2, 1, '^');
    triggers.push(
      {
        id: 'reb_1',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 12, row: 11, w: 3, h: 4 }, who: 'any' },
        action: { type: 'moveGoal', to: { col: 21, row: 12 } },
      },
      {
        id: 'reb_fake',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 19, row: 10, w: 2, h: 3 }, who: 'any' },
        action: { type: 'fakeFloor', tiles: [{ col: 22, row: 13 }] },
      },
      {
        id: 'reb_2',
        once: true,
        condition: { type: 'onBothNearGoal', radiusTiles: 2.3 },
        action: { type: 'moveGoal', to: { col: 28, row: 12 } },
      }
    );
  } else if (arch === 5) {
    // Trampolín + láser + controles invertidos
    g[15][8] = 'J';
    fill(g, 12, 11, 8, 1, '#');
    g[14][28] = 'G';
    lasers.push({ id: 'il1', orientation: 'v', col: 21, row: 1, length: 14, onTicks: 40, offTicks: Math.max(48, 86 - tier * 8) });
    triggers.push({
      id: 'ij_inv',
      once: true,
      condition: { type: 'onZoneEnter', rect: { col: 12, row: 8, w: 3, h: 3 }, who: 'any' },
      action: { type: 'invertControls', active: true },
    });
  } else if (arch === 6) {
    // Botón puente con retardo + swap
    fill(g, 10, 15, 11, 3, '.');
    g[14][8] = 'B';
    g[14][25] = 'B';
    g[14][28] = 'G';
    buttons.push({ id: 'b1', col: 8, row: 14 }, { id: 'b2', col: 25, row: 14 });
    triggers.push(
      {
        id: 'f_br',
        once: false,
        condition: { type: 'onButtonPress', buttonId: 'b1' },
        action: { type: 'spawnTiles', tiles: [{ col: 10, row: 15, w: 11, h: 1 }] },
      },
      {
        id: 'f_sp',
        once: false,
        condition: { type: 'onButtonRelease', buttonId: 'b1' },
        action: { type: 'spawnSpikes', dir: 'up', tiles: [{ col: 10, row: 15, w: 11, h: 1 }] },
      },
      {
        id: 'f_rescue',
        once: true,
        condition: { type: 'onButtonPress', buttonId: 'b2' },
        action: { type: 'spawnTiles', tiles: [{ col: 12, row: 13, w: 7, h: 1 }] },
      },
      {
        id: 'f_swap',
        once: true,
        condition: { type: 'onBothNearGoal', radiusTiles: 2.5 },
        action: { type: 'swapPlayers' },
      }
    );
  } else {
    // Corona del Diablo: mezcla total con hielo, trampolín, láser, sierra y controles invertidos
    fill(g, 6, 15, 6, 1, 'I');
    g[15][12] = 'J';
    fill(g, 16, 11, 7, 1, '#');
    g[14][28] = 'G';
    lasers.push({ id: 'cl1', orientation: 'v', col: 24, row: 1, length: 14, onTicks: 38, offTicks: Math.max(46, 84 - tier * 8) });
    movingEntities.push({
      id: 'cs1',
      kind: 'saw',
      fromCol: 17,
      fromRow: 8,
      toCol: 22,
      toRow: 8,
      w: 1.1,
      h: 1.1,
      periodTicks: Math.max(75, 125 - tier * 10),
    });
    triggers.push(
      {
        id: 'c_inv',
        once: true,
        condition: { type: 'onZoneEnter', rect: { col: 16, row: 8, w: 2, h: 3 }, who: 'any' },
        action: { type: 'invertControls', active: true },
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
    name: `${id}. ${names[arch]}${tier > 0 ? ` ${'I'.repeat(tier + 1)}` : ''}`,
    subtitle: 'Infierno Espejo · Solo para leyendas cooperativas',
    grid: toGridStrings(g),
    spawns: { p1, p2 },
    buttons,
    movingEntities,
    lasers,
    triggers,
  };
}

function loadLegacyFirstFive(): LevelDefinition[] {
  const out: LevelDefinition[] = [];
  for (let i = 1; i <= 5; i++) {
    const full = resolve(process.cwd(), `src/levels/level${i}.json`);
    const raw = JSON.parse(readFileSync(full, 'utf-8')) as Omit<LevelDefinition, 'themeId'>;
    out.push({ ...raw, id: i, themeId: 'dungeon' });
  }
  return out;
}

const outDir = resolve(process.cwd(), 'src/levels');
mkdirSync(outDir, { recursive: true });

const legacy5 = loadLegacyFirstFive();
const theme1: LevelDefinition[] = [...legacy5];
for (let i = 5; i < 40; i++) {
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
  }
  writeFileSync(resolve(outDir, bundle.file), JSON.stringify(bundle.levels, null, 2) + '\n', 'utf-8');
  console.log(`✓ ${bundle.file}: ${bundle.levels.length} niveles válidos`);
  total += bundle.levels.length;
}
console.log(`\nTotal generado: ${total} niveles declarativos en 5 temáticas.`);
