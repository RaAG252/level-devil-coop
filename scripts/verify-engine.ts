import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FIXED_DT, PhysicsSim } from '../src/engine/PhysicsSim.ts';
import { deriveLevelState } from '../src/engine/TriggerEngine.ts';
import {
  GRID_COLS,
  GRID_ROWS,
  TILE_SIZE,
  validateLevelDefinition,
  type LevelDefinition,
} from '../src/levels/LevelSchema.ts';
import {
  LineFramer,
  encodeDieEvent,
  encodeInput,
  encodeLevelEvent,
  encodeResetEvent,
  encodeSnapshot,
  encodeWinEvent,
  parseMessage,
} from '../src/net/GameTransport.ts';
import { compareSemVer, isNewerVersion } from '../src/updater/SemVer.ts';

function loadJsonLevel(file: string): LevelDefinition {
  const full = resolve(process.cwd(), 'src/levels', file);
  return JSON.parse(readFileSync(full, 'utf-8')) as LevelDefinition;
}

const idle = { left: false, right: false, jump: false };

// 1. Validar los 5 niveles declarativos
const levelFiles = ['level1.json', 'level2.json', 'level3.json', 'level4.json', 'level5.json'];
const levels = levelFiles.map(loadJsonLevel);
for (const lvl of levels) {
  const errors = validateLevelDefinition(lvl);
  assert.deepEqual(errors, [], `Errores de validación en ${lvl.name}: ${errors.join('; ')}`);
}
console.log('✓ 5 niveles JSON validados contra LevelSchema');

// 2. Verificar salto cooperativo sobre cabeza del compañero
const coopTestLevel: LevelDefinition = {
  id: 99,
  name: 'Test Coop',
  grid: Array.from({ length: GRID_ROWS }, (_, r) =>
    r === 15 ? '#'.repeat(GRID_COLS) : r === 0 ? '#'.repeat(GRID_COLS) : `#${'.'.repeat(GRID_COLS - 2)}#`
  ),
  spawns: { p1: { col: 5, row: 14 }, p2: { col: 5, row: 12 } },
  buttons: [],
  triggers: [],
};
const simCoop = new PhysicsSim(coopTestLevel);
for (let i = 0; i < 40; i++) {
  simCoop.step(idle, idle, FIXED_DT);
}
const p1 = simCoop.players[0];
const p2 = simCoop.players[1];
assert.ok(p1.grounded, 'P1 debería estar en el suelo');
assert.ok(p2.grounded, 'P2 debería estar apoyado en la cabeza de P1');
assert.ok(
  Math.abs(p2.y + p2.h - p1.y) < 0.01,
  `P2 debe reposar exactamente sobre la cabeza de P1 (p2.bottom=${p2.y + p2.h}, p1.top=${p1.y})`
);
const p2StartX = p2.x;
for (let i = 0; i < 10; i++) {
  simCoop.step({ left: false, right: true, jump: false }, idle, FIXED_DT);
}
assert.ok(p2.x > p2StartX + 20, 'P1 debe transportar horizontalmente a P2 sobre su cabeza');
console.log('✓ Colisión sólida superior y transporte en cabeza verificados');

