/**
 * Piezas que se resuelven hablando: las que exigen a los dos y las que tienen algo que manejar
 * (cajas, palancas, llaves). Mismas reglas que en `obstacles.ts`: ocupan `w` columnas, con suelo
 * firme antes y después. `coop`: uno solo no puede cruzarla.
 */
import type { TileRect } from '../../src/levels/LevelSchema.ts';
import type { Lane } from './builder.ts';
import type { Obstacle } from './obstacles.ts';

type Color = 'R' | 'A';
/** A quién deja pasar cada barrera. */
const passes = (ch: Color): 0 | 1 => (ch === 'R' ? 0 : 1);
const pressed = (buttonId: string) => ({ type: 'onButtonPress' as const, buttonId });
const open = (...tiles: TileRect[]) => ({ type: 'removeTiles' as const, tiles });
const solid = (...tiles: TileRect[]) => ({ type: 'spawnTiles' as const, tiles });
const spikes = (...tiles: TileRect[]) => ({ type: 'spawnSpikes' as const, dir: 'up' as const, tiles });
/** Pared de suelo a techo; devuelve sus celdas. */
function wall(s: Lane, dx: number, w = 1): TileRect {
  s.fill(dx, 1, w, s.head, '#');
  return s.rect(dx, 1, w, s.head);
}

/** Suelo que solo aguanta a uno: tiene que cruzar con el otro encima. */
function carryBridge(s: Lane, ch: Color): { w: number; plan: true } {
  const rider = passes(ch);
  const carrier = (1 - rider) as 0 | 1;
  const w = s.rng.int(6, 7);
  s.pit(1, w);
  s.fill(1, 0, w, 1, ch);
  s.go(carrier, 0, 1, 1, 2, { fixed: true });
  s.go(rider, 0, 1, 2, 1, { fixed: true });
  s.go(carrier, w + 1, 1, 1, 2, { fixed: true, carry: true });
  // A la llegada, un pincho para quien baje corriendo
  s.zone(w, 1, 1, 1, spikes(s.rect(w + 3, 1)), s.lerp(20, 8));
  return { w: w + 5, plan: true };
}

/** Dos paredes, una de cada color: el primero abre al segundo, y el segundo saca al primero. */
function colorGate(s: Lane, ch: Color): { w: number; plan: true } {
  const first = passes(ch);
  const near = s.rect(4, 1, 1, s.head);
  const far = s.rect(9, 1, 1, s.head);
  s.fill(4, 1, 1, s.head, ch);
  s.fill(9, 1, 1, s.head, ch === 'R' ? 'A' : 'R');
  const a = s.button(6);
  const b = s.button(11);
  s.L.trig(pressed(a), open(near), 0, false);
  s.L.trig(pressed(b), open(near, far));
  s.L.trig(pressed(b), s.shift([[7, 2]]), s.lerp(26, 12));
  s.go(first, 6, 1, 1, 2, { fixed: true });
  s.go((1 - first) as 0 | 1, 11, 1, 1, 2, { fixed: true });
  return { w: 13, plan: true };
}

