/** Qué candidatos se prueban en cada temática y cuáles acaban en el juego. */
import type { ThemeId } from '../../src/levels/Themes.ts';
import { Rng } from './builder.ts';
import type { Candidate, CandidateSpec } from './candidate.ts';
import type { LayoutKey } from './layouts.ts';
import { OBSTACLES } from './obstacles.ts';
import { MIN_DIFFERENT_TILES, jaccard, tileDistance, trapSignature } from './similarity.ts';

export const THEME_ORDER: ThemeId[] = ['dungeon', 'factory', 'ice', 'gravity', 'inferno'];
export const PER_THEME = 40;
const POOL_PER_THEME = 600;

/** Peso de cada recorrido al principio y al final del juego: de lo corto a lo largo. */
const LAYOUTS: Array<[LayoutKey, number, number]> = [
  ['llano', 7, 0],
  ['recado', 4, 1.5],
  ['saltos', 5, 1.5],
  ['baja2', 5, 3],
  ['sube2', 5, 3],
  ['caminos-separados', 3, 4],
  ['recado-y-subida', 1.5, 5],
  ['saltos-ida-y-vuelta', 1.5, 4],
  ['torre', 0, 5],
  ['baja3', 0.5, 4],
  ['sube3', 0, 5],
  ['caracol-dentro', 0, 4],
  ['caracol-fuera', 0, 4],
  ['rodeo-alto', 0, 4],
  ['rodeo-bajo', 0, 4],
];

export function candidateSpecs(): CandidateSpec[] {
  const out: CandidateSpec[] = [];
  THEME_ORDER.forEach((themeId, k) => {
    const rng = new Rng(20261228 + k * 7919);
    for (let i = 0; i < POOL_PER_THEME; i++) {
      const p = (i + 0.5) / POOL_PER_THEME;
      const t = Math.min(1, 0.04 + 0.17 * k + 0.28 * p);
      const weights = LAYOUTS.map(([key, a, b]) => [key, a + (b - a) * Math.min(1, t * 1.25)] as const);
      let r = rng.next() * weights.reduce((s, w) => s + w[1], 0);
      const layout = (weights.find((w) => (r -= w[1]) <= 0) ?? weights[weights.length - 1])[0];
      const pool = OBSTACLES.filter((o) => o.themes.includes(themeId) && (o.from ?? 0) <= t);
      out.push({ seed: 1000003 * (k + 1) + i * 101, themeId, t, layout, featured: pool[i % pool.length].key });
    }
  });
  return out;
}

/** Dificultad buscada en cada nivel: sube siempre, con un respiro al estrenar temática. */
export function targetDifficulty(id: number): number {
  const g = (id - 4) / 196;
  const inTheme = ((id - 1) % PER_THEME) / (PER_THEME - 1);
  const breather = id > PER_THEME ? 1.0 * Math.max(0, 1 - inTheme * 4) : 0;
  return 1.3 + 7.7 * g - breather;
}

/** Recorridos de plataformas sueltas: se distinguen por el mapa, no por la lista de obstáculos. */
const OPEN_LAYOUTS = new Set<LayoutKey>(['saltos', 'saltos-ida-y-vuelta', 'torre']);

export function selectLevels(pool: Candidate[]): Candidate[] {
  const byId = new Map<number, Candidate>();
  const usage = new Map<string, number>();
  for (let k = 0; k < THEME_ORDER.length; k++) {
    const own = pool.filter((c) => c.spec.themeId === THEME_ORDER[k]);
    // De difícil a fácil: los difíciles escasean y así no faltan al final de cada temática.
    for (let id = (k + 1) * PER_THEME; id > Math.max(3, k * PER_THEME); id--) {
      const want = targetDifficulty(id);
      let best: Candidate | null = null;
      let bestCost = Infinity;
      const chosen = [...byId.values()];
      for (const c of own) {
        if (chosen.includes(c)) continue;
        let cost = Math.abs(c.difficulty - want) * 2;
        for (const gap of [-3, -2, -1, 1, 2, 3]) {
          const q = byId.get(id + gap);
          if (!q) continue;
          if (q.spec.layout === c.spec.layout) cost += Math.abs(gap) === 1 ? 6 : 2.5;
          cost += jaccard(q.parts, c.parts) * 6;
        }
        for (const p of [...c.parts, c.spec.layout]) cost += (usage.get(p) ?? 0) * 0.03;
        if (OPEN_LAYOUTS.has(c.spec.layout)) cost += (usage.get(c.spec.layout) ?? 0) * 0.15;
        if (cost >= bestCost) continue;
        const clash = chosen.some((q) => {
          const same = q.spec.layout === c.spec.layout;
          const partsLimit = same ? (OPEN_LAYOUTS.has(c.spec.layout) ? 1.1 : 0.45) : 0.6;
          return (
            jaccard(q.parts, c.parts) > partsLimit ||
            trapSignature(q.def) === trapSignature(c.def) ||
            tileDistance(q.def.grid, c.def.grid) < MIN_DIFFERENT_TILES
          );
        });
        if (clash) continue;
        best = c;
        bestCost = cost;
      }
      if (!best) throw new Error(`Sin candidatos suficientemente distintos para el nivel ${id}: amplía POOL_PER_THEME.`);
      byId.set(id, best);
      for (const p of [...best.parts, best.spec.layout]) usage.set(p, (usage.get(p) ?? 0) + 1);
    }
  }
  return Array.from({ length: 197 }, (_, i) => byId.get(i + 4)!);
}
