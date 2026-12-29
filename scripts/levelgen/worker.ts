import { parentPort } from 'node:worker_threads';
import { makeCandidate, type Candidate } from './candidate.ts';
import { roomSpec } from './select.ts';

/** Construye versiones de una sala hasta tener `want` que se puedan terminar y engañen. */
parentPort!.on('message', (m: { id: number; from: number; want: number; tries: number }) => {
  const good: Candidate[] = [];
  const reasons: string[] = [];
  for (let k = m.from; k < m.from + m.tries && good.length < m.want; k++) {
    const c = makeCandidate(roomSpec(m.id, k));
    if (typeof c === 'string') reasons.push(c);
    else good.push({ ...c, k });
  }
  parentPort!.postMessage({ id: m.id, good, reasons });
});