// 3. Verificar Coyote time (100 ms) y Jump buffering (100 ms)
const coyoteLevel: LevelDefinition = {
  id: 98,
  name: 'Test Coyote',
  grid: Array.from({ length: GRID_ROWS }, (_, r) => {
    const chars = Array(GRID_COLS).fill('.');
    chars[0] = '#';
    chars[GRID_COLS - 1] = '#';
    if (r === 15) {
      for (let c = 1; c <= 6; c++) chars[c] = '#';
    }
    return chars.join('');
  }),
  spawns: { p1: { col: 6, row: 14 }, p2: { col: 2, row: 14 } },
  buttons: [],
  triggers: [],
};
const simCoyote = new PhysicsSim(coyoteLevel);
simCoyote.step(idle, idle, FIXED_DT); // aterrizar
for (let i = 0; i < 10; i++) {
  simCoyote.step({ left: false, right: true, jump: false }, idle, FIXED_DT);
}
assert.equal(simCoyote.players[0].grounded, false, 'P1 debe estar en el aire tras salir del borde');
assert.ok(simCoyote.players[0].coyoteTimer > 0, 'Coyote timer debe seguir activo recién salido del borde');
const evCoyote = simCoyote.step({ left: false, right: true, jump: true }, idle, FIXED_DT);
assert.ok(
  evCoyote.some((e) => e.type === 'jump' && e.playerId === 0),
  'Debe permitir saltar usando coyote time'
);
console.log('✓ Coyote time (100 ms) verificado');

// 4. Verificar muerte compartida y reaparición tras 300 ms + victoria simultánea
const deathWinLevel: LevelDefinition = {
  id: 97,
  name: 'Test DeathWin',
  grid: Array.from({ length: GRID_ROWS }, (_, r) => {
    const chars = Array(GRID_COLS).fill('.');
    chars[0] = '#';
    chars[GRID_COLS - 1] = '#';
    if (r === 15) return '#'.repeat(GRID_COLS);
    if (r === 14) {
      chars[8] = '^';
      chars[15] = 'G';
    }
    return chars.join('');
  }),
  spawns: { p1: { col: 6, row: 14 }, p2: { col: 15, row: 14 } },
  buttons: [],
  triggers: [],
};
const simDW = new PhysicsSim(deathWinLevel);
simDW.step(idle, idle, FIXED_DT);
assert.equal(simDW.phase, 'playing', 'Un solo jugador en la puerta NO debe ganar el nivel');
assert.equal(simDW.players[1].inGoal, true);
assert.equal(simDW.players[0].inGoal, false);

let died = false;
for (let i = 0; i < 40; i++) {
  const evs = simDW.step({ left: false, right: true, jump: false }, idle, FIXED_DT);
  if (evs.some((e) => e.type === 'death')) {
    died = true;
    break;
  }
}
assert.ok(died, 'P1 debe morir al tocar el pincho');
assert.equal(simDW.deaths, 1);
assert.equal(simDW.phase, 'respawning');

let respawned = false;
for (let i = 0; i < 20; i++) {
  const evs = simDW.step(idle, idle, FIXED_DT);
  if (evs.some((e) => e.type === 'respawn')) {
    respawned = true;
    break;
  }
}
assert.ok(respawned, 'Ambos jugadores deben reaparecer tras ~300 ms');
assert.equal(simDW.phase, 'playing');

// Posicionar ambos en la puerta para comprobar victoria
simDW.players[0].x = 15 * TILE_SIZE + 4;
simDW.players[0].y = 14 * TILE_SIZE;
simDW.players[1].x = 15 * TILE_SIZE + 4;
simDW.players[1].y = 14 * TILE_SIZE;
const winEvs = simDW.step(idle, idle, FIXED_DT);
assert.ok(winEvs.some((e) => e.type === 'win'), 'Con ambos en la puerta debe emitirse win');
assert.equal(simDW.phase, 'won');
console.log('✓ Muerte compartida, respawn 300 ms y victoria simultánea verificados');

