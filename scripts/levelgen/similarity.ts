/** Medidas de parecido entre niveles, usadas al elegirlos y al verificarlos. */
import { GRID_COLS, GRID_ROWS, type LevelDefinition } from '../../src/levels/LevelSchema.ts';

/** Celdas que deben cambiar, como mínimo, entre dos niveles cualesquiera (también en espejo). */
export const MIN_DIFFERENT_TILES = 60;

const MIRROR: Record<string, string> = { '<': '>', '>': '<' };

export function mirrorGrid(grid: string[]): string[] {
  return grid.map((r) => [...r].reverse().map((ch) => MIRROR[ch] ?? ch).join(''));
}

function countDiff(a: string[], b: string[]): number {
  let n = 0;
  for (let r = 0; r < GRID_ROWS; r++) for (let c = 0; c < GRID_COLS; c++) if (a[r][c] !== b[r][c]) n++;
  return n;
}

/** Celdas distintas entre dos mapas, contando como iguales los que son espejo uno del otro. */
export function tileDistance(a: string[], b: string[]): number {
  return Math.min(countDiff(a, b), countDiff(a, mirrorGrid(b)));
}

/** Firma de trampas: qué pasa, con qué condición y en qué orden, sin posiciones absolutas ni espejo. */
export function trapSignature(l: LevelDefinition): string {
  const parts = l.triggers.map((t) => {
    const tiles = 'tiles' in t.action ? t.action.tiles.map((q) => `${q.w ?? 1}x${q.h ?? 1}`).join('+') : '';
    return `${t.condition.type}>${t.action.type}${tiles}`;
  });
  const movers = (l.movingEntities ?? []).map((m) => `${m.kind}${Math.abs(m.toCol - m.fromCol)}/${Math.abs(m.toRow - m.fromRow)}`);
  const lasers = (l.lasers ?? []).map((m) => `${m.orientation}${m.length}`);
  return [...parts, ...movers, ...lasers].join(',');
}

export function jaccard(a: readonly string[], b: readonly string[]): number {
  const A = new Set(a);
  const B = new Set(b);
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter || 1);
}
