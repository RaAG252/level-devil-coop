/**
 * Salas que no son un pasillo: cada una reparte el trabajo entre los dos jugadores.
 * Los engaños de la lista (`ctx.queue`) se colocan en los tramos que recorre uno solo.
 */
import type { TileRect } from '../../src/levels/LevelSchema.ts';
import { Lane } from './builder.ts';
import type { Ctx } from './layouts.ts';

type Who = 0 | 1;
type Dir = 1 | -1;
const rival = (w: Who): Who => (1 - w) as Who;
const pressed = (buttonId: string) => ({ type: 'onButtonPress' as const, buttonId });
const open = (...tiles: TileRect[]) => ({ type: 'removeTiles' as const, tiles });
const solid = (...tiles: TileRect[]) => ({ type: 'spawnTiles' as const, tiles });
const spikes = (...tiles: TileRect[]) => ({ type: 'spawnSpikes' as const, dir: 'up' as const, tiles });

function gate(s: Lane, dx: number): TileRect {
  s.fill(dx, 1, 1, s.head, '#');
  return s.rect(dx, 1, 1, s.head);
}

/** Botón que hay que mantener pisado; si `hot`, quema a quien se queda demasiado. */
function holdButton(s: Lane, dx: number, hot: boolean): string {
  const b = s.button(dx);
  if (hot) s.L.trig(pressed(b), spikes(s.rect(dx, 1)), s.lerp(300, 220), false);
  return b;
}

/** Cada uno baja por su mitad: siempre hay uno sujetando la puerta del otro. */
export function halves(ctx: Ctx, d: Dir): void {
  const { L } = ctx;
  const { rng } = L;
  const lo = 1 + rng.int(0, 1);
  const hi = 30 - rng.int(0, 1);
  const c = rng.int(14, 16);
  const [f1, f2] = rng.pick([[6, 10], [5, 9], [5, 10], [6, 10]]);
  const top = rng.int(2, f1 - 3);
  const len = [c - lo + 1, hi - c - 1];
  L.carve(lo, top, hi, f1 - 1);
  L.carve(lo, f1 + 1, c, f2 - 1);
  L.carve(c + 2, f1 + 1, hi, f2 - 1);
  L.spawns = { p1: { col: c, row: f1 - 1 }, p2: { col: c + 1, row: f1 - 1 } };
  const out = [new Lane(L, c, -1, f1, top, 1), new Lane(L, c + 2, 1, f1, top, 1)];
  const back = [new Lane(L, lo, 1, f2, f1 + 1, 1), new Lane(L, hi, -1, f2, f1 + 1, 1)];
  const hot = L.t > 0.35;
  const dw = ctx.tight > 0.2 ? 2 : 3;
  /** Un piso: `lead` sujeta la puerta de `follow`, y este, desde el otro lado, la de `lead`. */
  const storey = (lanes: Lane[], from: number, lead: Who): void => {
    const follow = rival(lead);
    const [a, b] = [lanes[lead], lanes[follow]];
    const ra = ctx.fillLane(a, from, len[lead] - dw - 2, { solo: lead, max: 1 });
    a.go(lead, ra.x);
    const holdA = holdButton(a, ra.x, hot);
    const gateA = gate(a, ra.x + 1);
    const gateB = gate(b, from + 1);
    const rb = ctx.fillLane(b, from + 2, len[follow] - dw - 1, { solo: follow, max: 1 });
    const holdB = holdButton(b, rb.x, false);
    L.trig(pressed(holdA), open(gateB), 0, false);
    L.trig(pressed(holdB), open(gateA), 0, false);
    for (const [i, s] of [[lead, a], [follow, b]] as Array<[Who, Lane]>) s.fill(len[i] - dw, 0, dw, 1, '.');
    b.go(follow, rb.x);
  };
  const lead = rng.int(0, 1) as Who;
  storey(out, 1, lead);
  for (const i of [lead, rival(lead)]) back[i].go(i, 0, dw);
  storey(back, dw, rival(lead));
  // Abajo se juntan y corren hacia un lado.
  L.carve(lo, f2 + 1, hi, 13);
  const low = new Lane(L, d > 0 ? c - 2 : c + 4, d, 14, f2 + 1, 4);
  const n = d > 0 ? hi - c + 3 : c + 5 - lo;
  for (const i of [rival(lead), lead]) low.go(i, 0, 7);
  ctx.finish(low, 7, n);
}

