/**
 * Catálogo de obstáculos. Cada uno ocupa `w` columnas de un tramo; antes y después
 * siempre hay suelo firme (dx=-1 y dx=w), donde los dos jugadores pueden esperar.
 * Todos deben poder cruzarse de uno en uno, también cuando la trampa ya ha saltado.
 */
import type { ThemeId } from '../../src/levels/Themes.ts';
import type { Lane } from './builder.ts';

export interface Obstacle {
  key: string;
  themes: ThemeId[];
  /** Dificultad mínima del nivel para que aparezca. */
  from?: number;
  /** Filas de aire necesarias. */
  head?: number;
  coop?: boolean;
  /** Construye el obstáculo y devuelve su ancho. Si añade su propio plan, devuelve plan: true. */
  build: (s: Lane) => number | { w: number; plan: true };
}

const D: ThemeId = 'dungeon';
const F: ThemeId = 'factory';
const I: ThemeId = 'ice';
const G: ThemeId = 'gravity';
const H: ThemeId = 'inferno';
const ALL: ThemeId[] = [D, F, I, G, H];

const gapOf = (s: Lane, max = 4): number => {
  const m = s.head <= 3 ? 3 : 4;
  return Math.min(max, m, s.rng.int(s.t < 0.35 ? 2 : 3, s.t < 0.3 ? 2 : s.t < 0.6 ? 3 : 4));
};
const ice = (s: Lane, dx: number, w: number) => s.fill(dx, 0, w, 1, 'I');

function wave(s: Lane, w: number, start: number, stepDelay: number): void {
  const n = Math.min(3, Math.ceil(w / 3));
  const seg = Math.ceil(w / n);
  for (let k = 0; k < n; k++) {
    const sw = Math.min(seg, w - k * seg);
    if (sw <= 0) break;
    const d = start + k * stepDelay;
    s.zone(1, 1, 1, 3, { type: 'spawnSpikes', dir: 'up', tiles: [s.rect(k * seg, 1, sw)] }, d);
    s.zone(1, 1, 1, 3, { type: 'removeTiles', tiles: [s.rect(k * seg, 1, sw)] }, d + 45);
  }
}

