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
  encodeHeartbeat,
  encodeInput,
  encodeLevelEvent,
  encodePauseEvent,
  encodePingEvent,
  encodeProgressEvent,
  encodeResetEvent,
  encodeSnapshot,
  encodeVersionEvent,
  encodeWinEvent,
  parseMessage,
} from '../src/net/GameTransport.ts';
import { parSeconds } from './levelgen/par.ts';
import { ProgressStore } from '../src/storage/ProgressStore.ts';
import { compareSemVer, isNewerVersion } from '../src/updater/SemVer.ts';

const idle = { left: false, right: false, jump: false };

// 2. Verificar salto cooperativo sobre cabeza del compañero
const coopTestLevel: LevelDefinition = {
  id: 999,
  themeId: 'dungeon',
  name: 'Test Coop',
  grid: Array.from({ length: GRID_ROWS }, (_, r) =>
    r === 15 ? '#'.repeat(GRID_COLS) : r === 0 ? '#'.repeat(GRID_COLS) : `#${'.'.repeat(GRID_COLS - 2)}#`
  ),
  spawns: { p1: { col: 5, row: 14 }, p2: { col: 5, row: 12 } },
  buttons: [],
  triggers: [],
};
const simCoop = new PhysicsSim(coopTestLevel);
for (let i = 0; i < 40; i++) simCoop.step(idle, idle, FIXED_DT);
assert.ok(simCoop.players[0].grounded && simCoop.players[1].grounded);
assert.ok(Math.abs(simCoop.players[1].y + simCoop.players[1].h - simCoop.players[0].y) < 0.01);
const p2StartX = simCoop.players[1].x;
for (let i = 0; i < 10; i++) simCoop.step({ left: false, right: true, jump: false }, idle, FIXED_DT);
assert.ok(simCoop.players[1].x > p2StartX + 20);
console.log('✓ Colisión sólida superior y transporte en cabeza verificados');

// 3. Verificar trampolín 'J', hielo 'I', gravedad invertida y swapPlayers
const mechLevel: LevelDefinition = {
  id: 998,
  themeId: 'gravity',
  name: 'Test Mechanics',
  grid: Array.from({ length: GRID_ROWS }, (_, r) => {
    const chars = Array(GRID_COLS).fill('.');
    chars[0] = '#';
    chars[GRID_COLS - 1] = '#';
    if (r === 0) return '#'.repeat(GRID_COLS);
    if (r === 15) {
      chars.fill('#');
      chars[5] = 'J';
      chars[10] = 'I';
      chars[11] = 'I';
      return chars.join('');
    }
    if (r === 14) chars[25] = 'G';
    return chars.join('');
  }),
  spawns: { p1: { col: 5, row: 14 }, p2: { col: 10, row: 14 } },
  buttons: [],
  triggers: [
    { id: 'sw', once: true, condition: { type: 'onZoneEnter', rect: { col: 14, row: 13 } }, action: { type: 'swapPlayers' } },
    { id: 'gf', once: true, delayTicks: 5, condition: { type: 'onZoneEnter', rect: { col: 18, row: 13 } }, action: { type: 'gravityFlip', inverted: true } },
    { id: 'wd', once: true, condition: { type: 'onZoneEnter', rect: { col: 20, row: 13 } }, action: { type: 'setWind', vx: 60 } },
  ],
};
const simMech = new PhysicsSim(mechLevel);
simMech.step(idle, idle, FIXED_DT);
assert.ok(simMech.players[0].vy < -500, 'Trampolín J debe impulsar hacia arriba');
simMech.step(idle, idle, FIXED_DT);
assert.ok(simMech.players[1].onIce, 'Bloque I debe activar estado onIce');

// Probar swapPlayers
const beforeP1x = simMech.players[0].x;
simMech.players[0].x = 14 * TILE_SIZE + 2;
simMech.players[0].y = 13 * TILE_SIZE + 2;
const beforeP2x = simMech.players[1].x;
simMech.step(idle, idle, FIXED_DT);
assert.ok(Math.abs(simMech.players[0].x - beforeP2x) < 1, 'swapPlayers debe intercambiar P1 y P2');
assert.ok(beforeP1x !== simMech.players[0].x);