/** Dos pozos pegados: nadie llega al siguiente piso sin que el otro le sostenga el escalón. */
export function relayTower(ctx: Ctx): void {
  const { L } = ctx;
  const { rng, t } = L;
  const c = rng.int(13, 17);
  const w = [rng.int(8, 10), rng.int(8, 10)];
  const rises = rng.pick([[4, 3, 3], [3, 4, 3], [3, 3, 4], [4, 4], [3, 4], [4, 3]]);
  const rows = [14];
  for (const r of rises) rows.push(rows[rows.length - 1] - r);
  const last = rows.length - 1;
  const top = Math.max(2, rows[last] - rng.int(3, 4));
  const side = (i: Who, row: number) => new Lane(L, i === 0 ? c : c + 2, i === 0 ? -1 : 1, row, top, row === 14 ? 4 : 1);
  L.carve(c - w[0] + 1, top, c, 13);
  L.carve(c + 2, top, c + 1 + w[1], 13);
  L.carve(c + 1, rows[1] + 1, c + 1, 13);
  L.carve(c + 1, top, c + 1, rows[last] - 1);
  L.spawns = { p1: { col: c, row: 13 }, p2: { col: c + 1, row: 13 } };
  /** ¿El hueco del piso k queda junto a la pared de fuera? Arriba del todo, siempre. */
  const outer = (k: number) => (last - k) % 2 === 0;
  const gapAt = (i: Who, k: number) => (outer(k) ? w[i] - 3 : 0);
  const ledgeAt = (k: number) => (outer(k) ? 0 : 3);
  /** Sitio del botón de un piso: lejos del hueco por el que se llega. */
  const post = (i: Who, k: number) => (k === 0 ? (outer(1) ? 1 : w[i] - 2) : outer(k) ? 0 : w[i] - 1);
  for (const i of [0, 1] as Who[]) {
    for (let k = 1; k <= last; k++) side(i, rows[k]).fill(ledgeAt(k), 0, w[i] - 3, 1, '#');
  }
  const lead = rng.int(0, 1) as Who;
  /** Escalón del piso k de `i`, que solo existe mientras el otro pisa `b`. */
  const help = (i: Who, k: number, b: string) => {
    const s = side(i, rows[k - 1]);
    const at = gapAt(i, k) + (outer(k) ? 0 : 1);
    L.trig(pressed(b), solid(s.rect(at, 2, 2)), 0, false);
  };
  const climb = (i: Who, k: number) => side(i, rows[k]).go(i, ledgeAt(k), w[i] - 3);
  const airAt = (k: number) => (k === last ? rows[last] - top : rises[k] - 1);

  const trap = (who: Who, k: number, p: number): void => {
    const s = side(who, rows[k]);
    const edge = outer(k) ? w[who] - 4 : 3;
    const inward = outer(k) ? -1 : 1;
    if (airAt(k) >= 3 && Math.abs(p - edge) >= 3) s.zone(edge, 1, 1, 2, spikes(s.rect(edge + inward * 2, 1)), s.lerp(14, 4));
  };
  let holder = lead;
  let hold = side(lead, 14).button(post(lead, 0));
  if (airAt(0) >= 3 && post(lead, 0) >= 5) {
    const p = post(lead, 0);
    side(lead, 14).trapPit(p - 3, 2, [p - 4, 1, 1, 3], side(lead, 14).lerp(8, 2));
  }
  side(lead, 14).go(lead, post(lead, 0));
  for (let k = 1; k <= last; k++) {
    // Primero sube el que no sujeta; desde arriba sujeta él.
    const first = rival(holder);
    help(first, k, hold);
    const p1 = post(first, k);
    trap(first, k, p1);
    const b1 = holdButton(side(first, rows[k]), p1, t > 0.5 && k < last);
    side(first, rows[k]).go(first, p1);
    help(holder, k, b1);
    if (k === last) {
      climb(holder, k);
      break;
    }
    const p2 = post(holder, k);
    trap(holder, k, p2);
    hold = holdButton(side(holder, rows[k]), p2, t > 0.7);
    side(holder, rows[k]).go(holder, p2);
  }
  // Arriba del todo se juntan sobre el muro que los separaba.
  const roof = side(1, rows[last]);
  L.set(c + 1, rows[last], '#');
  L.goal(c + 1, rows[last] - 1);
  const near = { type: 'onZoneEnter' as const, rect: roof.rect(-3, 1, 5, 2) };
  if (ctx.endingKind === 'puerta-que-cae') {
    L.trig(near, { type: 'moveGoal', to: { col: c + 1, row: 13 } });
    side(1, rows[last]).go(holder, -3, 5);
    for (const i of [holder, rival(holder)]) {
      for (let k = last; k >= 1; k--) side(i, rows[k - 1]).go(i, gapAt(i, k), 3);
    }
  } else if (ctx.endingKind === 'puerta-con-pincho') {
    // Muerde al primero que la toca y luego se le pasa.
    const bite = { type: 'onZoneEnter' as const, rect: roof.rect(-1, 1, 1, 2) };
    L.trig(bite, spikes(roof.rect(-1, 1)), roof.lerp(10, 5));
    L.trig(bite, open(roof.rect(-1, 1)), 70);
  }
  ctx.parts.push(ctx.endingKind);
}

