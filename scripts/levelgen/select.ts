/** Qué versión de cada sala acaba en el juego. */
import type { Candidate, CandidateSpec } from './candidate.ts';
import { DOOR_LIST } from './doors.ts';
import { MAX_LUCKY_RATE, luckyRate } from './naive.ts';
import { MIN_DIFFERENT_TILES, MIN_DIFFERENT_TILES_IN_DOOR, sameDoor, tileDistance, trapSignature } from './similarity.ts';
import { PER_THEME, THEME_ORDER } from './themes.ts';

const ROOMS = DOOR_LIST.flatMap((d) => d.rooms);

/** Versión `k` de la sala del nivel `id`. */
export function roomSpec(id: number, k: number): CandidateSpec {
  const room = ROOMS[id - 1];
  if (!room) throw new Error(`El nivel ${id} se hace a mano.`);
  return {
    id,
    seed: id * 1009 + k * 7,
    themeId: THEME_ORDER[Math.floor((id - 1) / PER_THEME)],
    t: Math.min(1, 0.05 + (id / 200) * 0.95),
    room,
  };
}

/** Dificultad buscada en cada nivel: sube siempre, con un respiro al estrenar temática y serie. */
export function targetDifficulty(id: number): number {
  const inTheme = ((id - 1) % PER_THEME) / (PER_THEME - 1);
  const inDoor = ((id - 1) % 5) / 4 - 0.5;
  return 2.5 + 6.5 * (id / 200) + inDoor - (id > PER_THEME ? Math.max(0, 1 - inTheme * 4) : 0);
}

/** Demasiado parecidos para salir los dos en el juego. */
function clash(a: Candidate['def'], b: Candidate['def']): boolean {
  const min = sameDoor(a.id, b.id) ? MIN_DIFFERENT_TILES_IN_DOOR : MIN_DIFFERENT_TILES;
  return tileDistance(a.grid, b.grid) < min || trapSignature(a) === trapSignature(b);
}

const luckyMemo = new Map<Candidate, boolean>();

/** Sale con facilidad saltando a lo loco. */
function lucky(c: Candidate): boolean {
  const known = luckyMemo.get(c) ?? luckyRate(c.def) > MAX_LUCKY_RATE;
  luckyMemo.set(c, known);
  return known;
}

/**
 * `pool[id]`: versiones válidas de cada nivel. Empieza por la que más se acerca a la curva de
 * dificultad y va cambiando las que chocan con otras. `alike`: las que no ha podido separar.
 */
export function selectLevels(pool: ReadonlyMap<number, Candidate[]>, fixed: Candidate['def'][]): { chosen: Candidate[]; alike: number[] } {
  const ids = [...pool.keys()].sort((a, b) => a - b);
  const options = new Map(
    ids.map((id) => {
      const off = (c: Candidate) => Math.abs(c.difficulty - targetDifficulty(id));
      const all = pool.get(id)!.filter((c) => fixed.every((d) => !clash(c.def, d)) && !lucky(c));
      if (all.length === 0) throw new Error(`Ninguna versión del nivel ${id} vale: se parecen al tutorial o salen saltando a lo loco.`);
      return [id, all.sort((a, b) => off(a) - off(b))];
    })
  );
  const chosen = new Map(ids.map((id) => [id, options.get(id)![0]]));
  const memo = new Map<Candidate, Map<Candidate, boolean>>();
  const clashes = (a: Candidate, b: Candidate): boolean => {
    const row = memo.get(a) ?? memo.set(a, new Map()).get(a)!;
    if (!row.has(b)) row.set(b, clash(a.def, b.def));
    return row.get(b)!;
  };
  /** Cuánto pesa cada choque: sube mientras no se resuelve, para no quedarse dando vueltas. */
  const weight = new Map<string, number>();
  const pair = (a: number, b: number) => (a < b ? `${a}/${b}` : `${b}/${a}`);
  const cost = (id: number, c: Candidate) =>
    ids.reduce((sum, o) => (o !== id && clashes(c, chosen.get(o)!) ? sum + (weight.get(pair(id, o)) ?? 1) : sum), 0);

  let alike: number[] = ids;
  let result = chosen;
  for (let round = 0; round < 1500 && alike.length > 0; round++) {
    const bad = ids.filter((id) => cost(id, chosen.get(id)!) > 0);
    if (bad.length < alike.length) [alike, result] = [bad, new Map(chosen)];
    for (const id of bad) {
      let best = chosen.get(id)!;
      let bestCost = cost(id, best);
      for (const c of options.get(id)!) {
        const k = cost(id, c);
        if (k < bestCost) [best, bestCost] = [c, k];
      }
      chosen.set(id, best);
    }
    for (const a of bad)
      for (const b of bad)
        if (a < b && clashes(chosen.get(a)!, chosen.get(b)!)) weight.set(pair(a, b), (weight.get(pair(a, b)) ?? 1) + 1);
  }
  return { chosen: ids.map((id) => result.get(id)!), alike };
}