// Probar delayTicks -> gravityFlip
simMech.players[0].x = 18 * TILE_SIZE + 2;
simMech.players[0].y = 13 * TILE_SIZE + 2;
simMech.step(idle, idle, FIXED_DT);
assert.equal(simMech.derived.gravityInverted, false, 'Con delayTicks=5 no debe invertir en tick 1');
for (let i = 0; i < 6; i++) simMech.step(idle, idle, FIXED_DT);
assert.equal(simMech.derived.gravityInverted, true, 'Tras delayTicks debe invertir gravedad');

// Probar deriveLevelState con setWind
const dWind = deriveLevelState(mechLevel, 0b100);
assert.equal(dWind.windVx, 60);
console.log('✓ Trampolín, hielo, swapPlayers, delayTicks, gravityFlip y viento verificados');

// 3b. Trampas que se mueven, cambios de normas, traslados y puertas falsas
const trapLevel = structuredClone(coopTestLevel);
trapLevel.grid = Array.from({ length: GRID_ROWS }, (_, r) => (r >= 14 ? '#' : '.').repeat(GRID_COLS)).map((row, r) =>
  r === 13 ? `${row.slice(0, 30)}G.` : row
);
trapLevel.spawns = { p1: { col: 4, row: 13 }, p2: { col: 8, row: 13 } };
trapLevel.buttons = undefined;
trapLevel.lasers = undefined;
trapLevel.decoys = [{ col: 20, row: 13 }];
trapLevel.movingEntities = [
  { id: 'techo', kind: 'crusher', motion: 'once', hidden: true, triggerBit: 3, fromCol: 4, fromRow: 2, toCol: 4, toRow: 13, w: 1, h: 1, periodTicks: 30 },
];
trapLevel.triggers = [
  { id: 'a', once: true, condition: { type: 'onTimer', ticks: 10 }, action: { type: 'setRules', jump: 0.5, airJump: true } },
  { id: 'b', once: true, condition: { type: 'onTimer', ticks: 20 }, action: { type: 'sendTo', p2: { col: 20, row: 13 } } },
  { id: 'c', once: true, condition: { type: 'onTimer', ticks: 30 }, action: { type: 'setTiles', open: [{ col: 25, row: 14 }], spikes: [{ col: 26, row: 13 }] } },
  { id: 'd', once: true, condition: { type: 'onTimer', ticks: 40 }, action: { type: 'setTiles' } },
];
assert.deepEqual(validateLevelDefinition(trapLevel), []);
const trapSim = new PhysicsSim(trapLevel);
for (let t = 0; t < 36; t++) trapSim.step(idle, idle, FIXED_DT);
assert.deepEqual([trapSim.derived.jumpScale, trapSim.derived.airJump], [0.5, true]);
assert.ok(Math.abs(trapSim.players[1].x - 20 * TILE_SIZE) < TILE_SIZE, 'sendTo debe llevar a P2 a su sitio');
assert.equal(trapSim.phase, 'playing', 'Una puerta falsa no termina el nivel');
assert.deepEqual([trapSim.derived.tiles[14][25], trapSim.derived.tiles[13][26]], ['.', '^']);
for (let t = 0; t < 10; t++) trapSim.step(idle, idle, FIXED_DT);
const movedState = structuredClone(trapSim.exportNetState());
assert.ok(movedState.trapTicks[3] > 0, 'Cada trampa que se mueve recuerda cuándo saltó');
let crushed = false;
for (let t = 0; t < 40 && !crushed; t++) crushed = trapSim.step(idle, idle, FIXED_DT).some((e) => e.type === 'death');
assert.ok(crushed, 'El techo que cae debe aplastar a P1');
console.log('✓ Techos que caen, cambios de normas, traslados y puertas falsas verificados');

// 3c. Cajas, palancas, llave y barreras de color
const right = { left: false, right: true, jump: false };
const left = { left: true, right: false, jump: false };
const toyLevel = (rows: Record<number, string>, extra: Partial<LevelDefinition>): LevelDefinition => ({
  id: 997,
  themeId: 'dungeon',
  name: 'Objetos',
  grid: Array.from({ length: GRID_ROWS }, (_, r) => rows[r] ?? (r === 0 || r >= 14 ? '#'.repeat(GRID_COLS) : `#${'.'.repeat(GRID_COLS - 2)}#`)),
  spawns: { p1: { col: 3, row: 13 }, p2: { col: 2, row: 13 } },
  buttons: [],
  triggers: [],
  ...extra,
});
const floorRow = (cells: Record<number, string>, base = '.') =>
  Array.from({ length: GRID_COLS }, (_, c) => (c === 0 || c === GRID_COLS - 1 ? '#' : (cells[c] ?? base))).join('');