/** Una sala abierta: dos alas, dos cerrojos. Cada uno se encarga de un lado, a la vez. */
export function openRoom(ctx: Ctx, d: Dir): void {
  const { L } = ctx;
  const { rng, t } = L;
  const f = rng.int(7, 9);
  const cw = rng.int(6, 8);
  const c0 = rng.int(12, 19 - cw + 1);
  const locks = [
    { col: c0 + 1, row: f, w: cw - 2, h: 1 },
    { col: c0 + 1, row: f + 1, w: cw - 2, h: 1 },
  ];
  L.carve(c0, 2, c0 + cw - 1, f - 1);
  const reach = rng.int(2, 5) + (ctx.tight > 0.25 ? 3 : 0);
  L.carve(c0 - reach, f + 2, c0 + cw - 1 + reach, 13);
  L.spawns = { p1: { col: c0 + 2, row: f - 1 }, p2: { col: c0 + 3, row: f - 1 } };
  const objects = rng.pick([['llave', 'boton'], ['boton', 'llave'], ['llave', 'llave'], ['palanca', 'llave'], ['boton', 'palanca']]);
  const wings: Array<{ s: Lane; len: number }> = [
    { s: new Lane(L, c0 - 1, -1, f, 2, 2), len: c0 - 1 },
    { s: new Lane(L, c0 + cw, 1, f, 2, 2), len: 31 - c0 - cw },
  ];
  wings.forEach(({ s: base, len }, i) => {
    const who = i as Who;
    const loop = f >= 8 && rng.chance(0.6);
    const s = new Lane(L, base.x0, base.dir, f, loop ? f - 3 : rng.int(2, f - 3), 2);
    L.carve(s.col(0, len), s.top, s.col(0, len) + len - 1, f - 1);
    const lock = locks[(i + (rng.chance(0.5) ? 0 : 1)) % 2];
    const mine = locks.splice(locks.indexOf(locks.includes(lock) ? lock : locks[0]), 1)[0];
    const place = (lane: Lane, dx: number): void => {
      const kind = objects[i];
      ctx.parts.push(kind);
      if (kind === 'llave') {
        const key = lane.key(dx, 1, mine, open(mine));
        lane.go(who, dx, 1, 1, 2, { until: { key: key.index, at: [1, 2] } });
      } else if (kind === 'palanca') {
        const bit = L.trig(lane.lever(dx).ahead, open(mine));
        lane.go(who, dx, 1, 1, 2, { until: { bit, on: true } });
      } else {
        L.trig(pressed(lane.button(dx)), open(mine));
        lane.go(who, dx);
      }
    };
    const r = ctx.fillLane(s, 1, loop ? len - 3 : len - 1, { solo: who, max: 2 });
    if (loop) {
      // Se sube por el fondo y se vuelve por el balcón.
      const balcony = new Lane(L, s.x0, s.dir, f - 4, 2, 1);
      L.carve(s.col(0, len), 2, s.col(0, len) + len - 1, f - 5);
      L.carve(s.col(len - 3, 3), 2, s.col(len - 3, 3) + 2, f - 1);
      s.fill(len - 2, 2, 2, 1, '#');
      s.go(who, len - 2, 2, 3);
      balcony.go(who, len - 5, 2);
      // De vuelta se avanza hacia el centro: la palanca se empuja en ese sentido.
      const home = new Lane(L, s.col(len - 4), -s.dir as Dir, f - 4, 2, 1);
      const x = rng.int(3, Math.max(3, len - 6));
      place(home, x);
      if (t > 0.3) home.zone(x, 1, 1, 2, spikes(home.rect(x + 2, 1)), home.lerp(12, 5));
      s.go(who, -2, 1, 1, 3);
    } else {
      place(s, Math.min(len - 1, r.x));
      for (const p of r.pads.slice(0, -1).reverse()) p.lane.go(who, p.dx, p.w);
      s.go(who, -2, 1, 1, 3);
    }
  });
  const low = new Lane(L, d > 0 ? c0 : c0 + cw - 1, d, 14, f + 2, 4);
  // Las llaves se usan sobre la trampilla.
  for (const i of [0, 1] as Who[]) low.go(i, 1, cw - 2, 1, 14 - f + 1);
  low.both(1, cw - 2);
  ctx.finish(low, Math.max(1, cw - 3), cw + reach);
}

