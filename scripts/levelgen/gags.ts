/**
 * Engaños al estilo Level Devil: a la vista hay un suelo cualquiera y la trampa salta al hacer lo
 * que cualquiera haría. Mismas reglas que en `obstacles.ts`: ocupan `w` columnas, con suelo firme
 * antes y después, y se cruzan de uno en uno (o los dos a la vez, con `go(2, ...)`).
 */
import type { TriggerAction } from '../../src/levels/LevelSchema.ts';
import type { Lane } from './builder.ts';
import type { Obstacle } from './obstacles.ts';

/** Baja el techo hasta dejar `y` filas de aire en las columnas del engaño. */
function lowRoof(s: Lane, dx: number, w: number, y: number): number {
  const h = Math.min(s.head, y);
  if (s.head > h) s.fill(dx, h + 1, w, s.head - h, '#');
  return h;
}

/** Cambia las normas del juego en un tramo y las devuelve a la normalidad cuando pasan los dos. */
function withRules(s: Lane, w: number, rules: Omit<Extract<TriggerAction, { type: 'setRules' }>, 'type'>): { w: number; plan: true } {
  s.zone(0, 1, 1, s.head, { type: 'setRules', ...rules });
  s.zone(w - 2, 1, 2, s.head, { type: 'setRules' }, 0, { who: 'both' });
  s.both(w - 2, 2);
  return { w, plan: true };
}

