import { parentPort, workerData } from 'node:worker_threads';
import type { LevelDefinition } from '../../src/levels/LevelSchema.ts';
import { luckyRate, naiveWins } from './naive.ts';

for (const level of workerData as LevelDefinition[]) {
  parentPort!.postMessage({ id: level.id, naive: naiveWins(level), lucky: luckyRate(level) });
}