/** El suelo de cada uno lo sostiene el otro: hay que andar a la par. */
export function livingBridge(ctx: Ctx, d: Dir): void {
  const { L } = ctx;
  const { rng, t } = L;
  const fu = rng.int(6, 8);
  const top = rng.int(2, fu - 3);
  const x0 = d > 0 ? 1 : 30;
  const up = new Lane(L, x0, d, fu, top, 1);
  const low = new Lane(L, x0, d, 14, fu + 1, 4);
  L.carve(1, top, 30, fu - 1);
  L.carve(1, fu + 1, 30, 13);
  const lanes = rng.chance(0.5) ? [up, low] : [low, up];
  L.spawns = { p1: { col: lanes[0].col(1), row: lanes[0].f - 1 }, p2: { col: lanes[1].col(1), row: lanes[1].f - 1 } };
  const start = 3;
  const rw = rng.int(2, 3);
  const n = Math.floor((rw === 3 ? rng.int(15, 18) : rng.int(14, 16)) / rw);
  const at = (j: number) => start + j * rw;
  const isle = rng.int(1, n - 3);
  const end = at(n);
  up.fill(start, 0, end - start, 1, '.');
  low.pit(start, end - start);
  for (const s of lanes) s.fill(at(isle), 0, rw, 1, '#');
  const lead = rng.int(0, 1) as Who;
  // En la isla hay que parar: uno abre, el otro pasa y le devuelve el favor.
  const [front, rear] = [lanes[lead], lanes[1 - lead]];
  const post = rear.button(at(isle) + rw - 1);
  const favor = front.button(at(isle + 1) + 1);
  L.trig(pressed(post), open(gate(front, at(isle + 1))), 0, false);
  L.trig(pressed(favor), open(gate(rear, at(isle + 1))), 0, false);
  lanes.forEach((s, i) => {
    const other = lanes[1 - i];
    for (let j = -1; j <= n; j++) {
      const from = Math.max(0, j - 1);
      const to = Math.min(n - 1, j + 1);
      const z = j < 0 ? s.rect(0, 1, start, s.head) : s.rect(at(j), 1, j < n ? rw : 5, s.head);
      L.trig({ type: 'onZoneEnter', rect: z }, solid(other.rect(at(from), 0, (to - from + 1) * rw)), 0, false);
    }
  });
  // Lo que pisas tú le pincha al otro.
  const cruel = rng.int(0, 1);
  const stab = (j: number, i: number) => {
    lanes[i].zone(at(j) + rw - 1, 1, 1, 3, spikes(lanes[i].rect(at(j + 1), 1)), up.lerp(7, 2), { who: i === 0 ? 'p1' : 'p2' });

  };
  stab(isle > 2 ? 1 : isle + 2, cruel);
  if (t > 0.45 && isle > 2 && isle + 3 < n) stab(isle + 2, 1 - cruel);
  for (let j = 0; j < n; j++) {
    if (j === isle + 1) {
      rear.go(rival(lead), at(isle) + rw - 1);
      front.go(lead, at(j) + 1);
      rear.go(rival(lead), at(j) + 1, rw - 1);
      continue;
    }
    front.go(lead, at(j), rw);
    rear.go(rival(lead), at(j), rw);
  }
  // El de arriba baja al final.
  up.fill(end + 2, 0, 28 - end, 1, '.');
  const upWho = lanes[0] === up ? 0 : 1;
  low.go(rival(upWho as Who), end, 2);
  up.go(upWho as Who, end, 2);
  low.go(upWho as Who, end, 5);
  ctx.finish(low, end + 4, 30);
}

