/**
 * Genera los 200 niveles: `npm run generate-levels` (unos 3 minutos, siempre el mismo resultado).
 *   1. Tutorial 1–3 hecho a mano (levelgen/tutorial.ts).
 *   2. Varias versiones de cada sala de levelgen/doors.ts, resueltas con la física real; se
 *      descartan las que se pasan corriendo o saltando sin pensar (levelgen/candidate.ts).
 *   3. De cada sala, la versión más distinta y más cercana a la dificultad buscada (levelgen/select.ts).
 * Escribe src/levels/theme*.json y scripts/level-solutions.json, que `npm run verify` reproduce.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { validateLevelDefinition, type LevelDefinition } from '../src/levels/LevelSchema.ts';
import type { Candidate } from './levelgen/candidate.ts';
import { NAMES } from './levelgen/names.ts';
import { selectLevels } from './levelgen/select.ts';
import { PER_THEME, THEME_ORDER } from './levelgen/themes.ts';
import { parSeconds } from './levelgen/par.ts';
import { encodeRecording, executionRisk, solve } from './levelgen/solver.ts';
import { TUTORIAL_PLANS, buildTutorialLevels } from './levelgen/tutorial.ts';

export interface SolutionEntry {
  id: number;
  /** Tipo de recorrido y engaños, para poder revisar la variedad de un vistazo. */
  layout: string;
  parts: string[];
  difficulty: number;
  seconds: number;
  solutions: string[];
}

/** Versiones que se buscan de cada sala, y cuántas se prueban como mucho. */
const WANT = 4;
const TRIES = 60;

function runPool(ids: number[], from: (id: number) => number): Promise<Map<number, Candidate[]>> {
  return new Promise((done, fail) => {
    const results = new Map<number, Candidate[]>();
    const queue = ids.slice();
    const workers = Array.from({ length: Math.min(8, availableParallelism()) }, () => {
      const w = new Worker(new URL('./levelgen/worker.ts', import.meta.url));
      const feed = () => {
        const id = queue.shift();
        if (id !== undefined) w.postMessage({ id, from: from(id), want: WANT, tries: TRIES });
      };
      w.on('message', (m: { id: number; good: Candidate[]; reasons: string[] }) => {
        if (m.good.length === 0 && from(m.id) === 0) fail(new Error(`Nivel ${m.id}: ninguna versión vale. ${[...new Set(m.reasons)].join(' | ')}`));
        results.set(m.id, m.good);
        if (results.size % 40 === 0) console.log(`  ${results.size}/${ids.length} salas`);
        if (results.size === ids.length) {
          workers.forEach((x) => void x.terminate());
          done(results);
        } else feed();
      });
      w.on('error', fail);
      feed();
      return w;
    });
  });
}

const cacheFile = process.env.LEVEL_POOL_CACHE;
let pool: Map<number, Candidate[]>;
if (cacheFile && existsSync(cacheFile)) {
  pool = new Map(JSON.parse(readFileSync(cacheFile, 'utf-8')) as Array<[number, Candidate[]]>);
} else {
  pool = await runPool(Array.from({ length: 197 }, (_, i) => i + 4), () => 0);
  if (cacheFile) writeFileSync(cacheFile, JSON.stringify([...pool]));
}

const levels: LevelDefinition[] = [];
const solutions: SolutionEntry[] = [];
buildTutorialLevels().forEach((def, i) => {
  const found: string[] = [];
  let risk = 0;
  let seconds = 0;
  for (const swap of [false, true]) {
    const r = solve(def, TUTORIAL_PLANS[i], swap);
    if (!('recording' in r)) throw new Error(`El tutorial ${def.id} no se puede terminar (paso ${r.failedAt}).`);
    found.push(encodeRecording(r.recording));
    risk = executionRisk(def, r.recording);
    seconds = r.recording.length / 60;
  }
  levels.push(def);
  solutions.push({ id: def.id, layout: 'tutorial', parts: [], difficulty: round(risk), seconds: round(seconds), solutions: found });
});

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

// Si dos niveles se parecen, se construyen más versiones de los dos y se vuelve a elegir.
const nextVersion = (id: number) => Math.max(...pool.get(id)!.map((c) => c.k)) + 1;
let picked = selectLevels(pool, levels.slice());
for (let round = 1; picked.alike.length > 0; round++) {
  console.log(`  demasiado parecidos: ${picked.alike.join(', ')}`);
  if (round > 20) throw new Error('No hay manera de que todos los niveles sean distintos.');
  for (const [id, more] of await runPool(picked.alike, nextVersion)) pool.set(id, [...pool.get(id)!, ...more]);
  if (cacheFile) writeFileSync(cacheFile, JSON.stringify([...pool]));
  picked = selectLevels(pool, levels.slice());
}
picked.chosen.forEach((c, i) => {
  const id = c.spec.id;
  levels.push({ ...c.def, id, name: `${id}. ${NAMES[i]}` });
  solutions.push({
    id,
    layout: `${c.spec.room.layout}${c.spec.room.rope ? '+cuerda' : ''}`,
    parts: c.parts,
    difficulty: round(c.difficulty),
    seconds: round(c.seconds),
    solutions: c.solutions,
  });
});

const files = ['theme1_dungeon.json', 'theme2_factory.json', 'theme3_ice.json', 'theme4_gravity.json', 'theme5_inferno.json'];
THEME_ORDER.forEach((themeId, k) => {
  const own = levels.slice(k * PER_THEME, (k + 1) * PER_THEME);
  for (const l of own) {
    const errs = validateLevelDefinition(l);
    if (l.themeId !== themeId) errs.push(`Nivel ${l.id}: temática ${l.themeId}`);
    if (errs.length > 0) throw new Error(errs.join('\n'));
  }
  writeFileSync(resolve('src/levels', files[k]), JSON.stringify(own, null, 2) + '\n');
  console.log(`✓ ${files[k]}: ${own.length} niveles`);
});
writeFileSync('scripts/level-solutions.json', `[\n${solutions.map((s) => JSON.stringify(s)).join(',\n')}\n]\n`);
writeFileSync('src/levels/par-times.json', `${JSON.stringify(solutions.map((s) => parSeconds(s.solutions[0])))}\n`);
