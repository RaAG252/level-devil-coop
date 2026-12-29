/**
 * Jugadores ingenuos: corren hacia la puerta sin pensar, casi siempre saltando. Si alguno termina
 * un nivel, ese nivel no engaña a nadie: basta con saltar para pasárselo.
 */
import { FIXED_DT, PhysicsSim } from '../../src/engine/PhysicsSim.ts';
import type { InputState } from '../../src/input/InputTypes.ts';
import { TILE_SIZE, type LevelDefinition } from '../../src/levels/LevelSchema.ts';

/** [ticks pulsando salto, ticks sin pulsarlo, retraso del segundo jugador, sentido fijo o hacia la puerta] */
type Habit = [press: number, rest: number, lag: number, aim: 'puerta' | 'rebote'];

const HABITS: Habit[] = [];
for (const [press, rest] of [[0, 1], [20, 3], [10, 3], [4, 14], [14, 14], [20, 25]]) {
  for (const lag of [0, 25, 70]) for (const aim of ['puerta', 'rebote'] as const) HABITS.push([press, rest, lag, aim]);
}

/** ¿Termina el nivel, a la primera y sin morir, alguien con estas costumbres? */
function habitWins(level: LevelDefinition, [first, second]: [Habit, Habit], phase = 0, seconds = 25): boolean {
  const sim = new PhysicsSim(level);
  const dir = [0, 0];
  const stuck = [0, 0];
  for (let t = 0; t < seconds * 60 && sim.phase === 'playing'; t++) {
    const inputs = sim.players.map((p, i): InputState => {
      const [press, rest, lag, aim] = i === 0 ? first : second;
      const time = t - 15 - i * lag;
      const gx = (sim.derived.goal.col + 0.5) * TILE_SIZE;
      const dx = gx - (p.x + p.w / 2);
      if (dir[i] === 0) dir[i] = Math.sign(dx) || 1;
      if (aim === 'puerta') dir[i] = Math.abs(dx) < 8 ? 0 : Math.sign(dx);
      else if (p.inGoal) return { left: false, right: false, jump: false };
      else if (Math.abs(p.vx) < 1 && time > 5 && ++stuck[i] > 12) {
        dir[i] = -dir[i];
        stuck[i] = 0;
      }
      if (time < 0) return { left: false, right: false, jump: false };
      return { left: dir[i] < 0, right: dir[i] > 0, jump: press > 0 && (time + phase) % (press + rest) < press };
    });
    sim.step(inputs[0], inputs[1], FIXED_DT);
  }
  return sim.phase === 'won';
}

/** Cuántas de las costumbres ingenuas terminan el nivel a la primera, sin morir. */
export function naiveWins(level: LevelDefinition): number {
  return HABITS.filter((h) => habitWins(level, [h, h])).length;
}

/** Más suerte que esta, y quien salta a lo loco acaba pasando el nivel en unos pocos intentos. */
export const MAX_LUCKY_RATE = 0.05;

/** Qué parte de `tries` jugadores que saltan a ritmos al azar termina el nivel. Siempre da lo mismo. */
export function luckyRate(level: LevelDefinition, tries = 300): number {
  let seed = level.id * 7 + 1;
  const pick = (from: number, count: number): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return from + Math.floor((seed / 0x80000000) * count);
  };
  let wins = 0;
  for (let k = 0; k < tries; k++) {
    const aim = k % 2 === 0 ? 'puerta' : 'rebote';
    const lag = pick(0, 120);
    const habit = (): Habit => [pick(2, 28), pick(1, 40), lag, aim];
    const first = habit();
    const second = pick(0, 2) === 0 ? first : habit();
    if (habitWins(level, [first, second], pick(0, 30))) wins++;
  }
  return wins / tries;
}