/** Uno cruza y el otro, desde la cabina, le va poniendo el camino. */
export function guide(ctx: Ctx, d: Dir): void {
  const { L } = ctx;
  const { rng, t } = L;
  const fb = rng.int(5, 7);
  const booth = new Lane(L, d > 0 ? 1 : 30, d, fb, rng.int(2, fb - 3), 1);
  const run = new Lane(L, booth.x0, d, 14, fb + 1, 4);
  const who = rng.int(0, 1) as Who;
  const helper = rival(who);
  L.carve(1, booth.top, 30, fb - 1);
  L.carve(1, fb + 1, 30, 13);
  const spawn = [{ col: run.col(1), row: 13 }, { col: booth.col(1), row: fb - 1 }];
  L.spawns = who === 0 ? { p1: spawn[0], p2: spawn[1] } : { p1: spawn[1], p2: spawn[0] };
  const count = ctx.tight > 0.25 ? 2 : 3;
  const kinds: string[] = [];
  for (let i = 0; i < count; i++) kinds.push(rng.pick(['puente', 'muro', 'pinchos', 'escalera'].filter((k) => k !== kinds[i - 1])));
  /** Qué botón corresponde a cada estorbo: no van en orden. */
  const order = rng.pick([[1, 0, 2], [2, 1, 0], [1, 2, 0], [0, 2, 1], [2, 0, 1]]).filter((b) => b < count);
  const step = rng.int(4, 5);
  const posts = Array.from({ length: count }, (_, i) => 4 + i * step);
  const buttons = posts.map((x) => holdButton(booth, x, t > 0.55));
  let x = 3;
  const plan: Array<() => void> = [];
  for (let i = 0; i < count; i++) {
    const b = buttons[order[i]];
    const kind = kinds[i];
    const at = x;
    let w = 0;
    if (kind === 'puente') {
      w = rng.int(5, 6);
      run.pit(at, w);
      L.trig(pressed(b), solid(run.rect(at, 0, w)), 0, false);
    } else if (kind === 'muro') {
      w = 1;
      L.trig(pressed(b), open(gate(run, at)), 0, false);
    } else if (kind === 'pinchos') {
      w = 5;
      run.fill(at, 1, w, 1, '^');
      L.trig(pressed(b), open(run.rect(at, 1, w)), 0, false);
    } else {
      w = 3;
      run.fill(at + 2, 1, 1, 4, '#');
      L.trig(pressed(b), solid(run.rect(at, 2)), 0, false);
    }
    plan.push(() => {
      booth.go(helper, posts[order[i]]);
      run.go(who, at + w, 2);
    });
    x = at + w + 2;
    const before = L.plan.length;
    const r = ctx.fillLane(run, x, 23, { solo: who, max: 1 });
    const extra = L.plan.splice(before);
    plan.push(() => L.plan.push(...extra));
    x = Math.max(x, r.x);
  }
  // Entre los botones buenos hay uno que solo hace daño.
  if (t > 0.25) {
    const bad = booth.button(posts[rng.int(0, 1)] + 2);
    L.trig(pressed(bad), spikes(booth.rect(posts[0] + 1, 1)), 6);
  }
  plan.forEach((f) => f());
  const exit = Math.max(x + 1, posts[count - 1] + 2);
  const free = run.button(x);
  const lid = gate(booth, exit);
  L.trig(pressed(free), open(lid));
  booth.fill(exit + 1, 0, 3, 1, '.');
  booth.fill(exit + 4, 1, 30, booth.head, '#');
  run.go(who, x);
  booth.go(helper, exit, 4, -5, 9);
  ctx.finish(run, exit + 4, 30);
}

