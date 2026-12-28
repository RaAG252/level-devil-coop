/** Construye un candidato, demuestra que se puede terminar y mide lo difícil que es. */
import { validateLevelDefinition, type LevelDefinition } from '../../src/levels/LevelSchema.ts';
import type { ThemeId } from '../../src/levels/Themes.ts';
import { buildLevel, type LayoutKey } from './layouts.ts';
import { OBSTACLES } from './obstacles.ts';
import { encodeRecording, executionRisk, solve, surpriseDeaths } from './solver.ts';

export interface CandidateSpec {
  seed: number;
  themeId: ThemeId;
  t: number;
  layout: LayoutKey;
  featured: string | null;
}

export interface Candidate {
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
}

export function makeCandidate(spec: CandidateSpec): Candidate | null {
  const featured = OBSTACLES.find((o) => o.key === spec.featured) ?? null;
  const built = buildLevel(0, spec.themeId, spec.seed, spec.t, spec.layout, featured);
  if (built.parts.length < 3) return null;
  const def = built.level.toDefinition('');
  if (validateLevelDefinition(def).length > 0 || def.triggers.length > 30) return null;
  const a = solve(def, built.level.plan);
  if (!('recording' in a)) return null;
  const solutions = [encodeRecording(a.recording)];
  if (built.symmetric) {
    const b = solve(def, built.level.plan, true);
    if (!('recording' in b)) return null;
    solutions.push(encodeRecording(b.recording));
  }
  const surprises = surpriseDeaths(def, built.level.plan);
  if (surprises === null) return null;
  const risk = executionRisk(def, a.recording);
  return {
    spec,
    def,
    parts: built.parts,
    solutions,
    seconds: a.recording.length / 60,
    risk,
    surprises,
    difficulty: risk + surprises,
  };
}