export const OBSTACLES: Obstacle[] = [
  // ───────── Mazmorra: suelo que miente ─────────
  { key: 'foso', themes: ALL, build: (s) => {
      const g = gapOf(s);
      s.pit(1, g);
      return g + 2;
  } },
  { key: 'foso-isla', themes: [D, F, G, H], from: 0.15, build: (s) => {
      const a = s.rng.int(2, 3);
      const b = s.rng.int(2, s.t > 0.5 ? 3 : 2);
      const isle = s.t < 0.5 ? 2 : 1;
      s.pit(1, a);
      s.pit(1 + a + isle, b);
      return a + b + isle + 2;
  } },
  { key: 'trampilla', themes: ALL, build: (s) => {
      const g = s.rng.int(2, s.t > 0.5 ? 3 : 2);
      s.trapPit(2, g, [1, 1, 1, 3], s.lerp(12, 3));
      return g + 3;
  } },
  { key: 'borde-que-cede', themes: [D, H, G], from: 0.1, build: (s) => {
      const g = 2;
      const extra = s.head <= 3 ? 1 : 2;
      s.pit(1, g);
      s.trapPit(1 + g, extra, [1, 1, 1, 4], s.lerp(10, 2));
      return g + extra + 2;
  } },
  { key: 'aterrizaje', themes: [D, F, H], from: 0.1, build: (s) => {
      const g = s.rng.int(2, 3);
      s.pit(1, g);
      s.zone(g, 1, 1, 4, { type: 'spawnSpikes', dir: 'up', tiles: [s.rect(g + 3, 1)] }, s.lerp(8, 1));
      return g + 5;
  } },
  { key: 'pincho-sorpresa', themes: ALL, build: (s) => {
      const w = s.t > 0.45 ? 2 : 1;
      s.zone(1, 1, 1, 3, { type: 'spawnSpikes', dir: 'up', tiles: [s.rect(3, 1, w)] }, s.lerp(10, 2));
      return 4 + w;
  } },
  { key: 'doble-pincho', themes: [D, F, G, H], from: 0.2, build: (s) => {
      s.fill(2, 1, 1, 1, '^');
      s.zone(2, 2, 1, 3, { type: 'spawnSpikes', dir: 'up', tiles: [s.rect(5, 1)] }, s.lerp(6, 1));
      return 7;
  } },
  { key: 'cuchilla-de-techo', themes: [D, G, H], head: 4, build: (s) => {
      if (s.head > 4) s.fill(1, 5, 5, s.head - 4, '#');
      s.fill(3, 1, 1, 1, '^');
      s.zone(1, 1, 1, 3, { type: 'spawnSpikes', dir: 'down', tiles: [s.rect(1, 4, 5)] }, s.lerp(8, 2));
      return 7;
  } },
  { key: 'no-te-pares', themes: [D, I, H], build: (s) => {
      const n = s.rng.int(2, s.t > 0.5 ? 4 : 3);
      const d = s.lerp(26, 13);
      for (let k = 0; k < n; k++) s.crumble(1 + k * 2, 2, d);
      return n * 2 + 2;
  } },
  { key: 'ola-de-pinchos', themes: [D, H], from: 0.2, build: (s) => {
      const w = s.rng.int(6, 8);
      wave(s, w, s.lerp(40, 24), s.lerp(26, 20));
      return w + 1;
  } },
  { key: 'muro-que-crece', themes: [D, F, H], head: 5, build: (s) => {
      s.zone(1, 1, 1, 3, { type: 'spawnTiles', tiles: [s.rect(3, 1, 1, 2)] }, s.lerp(8, 1));
      s.zone(3, 3, 1, 3, { type: 'spawnSpikes', dir: 'up', tiles: [s.rect(5, 1)] }, s.lerp(6, 1));
      return 7;
  } },
  { key: 'escalon-falso', themes: [D, G], head: 5, build: (s) => {
      s.fill(1, 1, 5, 1, '#');
      s.fill(3, 2, 3, 1, '#');
      s.zone(3, 3, 1, 2, { type: 'spawnSpikes', dir: 'up', tiles: [s.rect(4, 2, 1)] }, s.lerp(12, 3));
      return 7;
  } },
  { key: 'columnas', themes: [D, F, G, H], from: 0.15, build: (s) => {
      const n = s.rng.int(2, 3);
      let x = 1;
      for (let k = 0; k < n; k++) {
        s.pit(x, 2);
        x += 2;
        if (k < n - 1) {
          const iw = s.t > 0.55 ? 1 : 2;
          if (k === 0 && s.t > 0.25) s.crumble(x, iw, s.lerp(30, 16));
          x += iw;
        }
      }
      return x + 1;
  } },
  { key: 'techo-que-cae', themes: [D, I, H], from: 0.15, head: 4, build: (s) => {
      for (let k = 0; k < 2; k++) {
        const x = 2 + k * 3;
        const d = s.lerp(16, 6);
        s.zone(x - 1, 1, 1, 3, { type: 'spawnSpikes', dir: 'down', tiles: [s.rect(x, 1, 2, 2)] }, d);
        s.zone(x - 1, 1, 1, 3, { type: 'removeTiles', tiles: [s.rect(x, 1, 2, 2)] }, d + 40);
      }
      return 8;
  } },
  { key: 'tunel-bajo', themes: [D, F, I], build: (s) => {
      const w = 7;
      if (s.head > 2) s.fill(1, 3, w, s.head - 2, '#');
      s.pit(3, 1);
      s.trapPit(5, 1, [2, 1, 1, 2], s.lerp(10, 2));
      return w + 2;
  } },
  { key: 'pared-tramposa', themes: [D, G], build: (s) => {
      s.fill(3, 1, 1, s.head, '#');
      s.zone(1, 1, 2, 3, { type: 'removeTiles', tiles: [s.rect(3, 1, 1, s.head)] }, 14);
      s.trapPit(4, 2, [3, 1, 1, 3], s.lerp(7, 2));
      return 7;
  } },
  { key: 'colmillos', themes: [D, H], from: 0.3, head: 4, build: (s) => {
      if (s.head > 4) s.fill(1, 5, 6, s.head - 4, '#');
      s.spikes(1, 4, 6, 'v');
      s.fill(2, 1, 1, 1, '^');
      s.fill(5, 1, 1, 1, '^');
      return 8;
  } },
  // ───────── Cooperativos ─────────
  { key: 'puente-con-guardia', themes: ALL, coop: true, build: (s) => {
      const g = s.rng.int(6, 8);
      s.pit(3, g);
      const a = s.button(1);
      const b = s.button(3 + g + 1);
      const tiles = [s.rect(3, 0, g)];
      s.L.trig({ type: 'onButtonPress', buttonId: a }, { type: 'spawnTiles', tiles }, 0, false);
      s.L.trig({ type: 'onButtonPress', buttonId: b }, { type: 'spawnTiles', tiles });
      s.go(1, 1);
      s.go(0, 3 + g + 1);
      return { w: g + 5, plan: true };
  } },
  { key: 'puente-roto', themes: [D, F, H], from: 0.35, coop: true, build: (s) => {
      const g = 7;
      s.pit(3, g);
      const a = s.button(1);
      const b = s.button(3 + g + 1);
      s.L.trig({ type: 'onButtonPress', buttonId: a }, { type: 'spawnTiles', tiles: [s.rect(3, 0, 2), s.rect(7, 0, 2)] }, 0, false);
      s.L.trig({ type: 'onButtonPress', buttonId: b }, { type: 'spawnTiles', tiles: [s.rect(4, 0, 2), s.rect(8, 0, 1)] });
      s.go(1, 1);
      s.go(0, 3 + g + 1);
      return { w: g + 5, plan: true };
  } },
  { key: 'compuerta', themes: ALL, coop: true, build: (s) => {
      s.fill(4, 1, 1, s.head, '#');
      const a = s.button(1);
      const b = s.button(6);
      const act = { type: 'removeTiles' as const, tiles: [s.rect(4, 1, 1, s.head)] };
      s.L.trig({ type: 'onButtonPress', buttonId: a }, act, 0, false);
      s.L.trig({ type: 'onButtonPress', buttonId: b }, act);
      s.go(1, 1);
      s.go(0, 6);
      return { w: 8, plan: true };
  } },
  { key: 'compuerta-con-foso', themes: [D, G, H], from: 0.3, coop: true, build: (s) => {
      s.fill(5, 1, 1, s.head, '#');
      const a = s.button(1);
      const b = s.button(9);
      const act = { type: 'removeTiles' as const, tiles: [s.rect(5, 1, 1, s.head)] };
      s.L.trig({ type: 'onButtonPress', buttonId: a }, act, 0, false);
      s.L.trig({ type: 'onButtonPress', buttonId: b }, act);
      s.trapPit(6, 2, [5, 1, 1, 3], s.lerp(9, 3));
      s.go(1, 1);
      s.go(0, 9);
      return { w: 11, plan: true };
  } },
  { key: 'a-hombros', themes: ALL, head: 6, coop: true, build: (s) => {
      const top = s.rng.int(2, 3);
      s.fill(4, 1, top, 3, '#');
      const b = s.button(4 + top - 1, 4);
      s.L.trig({ type: 'onButtonPress', buttonId: b }, { type: 'spawnTiles', tiles: [s.rect(1, 1)] }, 12);
      s.go(1, 3);
      s.go(0, 4, top, 4);
      return { w: 5 + top, plan: true };
  } },
  { key: 'a-hombros-con-prisa', themes: [D, F, H], from: 0.4, head: 6, coop: true, build: (s) => {
      s.fill(4, 1, 2, 3, '#');
      const b = s.button(5, 4);
      s.L.trig({ type: 'onButtonPress', buttonId: b }, { type: 'spawnTiles', tiles: [s.rect(1, 1)] }, 12);
      s.L.trig({ type: 'onPlayersStacked' }, { type: 'spawnSpikes', dir: 'down', tiles: [s.rect(1, s.head, 3)] }, 10);
      s.trapPit(7, 2, [5, 1, 1, 6], s.lerp(16, 8));
      s.go(1, 3);
      s.go(0, 4, 2, 4);
      return { w: 10, plan: true };
  } },
  { key: 'juntos-o-nada', themes: [D, F, I, G], coop: true, build: (s) => {
      s.fill(3, 1, 1, s.head, '#');
      s.zone(0, 1, 3, 3, { type: 'removeTiles', tiles: [s.rect(3, 1, 1, s.head)] }, 0, { who: 'both' });
      const g = s.rng.int(2, 3);
      s.zone(4, 1, 1, 3, { type: 'spawnSpikes', dir: 'up', tiles: [s.rect(6, 0, g - 1)] }, s.lerp(8, 2));
      s.both(1, 2);
      return { w: 6 + g, plan: true };
  } },
  // ───────── Fábrica: cosas que se mueven ─────────
  { key: 'barcaza', themes: [F, G], build: (s) => {
      const g = s.rng.int(6, 8);
      s.pit(1, g);
      s.mover('platform', [1, 0.5], [g - 1, 0.5], 2, 0.5, s.lerp(300, 200), s.rng.int(0, 90));
      return g + 2;
  } },
  { key: 'barcaza-con-sierra', themes: [F], from: 0.35, head: 4, build: (s) => {
      const g = 7;
      s.pit(1, g);
      s.mover('platform', [1, 0.5], [g - 1, 0.5], 2, 0.5, s.lerp(300, 230), s.rng.int(0, 90));
      s.mover('saw', [4, 1], [4, s.head], 1.2, 1.2, s.lerp(150, 110), s.rng.int(0, 60));
      return g + 2;
  } },
  { key: 'sierra-patrulla', themes: [F, H], build: (s) => {
      const w = s.rng.int(5, 7);
      const d = 1 + s.t * 0.3;
      s.mover('saw', [1, 1], [w - 1, 1], d, d, s.lerp(230, 130), s.rng.int(0, 100));
      return w + 1;
  } },
  { key: 'piston', themes: [F, H], build: (s) => {
      s.mover('saw', [2, 1], [2, Math.min(s.head, 5)], 1.5, 1.5, s.lerp(170, 105), s.rng.int(0, 80));
      return 5;
  } },
  { key: 'pistones-alternos', themes: [F], from: 0.15, build: (s) => {
      const p = s.lerp(180, 125);
      const y = Math.min(s.head, 5);
      s.mover('saw', [1.5, 1], [1.5, y], 1.4, 1.4, p, 0);
      s.mover('saw', [5, 1], [5, y], 1.4, 1.4, p, Math.round(p / 2));
      return 8;
  } },
  { key: 'sierra-del-foso', themes: [F, H], from: 0.1, build: (s) => {
      const g = 3;
      s.pit(1, g);
      s.mover('saw', [2, s.deep >= 3 ? -1 : 0], [2, Math.min(3, s.head)], 1.1, 1.1, s.lerp(170, 115), s.rng.int(0, 80));
      return g + 2;
  } },
  { key: 'sierra-despierta', themes: [F, H], from: 0.1, build: (s) => {
      const w = 7;
      const bit = s.zone(1, 1, 1, 3, { type: 'removeTiles', tiles: [] }, s.lerp(16, 4));
      s.mover('saw', [w - 1, 1], [1, 1], 1, 1, s.lerp(220, 150), 0, bit);
      return w + 1;
  } },
  { key: 'sierra-alta', themes: [F], from: 0.15, head: 5, build: (s) => {
      const w = 7;
      s.mover('saw', [1, 3], [w - 1, 3], 1.4, 1.4, s.lerp(200, 130), s.rng.int(0, 100));
      s.fill(3, 1, 1, 1, '^');
      return w + 1;
  } },
  { key: 'montacargas', themes: [F], head: 7, build: (s) => {
      s.fill(4, 1, 3, 4, '#');
      s.mover('platform', [1.5, 0.5], [1.5, 4.5], 2, 0.5, s.lerp(260, 190), s.rng.int(0, 100));
      return 8;
  } },
  { key: 'plataformas-cruzadas', themes: [F, G], from: 0.2, head: 5, build: (s) => {
      s.pit(1, 8);
      const p = s.lerp(230, 170);
      s.mover('platform', [2, 0.5], [2, 2], 2, 0.5, p, 0);
      s.mover('platform', [6, 2], [6, 0.5], 2, 0.5, p, 0);
      return 10;
  } },
  { key: 'mecha', themes: [F, G], from: 0.1, build: (s) => {
      const w = s.rng.int(4, 6);
      const d = s.lerp(50, 26);
      const tiles = [s.rect(1, 0, w)];
      s.zone(0, 1, 2, 4, { type: 'spawnSpikes', dir: 'up', tiles }, d);
      s.zone(0, 1, 2, 4, { type: 'spawnTiles', tiles }, d + 70);
      return w + 2;
  } },
  { key: 'cinta-de-sierras', themes: [F], from: 0.4, build: (s) => {
      const p = s.lerp(260, 200);
      for (let k = 0; k < 2; k++) s.mover('saw', [1, 1], [8, 1], 1, 1, p, Math.round((k * p) / 2));
      s.fill(4, 1, 2, 1, '#');
      return 10;
  } },
  // ───────── Hielo y viento ─────────
  { key: 'pista-y-foso', themes: [I], build: (s) => {
      const run = s.rng.int(3, 5);
      ice(s, 0, run);
      const g = s.rng.int(2, s.t > 0.4 ? 3 : 2);
      s.pit(run, g);
      ice(s, run + g, 2);
      return run + g + 2;
  } },
  { key: 'pista-con-pinchos', themes: [I], build: (s) => {
      const w = s.rng.int(7, 9);
      ice(s, 0, w);
      s.fill(3, 1, 1, 1, '^');
      s.zone(4, 1, 1, 4, { type: 'spawnSpikes', dir: 'up', tiles: [s.rect(6, 1)] }, s.lerp(10, 2));
      return w;
  } },
  { key: 'viento-en-el-foso', themes: [I, H], build: (s) => {
      const against = s.rng.chance(0.5);
      const v = s.lerp(45, 95) * (against ? -1 : 1) * s.dir;
      s.zone(1, 1, 1, 6, { type: 'setWind', vx: v }, 0);
      const g = against ? 2 : 3;
      s.pit(3, g);
      s.zone(3 + g + 1, 1, 3, 6, { type: 'setWind', vx: 0 }, 0, { who: 'both' });
      s.both(3 + g + 1, 2);
      return { w: 3 + g + 3, plan: true };
  } },
  { key: 'estalactitas', themes: [I], head: 4, build: (s) => {
      const w = 7;
      ice(s, 0, w);
      const y = Math.min(s.head, 4);
      if (s.head > y) s.fill(1, y + 1, w - 1, s.head - y, '#');
      s.spikes(1, y, w - 1, 'v');
      for (let k = 0; k < 2; k++) {
        const x = 2 + k * 3;
        const d = s.lerp(12, 5);
        s.zone(x - 1, 1, 1, 3, { type: 'spawnSpikes', dir: 'down', tiles: [s.rect(x, 1, 1, y - 1)] }, d);
        s.zone(x - 1, 1, 1, 3, { type: 'removeTiles', tiles: [s.rect(x, 1, 1, y - 1)] }, d + 35);
      }
      return w + 1;
  } },
  { key: 'placas-de-hielo', themes: [I], from: 0.1, build: (s) => {
      let x = 1;
      const n = s.rng.int(2, 3);
      for (let k = 0; k < n; k++) {
        s.pit(x, 2);
        x += 2;
        if (k < n - 1) {
          ice(s, x, 2);
          x += 2;
        }
      }
      return x + 1;
  } },
  { key: 'ventisca', themes: [I], from: 0.15, build: (s) => {
      const w = 8;
      ice(s, 1, w - 2);
      s.zone(1, 1, 1, 6, { type: 'setWind', vx: -s.lerp(40, 80) * s.dir }, s.lerp(20, 5));
      s.fill(4, 1, 1, 1, '^');
      s.zone(w, 1, 2, 6, { type: 'setWind', vx: 0 }, 0, { who: 'both' });
      s.both(w, 2);
      return { w: w + 2, plan: true };
  } },
  { key: 'hielo-quebradizo', themes: [I], build: (s) => {
      const n = s.rng.int(3, 4);
      ice(s, 0, n * 2 + 1);
      const d = s.lerp(30, 18);
      for (let k = 0; k < n; k++) s.crumble(1 + k * 2, 2, d);
      return n * 2 + 2;
  } },
  { key: 'racha', themes: [I], from: 0.2, build: (s) => {
      s.pit(3, 3);
      s.zone(3, 1, 1, 6, { type: 'setWind', vx: s.lerp(40, 85) * s.dir }, 0);
      s.fill(9, 1, 1, 1, '^');
      s.zone(11, 1, 2, 6, { type: 'setWind', vx: 0 }, 0, { who: 'both' });
      s.both(11, 2);
      return { w: 13, plan: true };
  } },
  { key: 'escalera-helada', themes: [I], head: 6, build: (s) => {
      s.fill(2, 1, 2, 1, '#');
      s.fill(4, 1, 2, 3, '#');
      s.fill(2, 1, 2, 1, 'I');
      s.fill(4, 3, 2, 1, 'I');
      s.fill(6, 1, 2, 1, '^');
      return 9;
  } },
  // ───────── Laboratorio ─────────
  { key: 'trampolin', themes: [G], head: 8, build: (s) => {
      s.fill(4, 1, 2, 4, '#');
      s.fill(2, 0, 1, 1, 'J');
      return 7;
  } },
  { key: 'rebotes', themes: [G, H], from: 0.1, head: 5, build: (s) => {
      s.pit(1, 8);
      s.fill(3, -2, 1, 3, '#');
      s.fill(3, 0, 1, 1, 'J');
      s.fill(6, -2, 1, 3, '#');
      s.fill(6, 0, 1, 1, 'J');
      return 10;
  } },
  { key: 'no-pises-verde', themes: [G], build: (s) => {
      const j = s.rng.int(1, 2);
      const y = Math.min(s.head, 4);
      if (s.head > y) s.fill(1, y + 1, j + 3, s.head - y, '#');
      s.spikes(1, y, j + 3, 'v');
      s.fill(2, 0, j, 1, 'J');
      return j + 5;
  } },
  { key: 'paseo-por-el-techo', themes: [G], head: 3, build: (s) => {
      const w = s.rng.int(8, 10);
      const y = Math.min(s.head, 5);
      if (s.head > y) s.fill(0, y + 1, w + 2, s.head - y, '#');
      s.zone(0, 1, 2, 2, { type: 'gravityFlip', inverted: true }, 6, { who: 'both' });
      s.fill(3, 1, w - 5, 1, '^');
      const k = s.rng.int(4, w - 4);
      s.fill(k, y, 1, 1, 'v');
      s.zone(w - 1, 1, 2, y, { type: 'gravityFlip', inverted: false }, 6, { who: 'both' });
      s.both(0, 2);
      s.go(0, w - 1, 2, y - 1);
      s.go(1, w - 1, 2, y - 1);
      s.both(w - 1, 2);
      return { w: w + 1, plan: true };
  } },
  { key: 'techo-con-trampa', themes: [G], from: 0.25, head: 4, build: (s) => {
      const w = 10;
      const y = Math.min(s.head, 5);
      if (s.head > y) s.fill(0, y + 1, w + 2, s.head - y, '#');
      s.zone(0, 1, 2, 2, { type: 'gravityFlip', inverted: true }, 6, { who: 'both' });
      s.fill(2, 1, w - 4, 1, '^');
      s.zone(3, y - 1, 1, 2, { type: 'spawnSpikes', dir: 'down', tiles: [s.rect(5, y)] }, s.lerp(10, 3));
      s.zone(w - 1, 1, 2, y, { type: 'gravityFlip', inverted: false }, 6, { who: 'both' });
      s.both(0, 2);
      s.go(0, w - 1, 2, y - 1);
      s.go(1, w - 1, 2, y - 1);
      s.both(w - 1, 2);
      return { w: w + 1, plan: true };
  } },
  { key: 'laser', themes: [G, H], build: (s) => {
      s.laser('v', 2, 1, s.head, s.lerp(70, 80), s.lerp(80, 50), s.rng.int(0, 60));
      return 5;
  } },
  { key: 'laser-doble', themes: [G], from: 0.15, build: (s) => {
      const c = s.lerp(150, 120);
      s.laser('v', 1, 1, s.head, c / 2, c / 2, 0);
      s.laser('v', 5, 1, s.head, c / 2, c / 2, Math.round(c / 3));
      return 7;
  } },
  { key: 'laser-rasante', themes: [G], build: (s) => {
      const w = 5;
      s.laser('h', 1, 1, w, s.lerp(60, 70), s.lerp(75, 55), s.rng.int(0, 60));
      return w + 2;
  } },
  { key: 'laser-y-foso', themes: [G, H], from: 0.2, build: (s) => {
      s.pit(1, 2);
      s.pit(5, 2);
      s.laser('v', 4, 1, s.head, 60, s.lerp(90, 60), s.rng.int(0, 60));
      return 8;
  } },
  { key: 'cambiazo', themes: [G, H], build: (s) => {
      const g = s.rng.int(2, 3);
      s.pit(2, g);
      s.zone(g + 2, 1, 1, 3, { type: 'swapPlayers' }, s.lerp(14, 4));
      return g + 4;
  } },
  { key: 'gravedad-traidora', themes: [G], from: 0.3, head: 3, build: (s) => {
      const w = 9;
      const y = Math.min(s.head, 4);
      if (s.head > y) s.fill(-1, y + 1, w + 2, s.head - y, '#');
      s.pit(2, 2);
      s.zone(2, 1, 1, y, { type: 'gravityFlip', inverted: true }, 2);
      s.fill(5, y, 1, 1, 'v');
      s.zone(w - 1, 1, 2, y, { type: 'gravityFlip', inverted: false }, 6, { who: 'both' });
      s.go(0, w - 1, 2, y - 1);
      s.go(1, w - 1, 2, y - 1);
      s.both(w - 1, 2);
      return { w: w + 1, plan: true };
  } },
  { key: 'trampolin-traidor', themes: [G], from: 0.1, build: (s) => {
      const y = Math.min(s.head, 4);
      if (s.head > y) s.fill(1, y + 1, 5, s.head - y, '#');
      s.fill(3, 0, 1, 1, 'J');
      s.zone(1, 1, 1, 3, { type: 'spawnSpikes', dir: 'down', tiles: [s.rect(2, y, 3)] }, s.lerp(8, 2));
      s.fill(5, 1, 1, 1, '^');
      return 7;
  } },
  // ───────── Infierno: espejo y mezcla ─────────
  { key: 'espejo-y-foso', themes: [H], build: (s) => {
      const g = s.rng.int(2, 3);
      s.zone(1, 1, 1, 6, { type: 'invertControls', active: true }, 0);
      s.pit(4, g);
      s.zone(g + 6, 1, 2, 6, { type: 'invertControls', active: false }, 0, { who: 'both' });
      s.both(g + 6, 2);
      return { w: g + 8, plan: true };
  } },
  { key: 'espejo-en-el-aire', themes: [H], from: 0.2, build: (s) => {
      s.pit(2, 3);
      s.zone(3, 1, 1, 6, { type: 'invertControls', active: true }, 0);
      s.fill(8, 1, 1, 1, '^');
      s.zone(10, 1, 2, 6, { type: 'invertControls', active: false }, 0, { who: 'both' });
      s.both(10, 2);
      return { w: 12, plan: true };
  } },
  { key: 'espejo-quebradizo', themes: [H], from: 0.2, build: (s) => {
      s.zone(1, 1, 1, 6, { type: 'invertControls', active: true }, 0);
      const d = s.lerp(30, 16);
      for (let k = 0; k < 3; k++) s.crumble(2 + k * 2, 2, d);
      s.zone(9, 1, 2, 6, { type: 'invertControls', active: false }, 0, { who: 'both' });
      s.both(9, 2);
      return { w: 11, plan: true };
  } },
  { key: 'espejo-y-sierra', themes: [H], from: 0.2, build: (s) => {
      s.zone(1, 1, 1, 6, { type: 'invertControls', active: true }, 0);
      s.mover('saw', [3, 1], [7, 1], 1, 1, s.lerp(210, 150), s.rng.int(0, 90));
      s.zone(9, 1, 2, 6, { type: 'invertControls', active: false }, 0, { who: 'both' });
      s.both(9, 2);
      return { w: 11, plan: true };
  } },
  { key: 'cuerda-invisible', themes: [H], coop: true, build: (s) => {
      const w = 8;
      s.L.trig({ type: 'onPlayerSeparated', maxDistTiles: 7 }, { type: 'spawnSpikes', dir: 'up', tiles: [s.rect(2, 1, w - 3)] }, s.lerp(10, 2), false);
      s.pit(4, 2);
      s.go(0, 2, 2);
      s.go(1, 2, 2);
      return { w, plan: true };
  } },
  { key: 'marea-de-fuego', themes: [H], from: 0.3, build: (s) => {
      const w = 9;
      wave(s, w, s.lerp(34, 22), 22);
      s.fill(5, 1, 1, 2, '#');
      return w + 1;
  } },
  { key: 'guillotina', themes: [H, F], from: 0.4, build: (s) => {
      const y = Math.min(s.head, 5);
      s.pit(1, 2);
      s.mover('saw', [4, 1], [4, y], 1.4, 1.4, s.lerp(150, 110), s.rng.int(0, 70));
      s.pit(6, 2);
      return 9;
  } },
];
