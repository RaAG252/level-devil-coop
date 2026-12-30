/** Comprueba los 200 niveles: se pueden terminar, son distintos, suben de dificultad y no se pasan sin pensar. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { FIXED_DT, PhysicsSim } from '../src/engine/PhysicsSim.ts';
import { validateLevelDefinition, type LevelDefinition } from '../src/levels/LevelSchema.ts';
import { THEMES } from '../src/levels/Themes.ts';
import { DOOR_LIST } from './levelgen/doors.ts';
import { APART, COOP_LAYOUTS, CORRIDORS, PARTS } from './levelgen/layouts.ts';
import { MAX_LUCKY_RATE } from './levelgen/naive.ts';
import { MIN_DIFFERENT_TILES, MIN_DIFFERENT_TILES_IN_DOOR, sameDoor, tileDistance, trapSignature } from './levelgen/similarity.ts';
import { decodeRecording, replayWins } from './levelgen/solver.ts';

const idle = { left: false, right: false, jump: false };

function loadBundle(file: string): LevelDefinition[] {
  return JSON.parse(readFileSync(resolve(process.cwd(), 'src/levels', file), 'utf-8')) as LevelDefinition[];
}

// 1. Validar los 200 niveles (5 temáticas x 40) y seguridad en spawn (30 ticks sin morir)
const bundleFiles = [
  'theme1_dungeon.json',
  'theme2_factory.json',
  'theme3_ice.json',
  'theme4_gravity.json',
  'theme5_inferno.json',
];
const allLevels = bundleFiles.flatMap(loadBundle);
assert.equal(allLevels.length, 200, `Se esperaban 200 niveles, encontrados ${allLevels.length}`);

for (const theme of THEMES) {
  const inTheme = allLevels.filter((l) => l.themeId === theme.id);
  if (inTheme.length === 0) continue; // Anunciada como «Próximamente»
  assert.equal(inTheme.length, 40, `Temática ${theme.id} debe tener 40 niveles, tiene ${inTheme.length}`);
}

for (let i = 0; i < allLevels.length; i++) {
  const lvl = allLevels[i];
  assert.equal(lvl.id, i + 1, `ID desordenado: esperado ${i + 1}, recibido ${lvl.id}`);
  const errs = validateLevelDefinition(lvl);
  assert.deepEqual(errs, [], `Errores en ${lvl.name}: ${errs.join('; ')}`);

  if (lvl.id <= 3) {
    assert.ok(typeof lvl.subtitle === 'string' && lvl.subtitle.length > 0, `Nivel tutorial ${lvl.id} debe tener subtitle.`);
  } else {
    assert.equal(lvl.subtitle, undefined, `Nivel ${lvl.id} NO debe tener subtitle (solo tutorial 1–3).`);
  }

  const sim = new PhysicsSim(lvl);
  for (let t = 0; t < 30; t++) {
    const evs = sim.step(idle, idle, FIXED_DT);
    const died = evs.some((e) => e.type === 'death');
    assert.equal(died, false, `Nivel ${lvl.id} (${lvl.name}) muere solo en spawn en tick ${t}!`);
  }
}
console.log('✓ 200 niveles válidos, seguros en spawn (30 ticks) y cero spoilers tras tutorial 1–3');

// 2. Todos los niveles se pueden terminar: se reproduce una partida ganadora con la física real.
// Si cambias un nivel o la física, regenera las soluciones con `npm run generate-levels`.
interface SolutionEntry {
  id: number;
  layout: string;
  parts: string[];
  difficulty: number;
  seconds: number;
  solutions: string[];
}
const solutionList = JSON.parse(readFileSync(resolve(process.cwd(), 'scripts/level-solutions.json'), 'utf-8')) as SolutionEntry[];
const solutionById = new Map(solutionList.map((s) => [s.id, s]));
let bothRoles = 0;
for (const lvl of allLevels) {
  const entry = solutionById.get(lvl.id);
  assert.ok(entry && entry.solutions.length > 0, `Nivel ${lvl.id} no tiene partida ganadora grabada.`);
  entry.solutions.forEach((sol, i) => {
    assert.ok(replayWins(lvl, decodeRecording(sol)), `Nivel ${lvl.id} (${lvl.name}): la solución ${i + 1} ya no lo termina.`);
  });
  if (entry.solutions.length === 2) bothRoles++;
  else assert.ok(APART.has(entry.layout), `Nivel ${lvl.id}: falta la solución con los papeles cambiados.`);
}
console.log(`✓ 200 niveles superables sin morir (${bothRoles} también con los papeles de P1 y P2 cambiados)`);

// 3. Todos distintos: ni mapas repetidos, ni espejos, ni casi copias, ni la misma serie de trampas.
let closest = Infinity;
const signatures = new Map<string, number>();
for (let i = 0; i < allLevels.length; i++) {
  if (i >= 3) {
    const sig = trapSignature(allLevels[i]);
    assert.equal(signatures.get(sig), undefined, `Niveles ${signatures.get(sig)} y ${i + 1} tienen las mismas trampas.`);
    signatures.set(sig, i + 1);
  }
  for (let j = 0; j < i; j++) {
    const d = tileDistance(allLevels[i].grid, allLevels[j].grid);
    const min = sameDoor(i + 1, j + 1) ? MIN_DIFFERENT_TILES_IN_DOOR : MIN_DIFFERENT_TILES;
    assert.ok(d >= min || i < 3, `Niveles ${j + 1} y ${i + 1} se parecen demasiado (${d} celdas distintas).`);
    closest = Math.min(closest, d);
  }
}
assert.equal(new Set(allLevels.map((l) => l.name.replace(/^\d+\. /, ''))).size, 200, 'Hay nombres repetidos.');
console.log(`✓ 200 niveles distintos (la pareja más parecida difiere en ${closest} celdas, contando espejos)`);

// 3b. Variedad: ninguna pieza se repite demasiado, los pasillos no dominan y hacen falta los dos jugadores.
const MAX_ROOMS_PER_PART = 14;
const MAX_CORRIDORS = 120;
const MIN_COOP_ROOMS = 110;
const rooms = DOOR_LIST.flatMap((d) => d.rooms.map((r) => ({ series: d.name, room: r })));
const uses = new Map<string, number>();
for (const { room } of rooms) for (const g of room?.gags ?? []) uses.set(g, (uses.get(g) ?? 0) + 1);
for (const [part, n] of uses) assert.ok(n <= MAX_ROOMS_PER_PART, `«${part}» sale en ${n} salas (máximo ${MAX_ROOMS_PER_PART}).`);
const made = rooms.flatMap(({ room }) => (room ? [room] : []));
const corridors = made.filter((r) => CORRIDORS.has(r.layout)).length;
assert.ok(corridors <= MAX_CORRIDORS, `Demasiados pasillos: ${corridors} de ${made.length}.`);
const coop = made.filter((r) => r.rope || COOP_LAYOUTS.has(r.layout) || r.gags.some((g) => PARTS.get(g)?.coop)).length;
assert.ok(coop >= MIN_COOP_ROOMS, `Solo ${coop} salas necesitan a los dos.`);
for (let i = 3; i < rooms.length; i++) {
  const three = rooms.slice(i - 2, i + 1).map((r) => r.room?.layout);
  assert.ok(CORRIDORS.has(three[0] ?? '') || new Set(three).size > 1, `Los niveles ${i - 1}–${i + 1} repiten recorrido: ${three[0]}.`);
  assert.equal(solutionById.get(i + 1)!.layout.split('+')[0], rooms[i].room!.layout, `El nivel ${i + 1} no es el de la lista: hay que regenerar.`);
}
console.log(`✓ Variedad: ${coop} salas para dos, ${corridors} pasillos de ${made.length}, y ninguna pieza en más de ${Math.max(...uses.values())} salas`);

// 4. La dificultad sube: media por bloques de 20 niveles, siempre mayor que dos bloques antes.
const blocks = Array.from({ length: 10 }, (_, b) => {
  const own = solutionList.filter((s) => s.id > b * 20 && s.id <= (b + 1) * 20);
  return own.reduce((sum, s) => sum + s.difficulty, 0) / own.length;
});
for (let b = 2; b < blocks.length; b++) {
  assert.ok(blocks[b] > blocks[b - 2], `La dificultad no sube en el bloque ${b + 1}: ${blocks.map((x) => x.toFixed(1)).join(' ')}`);
}
console.log(`✓ Dificultad creciente por bloques de 20: ${blocks.map((x) => x.toFixed(1)).join(' → ')}`);

// 5. Ninguno se pasa sin pensar: ni corriendo ni dando saltos hacia la puerta, con 36 costumbres distintas.
interface Ease {
  id: number;
  naive: number;
  lucky: number;
}
const threads = Math.min(8, availableParallelism());
const measured = await Promise.all(
  Array.from({ length: threads }, (_, k) =>
    new Promise<Ease[]>((done, fail) => {
      const own = allLevels.filter((l) => l.id > 3 && l.id % threads === k);
      const out: Ease[] = [];
      const worker = new Worker(new URL('./levelgen/naive-worker.ts', import.meta.url), { workerData: own });
      worker.on('message', (m: Ease) => out.push(m));
      worker.on('error', fail);
      worker.on('exit', () => (out.length === own.length ? done(out) : fail(new Error('No se han medido todos los niveles.'))));
    })
  )
);
const ease = measured.flat().sort((a, b) => a.id - b.id);
assert.equal(ease.length, 197);
const tooEasy = ease.filter((e) => e.naive > 0).map((e) => e.id);
assert.deepEqual(tooEasy, [], `Basta con correr o saltar para pasarse los niveles ${tooEasy.join(', ')}`);
const tooLucky = ease.filter((e) => e.lucky > MAX_LUCKY_RATE).map((e) => e.id);
assert.deepEqual(tooLucky, [], `Saltando a lo loco salen con facilidad los niveles ${tooLucky.join(', ')}`);
console.log('✓ Ningún nivel tras el tutorial se pasa solo corriendo o saltando, ni con facilidad saltando a lo loco');