export const TEAMWORK: Obstacle[] = [
  // ───────── Uno depende del otro ─────────
  { key: 'puente-rojo', deep: 3, coop: true, build: (s) => carryBridge(s, 'R') },
  { key: 'puente-azul', deep: 3, coop: true, build: (s) => carryBridge(s, 'A') },
  { key: 'barrera-roja', coop: true, build: (s) => colorGate(s, 'R') },
  { key: 'barrera-azul', coop: true, build: (s) => colorGate(s, 'A') },
  // El botón que abre quema: el que espera no puede esperar mucho.
  { key: 'boton-caliente', coop: true, build: (s) => {
      const gate = wall(s, 4);
      const a = s.button(1);
      const b = s.button(9);
      s.L.trig(pressed(a), open(gate), 0, false);
      s.L.trig(pressed(b), open(gate));
      s.pit(6, 2);
      s.L.trig(pressed(a), spikes(s.rect(1, 1)), s.lerp(230, 175), false);
      s.go(1, 1);
      s.go(0, 9);
      return { w: 11, plan: true };
  } },
  // Dos puertas y una palanca: con una abierta, la otra está cerrada.
  { key: 'esclusa', coop: true, build: (s) => {
      const first = wall(s, 4);
      const second = wall(s, 8);
      const lever = s.lever(1);
      const bit = s.L.trig(lever.ahead, open(first), 0, false);
      s.L.trig(lever.back, open(second), 0, false);
      s.zone(6, 1, 1, 3, spikes(s.rect(5, 1, 3)), s.lerp(260, 190));
      const b = s.button(10);
      s.L.trig(pressed(b), open(first, second, s.rect(5, 1, 3)));
      s.go(1, 1, 1, 1, 2, { until: { bit, on: true } });
      s.go(0, 5, 3);
      s.go(1, 0, 2, 1, 2, { until: { bit, on: false } });
      s.go(0, 10);
      return { w: 12, plan: true };
  } },
  // Uno sostiene el puente del otro, y luego al revés.
  { key: 'cadena-de-relevos', coop: true, build: (s) => {
      const near = s.rect(3, 0, 5);
      const far = s.rect(10, 0, 5);
      const a = s.button(1);
      s.pit(3, 5);
      const b = s.button(8);
      s.pit(10, 5);
      const c = s.button(16);
      s.L.trig(pressed(a), solid(near), 0, false);
      s.L.trig(pressed(b), solid(near, far), 0, false);
      s.L.trig(pressed(c), solid(far));
      s.L.trig(pressed(c), spikes(s.rect(15, 1)), s.lerp(16, 6));
      s.go(1, 1);
      s.go(0, 8);
      s.go(1, 9);
      s.go(1, 16);
      return { w: 18, plan: true };
  } },
  // El puente sale si saltan los dos a la vez, y no dura mucho.
  { key: 'salto-a-la-vez', coop: true, build: (s) => {
      s.pit(3, 6);
      // Quien sigue saltando por el puente se clava en el techo.
      if (s.head > 3) s.fill(3, 4, 7, s.head - 3, '#');
      s.spikes(4, 3, 5, 'v');
      const plate = s.rect(0, 1, 3, 4);
      const bit = s.L.trig({ type: 'onJumpCount', count: 2, simultaneousWindowTicks: s.lerp(24, 16), rect: plate }, solid(s.rect(3, 0, 6)));
      s.zone(6, 1, 1, 4, open(s.rect(3, 0, 3)), s.lerp(40, 20));
      s.both(0, 3);
      s.go(2, 0, 3, 1, 4, { until: { bit, on: true } });
      return { w: 10, plan: true };
  } },
  { key: 'totem', coop: true, build: (s) => {
      const gate = wall(s, 4);
      s.L.trig({ type: 'onPlayersStacked', rect: s.rect(1, 1, 2, 3) }, open(gate));
      s.zone(5, 1, 1, 3, s.shift([[6, 2]]), s.lerp(10, 3));
      s.go(1, 1, 2);
      s.go(0, 1, 2, 2, 1);
      return { w: 9, plan: true };
  } },
  // La puerta solo está abierta mientras vayan uno encima del otro.
  { key: 'totem-andante', coop: true, build: (s) => {
      const gate = wall(s, 4, 2);
      s.L.trig({ type: 'onPlayersStacked', rect: s.rect(2, 1, 6, 3) }, open(gate), 0, false);
      s.zone(6, 1, 1, 1, spikes(s.rect(9, 1)), s.lerp(24, 10));
      s.go(1, 2);
      s.go(0, 2, 1, 2, 1);
      s.go(1, 7, 1, 1, 2, { carry: true });
      return { w: 11, plan: true };
  } },
  // ───────── Cajas ─────────
  // El botón está en un hueco: hace falta algo que pese.
  { key: 'caja-al-boton', deep: 2, build: (s) => {
      const n = s.rng.int(5, 6);
      const box = s.box(2);
      const b = s.button(n, 0);
      const gate = wall(s, n + 2);
      s.L.trig(pressed(b), open(gate), 0, false);
      s.L.trig(pressed(b), spikes(s.rect(n - 1, 1)), s.lerp(26, 12));
      s.zone(n + 3, 1, 1, 3, spikes(s.rect(n + 4, 1)), s.lerp(8, 2));
      s.go(0, n, 1, 0, 1, { box });
      return { w: n + 6, plan: true };
  } },
  { key: 'caja-escalon', head: 6, build: (s) => {
      const x = s.rng.int(6, 7);
      const box = s.box(2);
      s.fill(x, 1, 2, 3, '#');
      s.zone(x, 4, 1, 2, spikes(s.rect(x + 1, 4)), s.lerp(18, 8));
      s.zone(x + 2, 1, 1, 2, s.shift([[x + 3, 2]]), s.lerp(12, 4));
      s.go(0, x - 1, 1, 1, 1, { box });
      return { w: x + 6, plan: true };
  } },
  { key: 'caja-puente', deep: 2, build: (s) => {
      const box = s.box(2);
      s.fill(5, 0, 5, 1, '^');
      s.zone(6, 1, 1, 4, spikes(s.rect(11, 1)), s.lerp(14, 6), { who: 'both' });
      s.go(0, 5, 1, 0, 1, { box });
      return { w: 13, plan: true };
  } },
  // Ni la caja ni los hombros bastan por separado.
  { key: 'caja-y-hombros', head: 6, coop: true, build: (s) => {
      const x = s.rng.int(6, 7);
      const box = s.box(2);
      s.fill(x, 1, 2, 4, '#');
      const b = s.button(x, 5);
      s.L.trig(pressed(b), solid(s.rect(x - 2, 1, 1, 2)), 10);
      s.go(0, x - 1, 1, 1, 1, { box });
      s.go(1, x - 1, 1, 2, 1);
      s.go(0, x - 1, 1, 3, 1);
      s.go(0, x, 2, 5);
      return { w: x + 3, plan: true };
  } },
  { key: 'cajon-entre-dos', head: 6, coop: true, build: (s) => {
      const x = s.rng.int(7, 8);
      const box = s.box(2, 1, 2);
      s.fill(x, 1, 2, 4, '#');
      s.zone(x + 1, 5, 1, 2, spikes(s.rect(x + 3, 1)), 2);
      s.go(2, x - 2, 2, 1, 2, { box });
      return { w: x + 5, plan: true };
  } },
  { key: 'cajon-puente', deep: 3, coop: true, build: (s) => {
      const box = s.box(2, 1, 2);
      s.fill(5, -1, 6, 2, '.');
      s.fill(5, -1, 6, 1, '^');
      s.go(2, 5, 2, -1, 2, { box });
      return { w: 12, plan: true };
  } },
  // ───────── Palancas ─────────
  // Abre la puerta, sí. Y el suelo.
  { key: 'palanca-mentirosa', coop: true, build: (s) => {
      const lever = s.lever(1);
      const gate = wall(s, 11);
      const bit = s.L.trig(lever.ahead, s.shift([[3, 6]]), 0, false);
      s.L.trig(lever.ahead, open(gate), 0, false);
      const b = s.button(13);
      s.L.trig(pressed(b), open(gate));
      s.L.trig(pressed(b), s.shift([], [[3, 6]]));
      s.go(0, 9, 2);
      s.go(1, 1, 1, 1, 2, { until: { bit, on: true } });
      s.go(0, 13);
      return { w: 15, plan: true };
  } },
  // Hay que volver a dejarla como estaba.
  { key: 'palanca-de-vuelta', build: (s) => {
      const lever = s.lever(4);
      const gate = wall(s, 7);
      const bit = s.L.trig(lever.ahead, spikes(s.rect(5, 1)), s.lerp(10, 4), false);
      s.zone(5, 1, 2, 3, open(gate), 6);
      s.pit(2, 1);
      s.L.trig(lever.ahead, solid(gate), 0, false);
      s.go(0, 5, 2);
      s.go(0, 3, 2, 1, 2, { until: { bit, on: false } });
      return { w: 9, plan: true };
  } },
  // ───────── Llaves ─────────
  { key: 'llave-y-cerradura', build: (s) => {
      s.fill(4, 1, 1, 1, '#');
      const key = s.key(4, 2, s.rect(10, 1, 1, 2), open(wall(s, 10)));
      s.zone(4, 2, 1, 2, s.shift([[5, 3]]), s.lerp(16, 6));
      s.go(0, 4, 1, 2, 1, { until: { key: key.index, at: [1, 2, 3] } });
      s.go(0, 9, 1, 1, 2, { until: { bit: key.bit, on: true } });
      return { w: 12, plan: true };
  } },
  // Hace falta subirse al compañero para cogerla.
  { key: 'llave-en-alto', head: 5, coop: true, build: (s) => {
      const key = s.key(2, 5, s.rect(8, 1, 1, 2), open(wall(s, 8)));
      s.trapPit(5, 2, [4, 1, 1, 3], s.lerp(12, 4));
      s.go(1, 2);
      s.go(0, 2, 1, 2, 1);
      s.go(0, 1, 3, 1, 6, { until: { key: key.index, at: [1, 2, 3] } });
      s.go(0, 7, 1, 1, 2, { until: { bit: key.bit, on: true } });
      return { w: 10, plan: true };
  } },
  // Uno la alcanza y el otro llega a la cerradura: hay que dársela.
  { key: 'de-mano-en-mano', head: 6, coop: true, build: (s) => {
      const [low, high]: [Color, Color] = s.rng.chance(0.5) ? ['R', 'A'] : ['A', 'R'];
      s.fill(3, 1, 1, 1, '#');
      s.fill(4, 3, 6, 1, '#');
      s.fill(5, 1, 1, 2, low);
      s.fill(5, 4, 1, s.head - 3, high);
      const key = s.key(8, 1, s.rect(10, 4, 1, 2), open(wall(s, 10)));
      if (s.t > 0.4) s.zone(8, 1, 1, 2, spikes(s.rect(6, 1)), 12);
      const [finder, opener] = [passes(low), passes(high)];
      const place = (who: 0 | 1) => (who + 1) as 1 | 2;
      s.go(opener, 0, 1, 1, 2, { fixed: true });
      s.go(finder, 8, 1, 1, 2, { fixed: true, until: { key: key.index, at: [place(finder)] } });
      s.go(finder, 0, 2, 1, 2, { fixed: true, until: { key: key.index, at: [place(opener)] } });
      s.go(opener, 9, 1, 4, 2, { fixed: true, until: { bit: key.bit, on: true } });
      return { w: 12, plan: true };
  } },
];
