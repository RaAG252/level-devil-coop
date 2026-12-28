import { parentPort } from 'node:worker_threads';
import { makeCandidate, type CandidateSpec } from './candidate.ts';

parentPort!.on('message', (m: { i: number; spec: CandidateSpec }) => {
  parentPort!.postMessage({ i: m.i, candidate: makeCandidate(m.spec) });
});