const run = (sim: PhysicsSim, a: typeof idle, b: typeof idle, ticks: number) => {
  const events = [];
  for (let i = 0; i < ticks; i++) events.push(...sim.step(a, b, FIXED_DT));
  return events;
};

const boxSim = new PhysicsSim(
  toyLevel(
    { 13: floorRow({ 15: 'B', 29: 'G' }), 14: floorRow({ 9: '.' }, '#') },
    {
      boxes: [{ id: 'c1', col: 5, row: 13 }, { id: 'c2', col: 12, row: 13 }, { id: 'c3', col: 20, row: 13, size: 2 }],
      buttons: [{ id: 'b1', col: 15, row: 13 }],
    }
  )
);
assert.deepEqual(validateLevelDefinition(boxSim.level), []);
run(boxSim, right, idle, 90);
assert.ok(boxSim.boxes[0].y === 14 * TILE_SIZE && Math.floor(boxSim.boxes[0].x / TILE_SIZE) === 9, 'La caja cae en el hueco de una columna y lo tapa');
run(boxSim, right, idle, 30);
assert.ok(boxSim.players[0].x > 9 * TILE_SIZE && boxSim.players[0].y === 14 * TILE_SIZE - boxSim.players[0].h, 'Se pasa por encima de la caja que tapa el hueco');
while (boxSim.boxes[1].x < 15 * TILE_SIZE) run(boxSim, right, idle, 1);
run(boxSim, left, idle, 40);
assert.equal(boxSim.buttonPressed.b1, true, 'Una caja mantiene pulsado un botón');
Object.assign(boxSim.players[0], { x: 19 * TILE_SIZE - 10, y: 13 * TILE_SIZE });
const heavyX = boxSim.boxes[2].x;
run(boxSim, right, idle, 60);
assert.equal(boxSim.boxes[2].x, heavyX, 'Uno solo no mueve la caja grande');
Object.assign(boxSim.players[1], { x: 19 * TILE_SIZE - 14, y: 13 * TILE_SIZE });
run(boxSim, right, right, 60);
assert.ok(boxSim.boxes[2].x > heavyX + 60, 'Entre los dos sí');
Object.assign(boxSim.players[1], { x: boxSim.boxes[2].x + 10, y: boxSim.boxes[2].y - boxSim.players[1].h, vy: 0 });
run(boxSim, idle, idle, 5);
assert.ok(boxSim.players[1].grounded && boxSim.players[1].y + boxSim.players[1].h === boxSim.boxes[2].y, 'Encima de una caja se está de pie');

const lift = new PhysicsSim(toyLevel({ 13: floorRow({ 29: 'G' }) }, { spawns: { p1: { col: 4, row: 13 }, p2: { col: 5, row: 11 } }, boxes: [{ id: 'c1', col: 5, row: 13 }] }));
run(lift, idle, idle, 30);
const before = lift.players[1].x - lift.boxes[0].x;
run(lift, right, idle, 60);
assert.ok(lift.boxes[0].x > 7 * TILE_SIZE && Math.abs(lift.players[1].x - lift.boxes[0].x - before) < 0.01, 'Quien va subido en una caja viaja con ella');

const doorTiles = [{ col: 14, row: 11, w: 1, h: 3 }];
const objSim = new PhysicsSim(
  toyLevel(
    { 11: floorRow({ 14: '#' }), 12: floorRow({ 14: '#' }), 13: floorRow({ 14: '#', 29: 'G' }) },
    {
      spawns: { p1: { col: 3, row: 13 }, p2: { col: 11, row: 13 } },
      levers: [{ id: 'l1', col: 6, row: 13 }],
      keys: [{ id: 'k1', col: 8, row: 13, lock: { col: 14, row: 12, h: 2 } }],
      triggers: [
        { id: 'a', once: false, condition: { type: 'onLever', leverId: 'l1', right: true }, action: { type: 'setWind', vx: 0 } },
        { id: 'b', once: true, condition: { type: 'onKeyUsed', keyId: 'k1' }, action: { type: 'removeTiles', tiles: doorTiles } },
      ],
    }
  )
);
assert.deepEqual(validateLevelDefinition(objSim.level), []);
run(objSim, right, idle, 34);
assert.deepEqual([objSim.leverRight[0], objSim.trapBitmask & 1], [true, 1], 'La palanca se inclina hacia donde va el jugador');
run(objSim, left, idle, 20);
assert.deepEqual([objSim.leverRight[0], objSim.trapBitmask & 1], [false, 0], 'Y vuelve si se pasa en sentido contrario');
run(objSim, right, idle, 44);
assert.equal(objSim.keys[0], 1, 'La llave la lleva quien la toca');
const handOver = run(objSim, right, idle, 15).filter((e) => e.type === 'key');
assert.deepEqual([objSim.keys[0], handOver.length], [2, 1], 'Al tocarse, la llave cambia de manos una sola vez');
const twin = new PhysicsSim(objSim.level);
twin.importNetState(structuredClone(objSim.exportNetState()));
assert.deepEqual([twin.leverRight, twin.keys], [objSim.leverRight, objSim.keys], 'Los objetos viajan completos en el estado de red');
run(objSim, idle, right, 60);
assert.ok(objSim.keys[0] === 3 && objSim.derived.tiles[12][14] === '.', 'La llave abre su cerradura');

