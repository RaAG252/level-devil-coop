import { decodeRecording } from './solver.ts';

/**
 * Tiempo objetivo de la estrella de rapidez. La solución guardada la juega un programa que no duda:
 * se da a las personas un 60 % más y tres segundos de margen.
 */
export function parSeconds(solution: string): number {
  return Math.ceil((decodeRecording(solution).length / 60) * 1.6 + 3);
}