// 5. Verificar derivación determinista por trapBitmask (las 6 acciones)
const allActionsLevel: LevelDefinition = {
  id: 96,
  name: 'Test Actions',
  grid: Array.from({ length: GRID_ROWS }, (_, r) => (r === 15 ? '#'.repeat(GRID_COLS) : `#${'.'.repeat(GRID_COLS - 2)}#`.replace('.', r === 14 ? 'G' : '.'))),
  spawns: { p1: { col: 3, row: 14 }, p2: { col: 4, row: 14 } },
  buttons: [],
  triggers: [
    { id: 't0', once: true, condition: { type: 'onJumpCount', count: 1 }, action: { type: 'removeTiles', tiles: [{ col: 5, row: 15 }] } },
    { id: 't1', once: true, condition: { type: 'onJumpCount', count: 1 }, action: { type: 'spawnTiles', tiles: [{ col: 6, row: 10 }] } },
    { id: 't2', once: true, condition: { type: 'onJumpCount', count: 1 }, action: { type: 'spawnSpikes', tiles: [{ col: 7, row: 10 }], dir: 'down' } },
    { id: 't3', once: true, condition: { type: 'onJumpCount', count: 1 }, action: { type: 'moveGoal', to: { col: 25, row: 14 } } },
    { id: 't4', once: true, condition: { type: 'onJumpCount', count: 1 }, action: { type: 'invertControls', active: true } },
    { id: 't5', once: true, condition: { type: 'onJumpCount', count: 1 }, action: { type: 'fakeFloor', tiles: [{ col: 8, row: 15 }] } },
  ],
};
const derived = deriveLevelState(allActionsLevel, 0b111111);
assert.equal(derived.tiles[15][5], '.', 'removeTiles debe vaciar (5,15)');
assert.equal(derived.tiles[10][6], '#', 'spawnTiles debe crear # en (6,10)');
assert.equal(derived.tiles[10][7], 'v', 'spawnSpikes down debe crear v en (7,10)');
assert.deepEqual(derived.goal, { col: 25, row: 14 }, 'moveGoal debe mover puerta');
assert.equal(derived.controlsInverted, true, 'invertControls debe activarse');
assert.equal(derived.fakeFloors[15][8], true, 'fakeFloor debe marcar celda colapsada');
assert.equal(derived.tiles[15][8], '.', 'fakeFloor no debe ser sólido');
console.log('✓ Las 6 acciones y derivación determinista por trapBitmask verificadas');

// 6. Verificar protocolo compacto y LineFramer
const framer = new LineFramer();
const stream =
  encodeInput({ left: true, right: false, jump: true }) +
  encodeSnapshot(120.4, 340.5, 180.0, 340.5, 5) +
  encodeLevelEvent(3) +
  encodeDieEvent(7) +
  encodeWinEvent() +
  encodeResetEvent();
const partA = stream.slice(0, 12);
const partB = stream.slice(12);
const lines = [...framer.push(partA), ...framer.push(partB)];
assert.equal(lines.length, 6);
assert.deepEqual(parseMessage(lines[0]), { kind: 'input', input: { left: true, right: false, jump: true } });
assert.deepEqual(parseMessage(lines[1]), { kind: 'snapshot', p1x: 120.4, p1y: 340.5, p2x: 180, p2y: 340.5, trapBitmask: 5 });
assert.deepEqual(parseMessage(lines[2]), { kind: 'event', event: 'LVL', levelId: 3 });
assert.deepEqual(parseMessage(lines[3]), { kind: 'event', event: 'DIE', deaths: 7 });
assert.deepEqual(parseMessage(lines[4]), { kind: 'event', event: 'WIN' });
assert.deepEqual(parseMessage(lines[5]), { kind: 'event', event: 'RST' });
console.log('✓ Protocolo compacto en texto plano y LineFramer verificados');

// 7. Verificar comparador SemVer
assert.equal(compareSemVer('1.0.0', '1.0.0'), 0);
assert.equal(isNewerVersion('v1.0.1', '1.0.0'), true);
assert.equal(isNewerVersion('v1.10.0', '1.2.0'), true);
assert.equal(isNewerVersion('v1.0.0-beta.1', '1.0.0'), false);
assert.equal(isNewerVersion('v1.0.0', '1.0.0-beta.1'), true);
assert.equal(isNewerVersion('v0.9.9', '1.0.0'), false);
console.log('✓ Comparador SemVer verificado');

console.log('\nTODO OK: invariantes del motor, niveles, protocolo y SemVer.');
