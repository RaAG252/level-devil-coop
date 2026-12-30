/** Medidas de parecido entre niveles, usadas al elegirlos y al verificarlos. */
import { GRID_COLS, GRID_ROWS, type LevelDefinition, type TileRect } from '../../src/levels/LevelSchema.ts';

/** Celdas que deben cambiar, como mínimo, entre dos niveles cualesquiera (también en espejo). */
export const MIN_DIFFERENT_TILES = 50;
/** Las 5 salas de una serie juegan a parecerse: el truco está en que la trampa ya no es la misma. */
export const MIN_DIFFERENT_TILES_IN_DOOR = 40;

export function sameDoor(a: number, b: number): boolean {
  return Math.floor((a - 1) / 5) === Math.floor((b - 1) / 5);
}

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
  const sizes = (rects: TileRect[] = []) => rects.map((q) => `${q.w ?? 1}x${q.h ?? 1}`).join('+');
  const parts = l.triggers.map((t) => {
    const a = t.action;
    let tiles = '';
    if (a.type === 'setTiles') tiles = [a.open, a.solid, a.spikes, a.bounce].map(sizes).join('/');
    else if ('tiles' in a) tiles = sizes(a.tiles);
    return `${t.condition.type}>${t.action.type}${tiles}`;
  });
  const movers = (l.movingEntities ?? []).map((m) => `${m.kind}${Math.abs(m.toCol - m.fromCol)}/${Math.abs(m.toRow - m.fromRow)}`);
  const lasers = (l.lasers ?? []).map((m) => `${m.orientation}${m.length}`);
  const objects = [
    ...(l.boxes ?? []).map((b) => `caja${b.size ?? 1}`),
    ...(l.levers ?? []).map(() => 'palanca'),
    ...(l.keys ?? []).map(() => 'llave'),
  ];
  return [...parts, ...movers, ...lasers, ...objects].join(',');
}