const colorSim = new PhysicsSim(toyLevel({ 13: floorRow({ 8: 'R', 29: 'G' }), 12: floorRow({ 8: 'R' }), 11: floorRow({ 8: 'R' }) }, {}));
run(colorSim, right, right, 60);
assert.ok(colorSim.players[0].x > 9 * TILE_SIZE, 'La barrera roja deja pasar a P1');
assert.equal(colorSim.players[1].x + colorSim.players[1].w, 8 * TILE_SIZE, 'Y detiene a P2');
console.log('✓ Cajas, palancas, llaves y barreras de color verificadas');

// 4. Verificar ProgressStore (bloqueo secuencial, 2 teléfonos Math.min(50, 30) y backup JSON)
const mem = new Map<string, string>();
const store = new ProgressStore(200, {
  getItem: (k) => mem.get(k) ?? null,
  setItem: (k, v) => { mem.set(k, v); },
});
const p1 = store.getActiveP1();
assert.equal(p1.unlockedLevel, 1);
assert.equal(store.isLevelUnlocked(2, p1.unlockedLevel), false, 'Nivel 2 debe estar bloqueado inicialmente');
store.recordLevelCompletion(p1.id, 3, 2);
assert.equal(store.getActiveP1().unlockedLevel, 1, 'Completar fuera de orden no debe saltarse niveles');
store.recordLevelCompletion(p1.id, 1, 4);
assert.equal(store.getActiveP1().unlockedLevel, 2, 'Tras completar 1 debe desbloquear 2');
store.recordLevelCompletion(p1.id, 2, 1);
assert.equal(store.getActiveP1().unlockedLevel, 4, 'Como 3 ya estaba hecho, ahora avanza hasta 4');

// Simular 2 teléfonos: A en nivel 50, B en nivel 30 -> ambos juegan desde 30 y avanzan a 31
const phoneA = new ProgressStore(200);
const phoneB = new ProgressStore(200);
for (let lvl = 1; lvl < 50; lvl++) phoneA.recordLevelCompletion(phoneA.getActiveP1().id, lvl, 1);
for (let lvl = 1; lvl < 30; lvl++) phoneB.recordLevelCompletion(phoneB.getActiveP1().id, lvl, 1);
assert.equal(phoneA.getActiveP1().unlockedLevel, 50);
assert.equal(phoneB.getActiveP1().unlockedLevel, 30);
const common = Math.min(phoneA.getActiveP1().unlockedLevel, phoneB.getActiveP1().unlockedLevel);
assert.equal(common, 30, 'Con A=50 y B=30 deben empezar en 30');
phoneA.recordLevelCompletion(phoneA.getActiveP1().id, 30, 2);
phoneB.recordLevelCompletion(phoneB.getActiveP1().id, 30, 2);
assert.equal(phoneA.getActiveP1().unlockedLevel, 50, 'A mantiene su progreso 50');
assert.equal(phoneB.getActiveP1().unlockedLevel, 31, 'B avanza localmente a 31');

// Backup JSON roundtrip
const backup = store.exportBackupJson();
const restored = new ProgressStore(200);
const imp = restored.importBackupJson(backup);
assert.equal(imp.ok, true, 'Importación de backup JSON debe funcionar');
assert.equal(restored.getActiveP1().unlockedLevel, 4);
console.log('✓ ProgressStore secuencial, regla 2 móviles (50 vs 30 → 30) y backup JSON verificados');

