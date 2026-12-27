import level1 from './level1.json';
import level2 from './level2.json';
import level3 from './level3.json';
import level4 from './level4.json';
import level5 from './level5.json';
import type { LevelDefinition } from './LevelSchema.ts';

export const LEVELS: readonly LevelDefinition[] = [
  level1 as LevelDefinition,
  level2 as LevelDefinition,
  level3 as LevelDefinition,
  level4 as LevelDefinition,
  level5 as LevelDefinition,
];

export function getLevelById(id: number): LevelDefinition {
  return LEVELS.find((l) => l.id === id) ?? LEVELS[0];
}
