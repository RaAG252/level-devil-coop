/** Construye un candidato, demuestra que se puede terminar y mide lo difícil y lo tramposo que es. */
import { validateLevelDefinition, type LevelDefinition } from '../../src/levels/LevelSchema.ts';
import type { ThemeId } from '../../src/levels/Themes.ts';
import { buildLevel, type RoomSpec } from './layouts.ts';
import { MAX_LUCKY_RATE, luckyRate, naiveWins } from './naive.ts';
import { encodeRecording, executionRisk, solve, surpriseDeaths } from './solver.ts';

export interface CandidateSpec {
  id: number;
  seed: number;
  themeId: ThemeId;
  t: number;
  room: RoomSpec;
}

export interface Candidate {
  /** Número de versión dentro de su sala. */
  k: number;
  spec: CandidateSpec;
  def: LevelDefinition;
  parts: string[];
  /** Grabaciones que terminan el nivel: papeles normales y, si procede, cambiados. */
  solutions: string[];
  seconds: number;
  risk: number;
  surprises: number;
  /** Muertes esperadas: por ejecución más por trampas aún no vistas. */
  difficulty: number;
  /** Qué parte de los que saltan a lo loco lo terminan. */
  lucky: number;
}

/** Devuelve el candidato o el motivo por el que no vale. */
export function makeCandidate(spec: CandidateSpec): Candidate | string {
  const built = buildLevel(spec.id, spec.themeId, spec.seed, spec.t, spec.room);
  if (!built) return 'no cabe';
  const def = built.level.toDefinition('');
  const errors = validateLevelDefinition(def);
  if (errors.length > 0) return errors[0].replace(/\d+/g, '#');
  const naive = naiveWins(def);
  if (naive > 0) return 'basta con correr o saltar';
  const a = solve(def, built.level.plan);
  if (!('recording' in a)) return `sin solución en el paso ${a.failedAt}/${built.level.plan.length} (${built.parts.join(' ')})`;
  const solutions = [encodeRecording(a.recording)];
  if (built.symmetric) {
    const b = solve(def, built.level.plan, true);
    if (!('recording' in b)) return `sin solución con papeles cambiados, paso ${b.failedAt}/${built.level.plan.length} (${built.parts.join(' ')})`;
    solutions.push(encodeRecording(b.recording));
  }
  const surprises = surpriseDeaths(def, built.level.plan);
  if (surprises === null) return 'el aprendiz se atasca';
  if (surprises === 0) return 'no engaña';
  const lucky = luckyRate(def);
  if (lucky > MAX_LUCKY_RATE) return 'sale saltando a lo loco';
  const risk = executionRisk(def, a.recording);
  return {
    k: 0,
    spec,
    def,
    parts: built.parts,
    solutions,
    seconds: a.recording.length / 60,
    risk,
    surprises,
    difficulty: risk + surprises,
    lucky,
  };
}