// Estrellas y estadísticas por nivel
const starStore = new ProgressStore(200);
const me = () => starStore.getActiveP1();
const stars = (id: number, par: number) => Object.values(starStore.getStars(me(), id, par));
starStore.recordPlayed(me().id, 5, 31.26, 2);
assert.deepEqual(stars(5, 20), [false, false, false], 'Jugar sin terminar no da estrellas');
starStore.recordLevelCompletion(me().id, 5, 2, 20.01);
assert.deepEqual(stars(5, 20), [true, false, false], '20,01 s no cumple un objetivo de 20 s');
starStore.recordLevelCompletion(me().id, 5, 0, 25);
assert.deepEqual(stars(5, 20), [true, true, false]);
starStore.recordLevelCompletion(me().id, 5, 3, 20);
assert.deepEqual(stars(5, 20), [true, true, true], 'Cada estrella se puede ganar en un intento distinto');
assert.deepEqual(me().stats, { 5: { deaths: 2, timeS: 31.3, wins: 3 } });
const starBackup = new ProgressStore(200);
assert.equal(starBackup.importBackupJson(starStore.exportBackupJson()).ok, true);
assert.deepEqual(starBackup.getActiveP1(), me(), 'El backup conserva estrellas y estadísticas');
const oldBackup = { version: 2, activeP1Id: 'a', activeP2Id: '__same__', profiles: [{ id: 'a', name: 'Ana', completed: { 1: true }, bestDeaths: { 1: 0 } }] };
assert.equal(starBackup.importBackupJson(JSON.stringify(oldBackup)).ok, true);
assert.deepEqual(Object.values(starBackup.getStars(starBackup.getActiveP1(), 1, 20)), [true, true, false], 'El progreso de la v1.3.1 conserva sus estrellas');

// Nombre del jugador: se pide una sola vez y nunca toca el progreso
const nameDisk = new Map<string, string>();
const disk = { getItem: (k: string) => nameDisk.get(k) ?? null, setItem: (k: string, v: string) => void nameDisk.set(k, v) };
const fresh = new ProgressStore(200, disk);
assert.equal(fresh.needsName(), true, 'El primer arranque pide el nombre');
assert.equal(fresh.setPlayerName('   '), false, 'Un nombre vacío no vale');
assert.equal(fresh.needsName(), true);
assert.equal(fresh.setPlayerName('  Jugador 1 '), true);
assert.equal(new ProgressStore(200, disk).needsName(), false, 'Una vez elegido no se vuelve a pedir, aunque sea el genérico');
assert.equal(starBackup.needsName(), false, 'Quien ya tenía nombre no lo vuelve a escribir');
const generic = { id: 'p1', name: 'Jugador 1', completed: { 1: true, 2: true }, bestDeaths: { 1: 0 }, bestTimeS: { 1: 5 }, stats: { 1: { deaths: 3, timeS: 40, wins: 1 } } };
nameDisk.set('ldcoop_profiles_v1', JSON.stringify({ version: 2, activeP1Id: 'p1', activeP2Id: 'b', profiles: [generic, { ...generic, id: 'b', name: 'Berta' }] }));
const updated = new ProgressStore(200, disk);
assert.equal(updated.needsName(), true, 'Al actualizar con el nombre genérico se pide el nombre');
updated.setPlayerName('Mateo');
const reopened = new ProgressStore(200, disk);
assert.deepEqual(reopened.getActiveP1(), { ...generic, name: 'Mateo', unlockedLevel: 3 }, 'Poner nombre conserva progreso, récords y estadísticas');
assert.deepEqual(reopened.getProfiles().map((p) => p.name), ['Mateo', 'Berta'], 'El antiguo perfil de J2 no se pierde');
console.log('✓ Nombre del jugador en el primer arranque verificado');

const expectedPars = (JSON.parse(readFileSync(resolve(process.cwd(), 'scripts/level-solutions.json'), 'utf-8')) as Array<{ solutions: string[] }>).map((s) => parSeconds(s.solutions[0]));
assert.deepEqual(JSON.parse(readFileSync(resolve(process.cwd(), 'src/levels/par-times.json'), 'utf-8')), expectedPars, 'par-times.json no corresponde a los niveles: npm run generate-levels');
console.log('✓ Estrellas, tiempos objetivo y estadísticas por nivel verificados');