export const GAGS: Obstacle[] = [
  // ───────── Hoyos con vida propia ─────────
  // Al saltarlo, el hoyo se va justo adonde ibas a caer.
  { key: 'hoyo-que-corre', build: (s) => {
      s.pit(2, 2);
      s.zone(2, 2, 1, 3, s.shift([[4, 3]], [[2, 2]]), s.lerp(6, 1));
      return 9;
  } },
  // El hoyo se cierra al acercarte y se abre más allá.
  { key: 'hoyo-timido', build: (s) => {
      s.pit(3, 2);
      s.zone(1, 1, 1, 3, s.shift([], [[3, 2]]));
      s.zone(3, 1, 1, 3, s.shift([[4, 3]]), s.lerp(5, 1));
      return 9;
  } },
  // Un hoyo que te persigue: no te pares.
  { key: 'hoyo-perseguidor', build: (s) => {
      const n = s.rng.int(5, 6);
      const step = s.lerp(12, 10);
      for (let k = 0; k <= n; k++) {
        s.zone(2, 1, 1, 3, s.shift(k < n ? [[1 + k, 1]] : [], k > 0 ? [[k, 1]] : []), s.lerp(14, 9) + k * step);
      }
      s.zone(3, 1, 1, 3, { type: 'spawnSpikes', dir: 'up', tiles: [s.rect(n + 2, 1)] }, 6);
      return n + 4;
  } },
  // Viene de frente: hay que saltarlo a tiempo.
  { key: 'hoyo-de-frente', build: (s) => {
      const n = 6;
      const step = s.lerp(13, 9);
      for (let k = 0; k <= n; k++) {
        s.zone(1, 1, 1, 3, s.shift(k < n ? [[7 - k, 3]] : [], k > 0 ? [[(k < n ? 10 : 8) - k, k < n ? 1 : 3]] : []), 2 + k * step);
      }
      return 11;
  } },
  // Aparece un puente muy amable.
  { key: 'puente-amable', build: (s) => {
      s.pit(2, 3);
      s.zone(0, 1, 2, 3, s.shift([], [[2, 3]]));
      s.zone(3, 1, 1, 2, s.shift([[2, 3]]), s.lerp(8, 2));
      return 7;
  } },
  // Un foso imposible: solo hay suelo si te atreves a saltar.
  { key: 'acto-de-fe', build: (s) => {
      s.pit(1, 6);
      s.zone(1, 1, 2, 4, { type: 'spawnTiles', tiles: [s.rect(3, 0, 2)] }, 6);
      return 8;
  } },
  { key: 'acto-de-poca-fe', build: (s) => {
      s.pit(1, 6);
      s.zone(1, 1, 2, 4, { type: 'spawnTiles', tiles: [s.rect(3, 0, 2)] }, 6);
      s.zone(3, 1, 2, 2, { type: 'spawnSpikes', dir: 'up', tiles: [s.rect(7, 1)] }, 1);
      return 10;
  } },
  // El suelo solo odia a uno de los dos.
  { key: 'solo-rojo', build: (s) => {
      s.zone(1, 1, 1, 3, s.shift([[2, 2]]), s.lerp(10, 3), { who: 'p1' });
      return 5;
  } },
  { key: 'solo-azul', build: (s) => {
      s.zone(1, 1, 1, 3, s.shift([[2, 2]]), s.lerp(10, 3), { who: 'p2' });
      return 5;
  } },
  { key: 'rojo-y-azul', build: (s) => {
      s.zone(1, 1, 1, 3, { type: 'spawnSpikes', dir: 'up', tiles: [s.rect(2, 1)] }, s.lerp(5, 1), { who: 'p1' });
      s.zone(5, 1, 1, 3, s.shift([[6, 2]]), s.lerp(10, 3), { who: 'p2' });
      return 9;
  } },
  // Pasa el primero y no ocurre nada; el suelo espera al segundo.
  { key: 'el-ultimo-paga', build: (s) => {
      s.zone(6, 1, 1, 3, s.shift([[2, 2]]), 0);
      s.zone(5, 1, 1, 4, { type: 'spawnSpikes', dir: 'up', tiles: [s.rect(5, 1)] }, 70);
      return 8;
  } },
  // ───────── Pinchos con mala idea ─────────
  { key: 'pincho-corredizo', build: (s) => {
      s.launch('spikes', [2, 2, 2, 3], 1, [3, 1], [5, 1], [1, 1], s.lerp(16, 9), { dir: 'up' });
      return 8;
  } },
  { key: 'pincho-perseguidor', build: (s) => {
      const n = s.rng.int(6, 8);
      s.launch('spikes', [2, 1, 1, 3], 2, [0, 1], [n, 1], [1, 1], Math.round(n * 9.2 * (1.3 - 0.2 * s.t)), { dir: 'up', hidden: true });
      return n + 2;
  } },
  { key: 'pincho-embestida', build: (s) => {
      s.launch('spikes', [2, 1, 1, 3], 1, [8, 1], [1, 1], [1, 1], s.lerp(46, 30), { dir: 'up' });
      return 10;
  } },
  { key: 'pincho-vergonzoso', build: (s) => {
      s.fill(3, 1, 1, 1, '^');
      s.zone(1, 1, 1, 3, { type: 'setTiles', open: [s.rect(3, 1)] });
      s.zone(3, 1, 1, 3, { type: 'spawnSpikes', dir: 'up', tiles: [s.rect(5, 1, s.t > 0.4 ? 2 : 1)] }, s.lerp(5, 1));
      return 8;
  } },
  // Demasiados pinchos para saltarlos: se apartan si vas hacia ellos.
  { key: 'pinchos-cobardes', build: (s) => {
      const w = s.rng.int(5, 6);
      s.fill(2, 1, w, 1, '^');
      s.zone(1, 1, w + 1, 2, { type: 'setTiles', open: [s.rect(2, 1, w)] }, 0, { once: false });
      return w + 3;
  } },
  { key: 'pinchos-rencorosos', build: (s) => {
      s.fill(2, 1, 6, 1, '^');
      s.zone(1, 1, 1, 2, { type: 'setTiles', open: [s.rect(2, 1, 6)] });
      s.zone(4, 1, 1, 3, { type: 'setTiles', spikes: [s.rect(6, 1)] }, 1);
      return 9;
  } },
  // El pincho se esconde si andas; si saltas, el techo te espera.
  { key: 'no-saltes', build: (s) => {
      lowRoof(s, 1, 6, 3);
      s.fill(3, 1, 1, 1, '^');
      s.zone(2, 1, 1, 1, { type: 'setTiles', open: [s.rect(3, 1)] });
      s.zone(1, 2, 5, 1, { type: 'spawnSpikes', dir: 'down', tiles: [s.rect(1, 3, 5)] }, s.lerp(5, 1));
      return 7;
  } },
  { key: 'bloque-invisible', head: 3, build: (s) => {
      s.pit(2, 2);
      s.zone(2, 2, 1, 3, { type: 'spawnTiles', tiles: [s.rect(3, 2, 1, 3)] });
      s.zone(2, 2, 1, 3, { type: 'removeTiles', tiles: [s.rect(3, 2, 1, 3)] }, 45);
      return 6;
  } },
  // ───────── Techos ─────────
  { key: 'techo-pesado', head: 3, build: (s) => {
      const y = lowRoof(s, 2, 4, 5);
      s.launch('crusher', [1, 1, 1, 3], s.lerp(6, 1), [2, y + 1], [2, 1], [3, 1], s.lerp(80, 56), { motion: 'strike' });
      return 6;
  } },
  { key: 'techo-impaciente', head: 3, build: (s) => {
      const y = lowRoof(s, 2, 7, 5);
      s.launch('crusher', [1, 1, 1, 3], 1, [2, y + 1], [2, 1], [2, 1], s.lerp(70, 50), { motion: 'strike' });
      s.launch('crusher', [4, 1, 1, 3], s.lerp(5, 1), [5, y + 1], [5, 1], [3, 1], s.lerp(80, 56), { motion: 'strike' });
      return 9;
  } },
  { key: 'techo-tonto', head: 3, build: (s) => {
      // Cae delante, sin peligro; el malo es el segundo.
      const y = lowRoof(s, 4, 4, 5);
      s.launch('crusher', [1, 1, 1, 3], 0, [6, y + 1], [6, 1], [2, 1], 60, { motion: 'strike' });
      s.launch('crusher', [3, 1, 1, 3], s.lerp(4, 1), [4, y + 1], [4, 1], [2, 1], s.lerp(70, 54), { motion: 'strike' });
      return 9;
  } },
  // ───────── Los dos a la vez ─────────
  { key: 'muro-de-pinchos', coop: true, build: (s) => {
      const n = s.rng.int(9, 11);
      const h = lowRoof(s, 1, n + 3, 5);
      s.launch('spikes', [1, 1, 2, h], 1, [-3, 1], [n, 1], [1, h], Math.round((n + 3) * 9.2 * (1.22 - 0.14 * s.t)), { dir: 'ahead', hidden: true });
      const pit = s.rng.int(5, 6);
      s.pit(pit, s.t > 0.5 ? 2 : 1);
      s.go(2, n + 2, 3);
      return { w: n + 5, plan: true };
  } },
  { key: 'suelo-que-huye', coop: true, build: (s) => {
      const n = 10;
      const step = s.lerp(13, 10);
      for (let k = 0; k < 5; k++) s.zone(3, 1, 1, 4, s.shift([[1 + k * 2, 2]], k > 1 ? [[k * 2 - 3, 2]] : []), s.lerp(14, 6) + k * step * 2);
      s.zone(n + 1, 1, 3, 4, s.shift([], [[1, n]]), 60, { who: 'both' });
      s.go(2, n + 1, 3);
      return { w: n + 4, plan: true };
  } },
  { key: 'boton-traidor', build: (s) => {
      s.fill(6, 1, 1, s.head, '#');
      const b = s.button(2);
      s.L.trig({ type: 'onButtonPress', buttonId: b }, { type: 'removeTiles', tiles: [s.rect(6, 1, 1, s.head)] });
      s.zone(2, 1, 1, 2, s.shift([[3, 2]]), s.lerp(10, 3));
      return 8;
  } },
  // No hacía falta pulsarlo.
  { key: 'boton-inutil', build: (s) => {
      const b = s.button(2);
      s.L.trig({ type: 'onButtonPress', buttonId: b }, { type: 'spawnSpikes', dir: 'up', tiles: [s.rect(3, 1, s.t > 0.4 ? 3 : 2)] }, s.lerp(3, 1));
      return 7;
  } },
  { key: 'muro-a-hombros', head: 6, coop: true, build: (s) => {
      const b = s.button(5, 4);
      s.zone(1, 1, 2, 3, { type: 'spawnTiles', tiles: [s.rect(4, 1, 2, 3)] }, 4);
      s.L.trig({ type: 'onButtonPress', buttonId: b }, { type: 'spawnTiles', tiles: [s.rect(1, 1)] }, 12);
      s.trapPit(7, 2, [5, 1, 1, 6], s.lerp(16, 6));
      s.go(1, 3);
      s.go(0, 4, 2, 4);
      return { w: 10, plan: true };
  } },
  // La compuerta la abre el que se queda… y el suelo de delante lo sabe.
  { key: 'esperame', coop: true, build: (s) => {
      s.fill(5, 1, 1, s.head, '#');
      const a = s.button(1);
      const b = s.button(9);
      const act = { type: 'removeTiles' as const, tiles: [s.rect(5, 1, 1, s.head)] };
      s.L.trig({ type: 'onButtonPress', buttonId: a }, act, 0, false);
      s.L.trig({ type: 'onButtonPress', buttonId: b }, act);
      s.L.trig({ type: 'onButtonPress', buttonId: b }, s.shift([[2, 2]]), 4);
      s.zone(6, 1, 1, 3, { type: 'spawnSpikes', dir: 'up', tiles: [s.rect(7, 1)] }, s.lerp(5, 1));
      s.go(1, 1);
      s.go(0, 9);
      return { w: 11, plan: true };
  } },
  // ───────── Máquinas ─────────
  { key: 'sierra-perseguidora', build: (s) => {
      const n = s.rng.int(7, 8);
      s.launch('saw', [2, 1, 1, 3], 1, [0, 0.6], [n, 0.6], [1.2, 1.2], Math.round(n * 9.2 * (1.3 - 0.2 * s.t)), { hidden: true });
      return n + 3;
  } },
  { key: 'sierra-de-techo', head: 3, build: (s) => {
      const y = lowRoof(s, 1, 6, 5);
      s.launch('saw', [2, 1, 1, 3], s.lerp(4, 1), [3, y + 0.6], [3, 0.8], [1.6, 1.6], s.lerp(80, 60), { motion: 'strike' });
      return 7;
  } },
  { key: 'plataforma-ansiosa', build: (s) => {
      s.pit(1, 8);
      s.launch('platform', [1, 1, 3, 2], 1, [1, 0.5], [6, 0.5], [2, 0.5], s.lerp(260, 210), { motion: 'strike', once: false });
      return 10;
  } },
  { key: 'plataforma-que-se-hunde', build: (s) => {
      s.pit(1, 7);
      s.launch('platform', [3, 1, 3, 1], s.lerp(12, 5), [3, 0.5], [3, -2], [3, 0.5], 120, { motion: 'strike', once: false });
      return 9;
  } },
  // ───────── Normas nuevas ─────────
  { key: 'turbo', build: (s) => {
      s.pit(5, 3);
      s.zone(8, 1, 1, 4, { type: 'spawnSpikes', dir: 'up', tiles: [s.rect(10, 1)] }, 2);
      return withRules(s, 14, { speed: s.t > 0.6 ? 1.7 : 1.5 });
  } },
  { key: 'a-camara-lenta', build: (s) => {
      s.pit(4, 1);
      s.zone(3, 1, 1, 3, s.shift([[5, 1]]), s.lerp(14, 6));
      return withRules(s, 10, { speed: 0.6 });
  } },
  { key: 'piernas-de-muelle', head: 4, build: (s) => {
      const y = lowRoof(s, 1, 9, 5);
      s.spikes(2, y, 7, 'v');
      s.pit(4, 2);
      return withRules(s, 11, { jump: 1.35 });
  } },
  { key: 'saltito-triste', build: (s) => {
      s.pit(3, 1);
      s.zone(3, 1, 1, 3, { type: 'spawnSpikes', dir: 'up', tiles: [s.rect(6, 1)] }, 2);
      return withRules(s, 10, { jump: 0.72 });
  } },
  { key: 'alas', head: 5, build: (s) => {
      const w = 10;
      s.pit(2, w);
      lowRoof(s, 1, w + 2, 6);
      s.fill(6, 1, 1, 1, '#');
      s.fill(6, 2, 1, 1, '^');
      return withRules(s, w + 5, { airJump: true });
  } },
  { key: 'alas-y-techo', head: 5, build: (s) => {
      const w = 9;
      const y = lowRoof(s, 1, w + 2, 6);
      s.pit(2, w);
      s.spikes(4, y, 5, 'v');
      return withRules(s, w + 5, { airJump: true });
  } },
  { key: 'hipo', head: 3, build: (s) => {
      s.pit(4, 2);
      s.zone(4, 1, 1, 4, { type: 'spawnSpikes', dir: 'up', tiles: [s.rect(8, 1)] }, 2);
      return withRules(s, 12, { autoJump: true });
  } },
  { key: 'hipo-con-techo', head: 3, build: (s) => {
      const y = lowRoof(s, 1, 9, 3);
      s.spikes(4, y, 3, 'v');
      return withRules(s, 11, { autoJump: true });
  } },
  { key: 'espejismo', build: (s) => {
      s.zone(1, 1, 1, s.head, { type: 'invertControls', active: true });
      s.zone(3, 1, 1, 3, s.shift([[4, 2]]), s.lerp(16, 8));
      s.zone(9, 1, 2, s.head, { type: 'invertControls', active: false }, 0, { who: 'both' });
      s.both(9, 2);
      return { w: 11, plan: true };
  } },
];