/** Arriba hay una caja; abajo, quien la necesita. */
export function freight(ctx: Ctx, d: Dir): void {
  const { L } = ctx;
  const { rng } = L;
  const fu = rng.int(6, 8);
  const up = new Lane(L, d > 0 ? 1 : 30, d, fu, rng.int(2, fu - 3), 1);
  const low = new Lane(L, up.x0, d, 14, fu + 1, 4);
  L.carve(1, up.top, 30, fu - 1);
  L.carve(1, fu + 1, 30, 13);
  const upper = rng.int(0, 1) as Who;
  const lower = rival(upper);
  const spawn = [{ col: up.col(1), row: fu - 1 }, { col: low.col(1), row: 13 }];
  L.spawns = upper === 0 ? { p1: spawn[0], p2: spawn[1] } : { p1: spawn[1], p2: spawn[0] };
  const a = ctx.fillLane(up, 3, 11, { solo: upper, max: 1 });
  const b = ctx.fillLane(low, 3, 13, { solo: lower, max: 1 });
  const at = a.x + 1;
  const box = up.box(at);
  const chute = Math.max(at + 2, b.x + 2);
  up.fill(chute, 0, 1, 1, '.');
  low.go(lower, chute - 2);
  up.go(upper, chute - 1, 1, 1, 2);
  L.plan.pop();
  L.plan.push({ who: upper, col: low.col(chute, 1), row: 13, w: 1, h: 1, box });
  const kind = rng.pick(['escalon', 'boton', 'puente']);
  ctx.parts.push(`montacargas-${kind}`);
  let x = chute + 3;
  if (kind === 'escalon') {
    low.fill(x, 1, 2, 3, '#');
    low.go(lower, x - 1, 1, 1, 1, { box });
    low.zone(x + 1, 4, 1, 2, spikes(low.rect(x + 3, 1)), low.lerp(20, 8));
    x += 5;
  } else if (kind === 'boton') {
    const weight = low.button(x, 0);
    const door = gate(low, x + 2);
    L.trig(pressed(weight), open(door), 0, false);
    L.trig(pressed(weight), spikes(low.rect(x - 1, 1)), low.lerp(26, 12));
    low.go(lower, x, 1, 0, 1, { box });
    x += 4;
  } else {
    low.fill(x, 0, 5, 1, '^');
    low.go(lower, x, 1, 0, 1, { box });
    low.zone(x + 1, 1, 1, 4, spikes(low.rect(x + 6, 1)), low.lerp(14, 6));
    x += 7;
  }
  low.go(lower, x, 1);
  const free = low.button(x);
  const lid = gate(up, Math.max(chute + 2, x));
  const exit = Math.max(chute + 2, x);
  L.trig(pressed(free), open(lid));
  up.fill(exit + 1, 0, 3, 1, '.');
  up.fill(exit + 4, 1, 30, up.head, '#');
  up.go(upper, exit, 4, -8, 11);
  ctx.finish(low, exit + 4, 30);
}

