/**
 * Genera los 200 niveles: `npm run generate-levels` (unos minutos, siempre el mismo resultado).
 *   1. Tutorial 1–3 hecho a mano (levelgen/tutorial.ts).
 *   2. Candidatos por temática, cada uno resuelto con la física real (levelgen/candidate.ts).
 *   3. Selección de los más distintos con dificultad creciente (levelgen/select.ts).
 * Escribe src/levels/theme*.json y scripts/level-solutions.json, que `npm run verify` reproduce.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { validateLevelDefinition, type LevelDefinition } from '../src/levels/LevelSchema.ts';
import type { Candidate, CandidateSpec } from './levelgen/candidate.ts';
import { NAMES } from './levelgen/names.ts';
import { PER_THEME, THEME_ORDER, candidateSpecs, selectLevels } from './levelgen/select.ts';
import { parSeconds } from './levelgen/par.ts';
import { encodeRecording, executionRisk, solve } from './levelgen/solver.ts';
import { TUTORIAL_PLANS, buildTutorialLevels } from './levelgen/tutorial.ts';

export interface SolutionEntry {
  id: number;
  /** Tipo de recorrido y obstáculos, para poder revisar la variedad de un vistazo. */
  layout: string;
  parts: string[];
  difficulty: number;
  seconds: number;
  solutions: string[];
}

function runPool(specs: CandidateSpec[]): Promise<Candidate[]> {
  return new Promise((done, fail) => {
    const results: Array<Candidate | null> = new Array(specs.length).fill(null);
    let next = 0;
    let finished = 0;
    const workers = Array.from({ length: Math.min(8, availableParallelism()) }, () => {
      const w = new Worker(new URL('./levelgen/worker.ts', import.meta.url));
      const feed = () => {
        if (next < specs.length) w.postMessage({ i: next, spec: specs[next++] });
      };
      w.on('message', (m: { i: number; candidate: Candidate | null }) => {
        results[m.i] = m.candidate;
        if (++finished % 200 === 0) console.log(`  ${finished}/${specs.length} candidatos`);
        if (finished === specs.length) {
          workers.forEach((x) => void x.terminate());
          done(results.filter((c): c is Candidate => c !== null));
        } else feed();
      });
      w.on('error', fail);
      feed();
      return w;
    });
  });
}

const specs = candidateSpecs();
const cacheFile = process.env.LEVEL_POOL_CACHE;
let pool: Candidate[];
if (cacheFile && existsSync(cacheFile)) {
  pool = JSON.parse(readFileSync(cacheFile, 'utf-8')) as Candidate[];
} else {
  pool = await runPool(specs);
  if (cacheFile) writeFileSync(cacheFile, JSON.stringify(pool));
}
console.log(`✓ ${pool.length} de ${specs.length} candidatos se pueden terminar`);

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

selectLevels(pool).forEach((c, i) => {
  const id = i + 4;
  levels.push({ ...c.def, id, name: `${id}. ${NAMES[i]}` });
  solutions.push({
    id,
    layout: c.spec.layout,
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
