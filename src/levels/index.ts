import parTimes from './par-times.json';
import theme1 from './theme1_dungeon.json';
import theme2 from './theme2_factory.json';
import theme3 from './theme3_ice.json';
import theme4 from './theme4_gravity.json';
import theme5 from './theme5_inferno.json';
import type { LevelDefinition } from './LevelSchema.ts';
import type { ThemeId } from './Themes.ts';

export const LEVELS: readonly LevelDefinition[] = [
  ...(theme1 as LevelDefinition[]),
  ...(theme2 as LevelDefinition[]),
  ...(theme3 as LevelDefinition[]),
  ...(theme4 as LevelDefinition[]),
  ...(theme5 as LevelDefinition[]),
];

export const TOTAL_LEVELS = LEVELS.length;

export function getLevelById(id: number): LevelDefinition {
  return LEVELS.find((l) => l.id === id) ?? LEVELS[0];
}

/** Tiempo objetivo, en segundos, de la estrella de rapidez. */
export function getParSeconds(levelId: number): number {
  return parTimes[levelId - 1] ?? 0;
}

export function getLevelsByTheme(themeId: ThemeId): LevelDefinition[] {
  return LEVELS.filter((l) => l.themeId === themeId);
}