/** Algo sube desde el fondo (o baja del techo): hay que huir los dos. */
export function escape(ctx: Ctx, d: Dir, down: boolean): void {
  const { L } = ctx;
  const { rng, t } = L;
  L.together = true;
  const lo = 1 + rng.int(0, 3);
  const hi = 30 - rng.int(0, 3);
  const W = hi - lo + 1;
  const lane = (dir: Dir, row: number) => new Lane(L, dir > 0 ? lo : hi, dir, row, 2, row === 14 ? 4 : 1);
  const slack = 1.75 - 0.4 * t;
  const danger = (dist: number, from: number, to: number, z: TileRect): void => {
    // La del techo empieza pegada a sus cabezas: les da media planta de ventaja.
    const bit = L.trig({ type: 'onZoneEnter', rect: z }, open(), down ? W * 5 : 20);
    L.movers.push({
      id: `m${L.movers.length + 1}`,
      kind: 'spikes',
      fromCol: lo, fromRow: from, toCol: lo, toRow: to,
      w: W, h: 1,
      periodTicks: Math.round((dist / 6.5) * 60 * slack),
      phaseTicks: 0,
      triggerBit: bit,
      motion: 'once',
      hidden: true,
      dir: down ? 'down' : 'up',
    });
  };
  if (down) {
    const floors = rng.pick([[6, 10, 14], [5, 9, 14], [5, 10, 14], [6, 10, 14]]);
    L.carve(lo, 2, hi, 13);
    let dir = d;
    let dist = 0;
    floors.forEach((row, k) => {
      const s = lane(dir, row);
      const lastOne = k === floors.length - 1;
      const from = k === 0 ? 4 : 3;
      if (!lastOne) {
        s.fill(0, 0, W, 1, '#');
        s.fill(W - 3, 0, 3, 1, '.');
      }
      if (k === 0) L.spawns = { p1: { col: s.col(1), row: row - 1 }, p2: { col: s.col(2), row: row - 1 } };
      const goalRoom = lastOne ? 7 : 4;
      let x = from;
      while (x + 6 < W - goalRoom) {
        const kind = rng.pick(['pincho', 'hoyo', 'trampa', 'nada', 'trampa']);
        if (kind === 'pincho') s.fill(x + 2, 1, 1, 1, '^');
        else if (kind === 'hoyo') s.pit(x + 2, 2);
        else if (kind === 'trampa' && L.triggers.length < 20) s.trapPit(x + 2, 2, [x + 1, 1, 1, 3], s.lerp(8, 3));
        x += rng.int(5, 7);
        s.both(x - 1, 2);
      }
      dist += W;
      if (lastOne) {
        s.both(W - 6, 2);
        ctx.finish(s, W - 7, W, false);
      } else {
        dir = -dir as Dir;
        lane(dir, floors[k + 1]).both(0, 3);
      }
    });
    danger(dist + 6, 1, 12, lane(d, floors[0]).rect(4, 1, 2, 3));
    return;
  }
  L.carve(lo, 2, hi, 15);
  L.carve(lo, 16, hi, 16, '^');
  L.carve(1, 15, 5, 17, '#');
  L.carve(26, 15, 30, 17, '#');
  let dir = d;
  let row = 14;
  let x = 5;
  let dist = 0;
  const base = lane(dir, 14);
  base.fill(0, -3, 5, 4, '#');
  L.spawns = { p1: { col: base.col(1), row: 13 }, p2: { col: base.col(2), row: 13 } };
  const goalRow = rng.int(5, 6);
  let thorny = false;

  while (row > goalRow || x < 6) {
    const rise = Math.min(row - goalRow, rng.pick([1, 1, 2, 2]));
    // Tras un pincho en el borde, el salto ya es una columna más largo.
    const gap = thorny ? 1 : rise === 2 ? rng.int(1, 2) : rng.int(2, t > 0.6 ? 3 : 2);
    const w = rng.int(4, 5);
    if (x + gap + w > W - 4) {
      // Junto a la pared se da la vuelta, dos filas más arriba cada vez.
      if (row - 4 < goalRow) break;
      dir = -dir as Dir;
      const e = W - x;
      row -= 2;
      const s = lane(dir, row);
      s.fill(e - (thorny ? 3 : 4), 0, 3, 1, '#');
      s.both(e - (thorny ? 3 : 4), 3);
      thorny = false;
      dist += 6;
      row -= 2;
      const s2 = lane(dir, row);
      s2.fill(e, 0, 4, 1, '#');
      s2.both(e, 4);
      x = e + 4;
      dist += 6;
      continue;
    }
    row -= rise;
    const s = lane(dir, row);
    const at = x + gap;
    s.fill(at, 0, w, 1, '#');
    const g = L.triggers.length < 18 ? rng.pick(['fragil', 'pincho', 'pincho', 'nada', 'nada']) : 'nada';
    if (g === 'fragil') {
      thorny = false;
      s.zone(at, 1, w, 1, open(s.rect(at, 0, w)), s.lerp(50, 34));
      ctx.parts.push('escalon-fragil');
    } else {
      thorny = g === 'pincho';
      if (thorny) s.zone(at, 1, 2, 2, spikes(s.rect(at + w - 1, 1)), s.lerp(16, 8));
      s.both(at, g === 'pincho' ? w - 1 : w);
    }
    x = at + w;
    dist += gap + w + 2;
    if (row === goalRow) break;
  }
  const s = lane(dir, row);
  if (x + 7 > W || row !== goalRow) {
    ctx.failed = true;
    return;
  }
  s.fill(x, 0, 7, 1, '#');
  danger(dist + 6, 17, goalRow + 1, base.rect(5, 1, 2, 6));
  ctx.finish(s, x, x + 7, false);
}