// 5. Verificar protocolo compacto extendido (S|...|tick, E|PRG|, E|PAU|, E|PIN|, P|PING)
const framer = new LineFramer();
simMech.players[0].x = 120.4;
simMech.trapBitmask = 5;
const netState = structuredClone(simMech.exportNetState());
netState.pendingDelays = { 1: 4 };
netState.jumpTicks = [3, 9];
netState.trapTicks = { 0: 12, 2: 400 };
netState.boxes = [{ x: 182.123, y: 390, vy: 0 }, { x: 40.5, y: 121.25, vy: 337.5 }];
netState.objectBits = (1 << 16) | (2 << 10) | (1 << 8) | 5;
const link = { serial: 9, run: 2, levelId: 42, ackSeq: 77, p1Input: { left: false, right: true, jump: false } };
const stream =
  encodeInput({ left: true, right: false, jump: true }) +
  encodeSnapshot(netState, link) +
  encodeLevelEvent(42) +
  encodeDieEvent(7, 1, 120.5, 300) +
  encodeWinEvent(754) +
  encodeResetEvent() +
  encodeProgressEvent(15, 'Mateo') +
  encodePauseEvent(true) +
  encodePingEvent(1, 2) +
  encodeHeartbeat('PING') +
  encodeHeartbeat('PONG') +
  encodeVersionEvent('1.4.0');
const lines = [...framer.push(stream.slice(0, 14)), ...framer.push(stream.slice(14))];
assert.equal(lines.length, 12);
const snap = parseMessage(lines[1]);
assert.ok(snap?.kind === 'snapshot' && snap.detail);
assert.deepEqual([snap.p1x, snap.trapBitmask, snap.tick], [120.4, 5, netState.tick]);
assert.deepEqual({ ...snap.detail, state: null }, { ...link, state: null });
assert.deepEqual(snap.detail.state.pendingDelays, { 1: 4 });
assert.deepEqual(snap.detail.state.jumpTicks, [3, 9]);
assert.deepEqual(snap.detail.state.trapTicks, { 0: 12, 2: 400 });
assert.deepEqual([snap.detail.state.boxes, snap.detail.state.objectBits], [netState.boxes, netState.objectBits]);
assert.ok(Math.abs(snap.detail.state.players[1].vx - netState.players[1].vx) < 0.01);
assert.equal(snap.detail.state.players[1].onIce, netState.players[1].onIce);
// Formato de la versión 1.3.0 y anteriores
const oldSnap = parseMessage('S|120.4,340.5,180.0,340.5|5|420');
assert.ok(oldSnap?.kind === 'snapshot' && oldSnap.detail === undefined && oldSnap.tick === 420);
const oldInput = parseMessage('I|1|0|1');
assert.ok(oldInput?.kind === 'input' && oldInput.history === undefined);
const newInput = parseMessage(encodeInput(link.p1Input, { firstSeq: 12, bits: [2, 6, 2] }));
assert.ok(newInput?.kind === 'input');
assert.deepEqual(newInput.history, { firstSeq: 12, bits: [2, 6, 2] });
assert.deepEqual(parseMessage(lines[3]), { kind: 'event', event: 'DIE', deaths: 7, who: { playerId: 1, x: 120.5, y: 300 } });
assert.deepEqual(parseMessage(lines[6]), { kind: 'event', event: 'PRG', unlockedLevel: 15, playerName: 'Mateo' });
assert.deepEqual(parseMessage(lines[7]), { kind: 'event', event: 'PAU', paused: true });
assert.deepEqual(parseMessage(lines[8]), { kind: 'event', event: 'PIN', playerId: 1, ping: 2 });
assert.deepEqual(parseMessage(lines[9]), { kind: 'heartbeat', phase: 'PING' });
assert.deepEqual(parseMessage(lines[10]), { kind: 'heartbeat', phase: 'PONG' });
assert.deepEqual(parseMessage(lines[4]), { kind: 'event', event: 'WIN', ticks: 754 });
assert.deepEqual(parseMessage('E|WIN'), { kind: 'event', event: 'WIN' }, 'La v1.3.1 no envía la duración');
assert.deepEqual(parseMessage(lines[11]), { kind: 'event', event: 'VER', version: '1.4.0' });
console.log('✓ Protocolo compacto (estado completo, historial de inputs, PRG, PAU, PIN, heartbeat) verificado');

// 6. Verificar SemVer
assert.equal(compareSemVer('1.1.0', '1.0.0'), 1);
assert.equal(isNewerVersion('v1.1.0', '1.0.0'), true);
assert.equal(isNewerVersion('v1.0.0', '1.1.0'), false);
console.log('✓ Comparador SemVer verificado');
