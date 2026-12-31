/**
 * Partida en red simulada, sin navegador: Host e Invitado se hablan con el protocolo real a
 * través de una red con retraso, jitter y pérdidas. Comprueba que el Invitado juega fluido y
 * que lo que ve en su pantalla es lo que ocurre en el Host.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { mock } from 'node:test';
import { FIXED_DT, PhysicsSim } from '../src/engine/PhysicsSim.ts';
import { betweenTicks, tickBetween } from '../src/game/FrameBlend.ts';
import { GuestPredictor } from '../src/game/GuestPredictor.ts';
import { PartnerView } from '../src/game/PartnerView.ts';
import { emptyInput, inputFromBits, type InputState } from '../src/input/InputTypes.ts';
import { GRID_COLS, GRID_ROWS, type LevelDefinition } from '../src/levels/LevelSchema.ts';
import { encodeInput, encodeSnapshot, parseMessage } from '../src/net/GameTransport.ts';
import { InputQueue } from '../src/net/InputQueue.ts';
import { Reconnector } from '../src/net/Reconnector.ts';
import { decodeRecording } from './levelgen/solver.ts';
import { nearbyRecovery, onlineRecovery } from './netplay/rejoin.ts';
import { Link, Phone, now, run } from './netplay/twoPhones.ts';

interface Net {
  /** Retraso de ida, en ticks de 60 Hz. */
  delay: number;
  jitter: number;
  loss: number;
  /** Ticks entre envíos: 1 por el canal rápido, 2 si solo hay uno fiable. */
  every: 1 | 2;
}

interface Frame {
  host: PhysicsSim;
  guest: GuestPredictor;
  /** Dónde ve el Invitado a P1. */
  partner: { x: number; y: number } | null;
  /** Dónde ve cada caja. */
  boxes: Array<{ x: number; y: number }>;
}

let seed = 1;
function random(): number {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
}

function play(
  level: LevelDefinition,
  net: Net,
  ticks: number,
  p1: (tick: number) => InputState,
  p2: (tick: number) => InputState,
  onFrame?: (f: Frame, tick: number) => void
): PhysicsSim {
  seed = 7;
  const host = new PhysicsSim(level);
  const inputs = new InputQueue();
  const guest = new GuestPredictor(level);
  const view = new PartnerView();
  const toHost: Array<{ at: number; msg: string }> = [];
  const toGuest: Array<{ at: number; msg: string }> = [];
  const send = (pipe: typeof toHost, now: number, msg: string) => {
    if (random() >= net.loss) pipe.push({ at: now + net.delay + random() * net.jitter, msg });
  };
  const arrived = (pipe: typeof toHost, now: number) => {
    const ready = pipe.filter((m) => m.at <= now).sort((a, b) => a.at - b.at);
    for (const m of ready) pipe.splice(pipe.indexOf(m), 1);
    return ready.map((m) => parseMessage(m.msg));
  };

  for (let t = 0; t < ticks && host.phase === 'playing' && host.deaths === 0; t++) {
    for (const msg of arrived(toHost, t)) {
      if (msg?.kind === 'input' && msg.history) inputs.push(msg.history.firstSeq, msg.history.bits);
    }
    const p1Input = p1(host.currentTick);
    host.step(p1Input, inputs.next(), FIXED_DT);
    if (t % net.every === 0) {
      const link = { serial: t, run: 1, levelId: level.id, ackSeq: inputs.ackSeq, p1Input };
      send(toGuest, t, encodeSnapshot(host.exportNetState(), link));
    }

    for (const msg of arrived(toGuest, t)) {
      if (msg?.kind === 'snapshot' && msg.detail && guest.receive(msg.detail)) view.receive(msg.detail, level);
    }
    guest.decay(FIXED_DT);
    guest.reconcile(level);
    const own = p2(guest.sim.currentTick);
    guest.advance(own);
    if (t % net.every === 0) send(toHost, t, encodeInput(own, guest.outgoing()));
    const partner = view.update(FIXED_DT, guest.sim.currentTick, guest.isStacking(), guest.displayed(0));
    const boxes = guest.sim.boxes.map((_, i) => view.boxAt(i, FIXED_DT, guest.isHandling(i), guest.displayedBox(i)));
    onFrame?.({ host, guest, partner, boxes }, t);
  }
  return host;
}

// 1. El Invitado juega guiándose por el tick que ve. Si su pantalla no fuera fiel al Host,
// estas partidas ganadoras (trampas, hielo, viento, gravedad, subirse encima...) fallarían.
const levels = ['theme1_dungeon', 'theme2_factory', 'theme3_ice', 'theme4_gravity', 'theme5_inferno'].flatMap(
  (f) => JSON.parse(readFileSync(resolve(process.cwd(), `src/levels/${f}.json`), 'utf-8')) as LevelDefinition[]
);
const solutions = JSON.parse(readFileSync(resolve(process.cwd(), 'scripts/level-solutions.json'), 'utf-8')) as Array<{
  id: number;
  solutions: string[];
}>;
for (const delay of [1, 4]) {
  const failed: number[] = [];
  for (const level of levels) {
    const rec = decodeRecording(solutions.find((s) => s.id === level.id)!.solutions[0]);
    const at = (shift: number) => (tick: number) => inputFromBits(((rec[tick] ?? 0) >> shift) & 7);
    if (play(level, { delay, jitter: 0, loss: 0, every: 1 }, rec.length + 60, at(0), at(3)).phase !== 'won') failed.push(level.id);
  }
  // Con más retraso, P1 cambia de rumbo o activa trampas antes de que el Invitado pueda saberlo
  const allowed = delay === 1 ? 0 : 20;
  assert.ok(failed.length <= allowed, `Con ${delay} ticks de retraso fallan los niveles ${failed.join(', ')}`);
  console.log(`✓ Invitado con ${Math.round((delay * 2000) / 60)} ms de ida y vuelta: ${200 - failed.length}/200 niveles superados`);
}

// 2. Con una red móvil mala, el personaje del Invitado nunca retrocede ni da saltos.
const flat: LevelDefinition = {
  id: 1,
  themeId: 'dungeon',
  name: 'Llano',
  grid: Array.from({ length: GRID_ROWS }, (_, r) =>
    r === 15 ? '#'.repeat(GRID_COLS) : r === 14 ? `#${'.'.repeat(GRID_COLS - 3)}G#` : `#${'.'.repeat(GRID_COLS - 2)}#`
  ),
  spawns: { p1: { col: 20, row: 14 }, p2: { col: 2, row: 14 } },
  buttons: [],
  triggers: [],
};
const runRight = (t: number): InputState => ({ left: false, right: t % 240 < 120, jump: t % 60 > 30 && t % 60 < 45 });
const runBoth = (t: number): InputState => ({ ...runRight(t), left: t % 240 >= 120 });
let prevX: number | null = null;
let worstStep = 0;
play(flat, { delay: 5, jitter: 3, loss: 0.03, every: 1 }, 3600, () => emptyInput(), runBoth, ({ guest }, tick) => {
  const { x } = guest.displayed(1);
  if (prevX !== null && tick > 40) worstStep = Math.max(worstStep, Math.abs(x - prevX));
  prevX = x;
});
assert.ok(worstStep < 5, `El Invitado da saltos de ${worstStep.toFixed(1)} px por frame (andando son 3,25)`);
console.log(`✓ Red mala (170–270 ms, 3 % de pérdida): movimiento propio continuo, máximo ${worstStep.toFixed(1)} px por frame`);

// 2b. Con esa misma red, al compañero se le ve hacer lo que hizo: sin pasarse de largo ni volver.
let prevPartner: number | null = null;
let impossible = 0;
let frames = 0;
play(flat, { delay: 5, jitter: 3, loss: 0.03, every: 1 }, 3600, (t) => runBoth(t % 97 < 48 ? t : t + 120), () => emptyInput(), ({ partner }, tick) => {
  if (!partner || tick <= 40) return;
  if (prevPartner !== null) {
    frames++;
    if (Math.abs(partner.x - prevPartner) > 4.9) impossible++;
  }
  prevPartner = partner.x;
});
assert.ok(frames > 3000 && impossible / frames < 0.02, `El compañero va a tirones en ${impossible} de ${frames} frames`);
console.log(`✓ Red mala: el compañero se ve continuo (${((100 * impossible) / frames).toFixed(1)} % de frames bruscos)`);

// 2c. Con la misma red, cuanto más a menudo se envía, menos retraso lleva lo que se ve del compañero.
const partnerLag = (every: 1 | 2): number => {
  const drawn: number[] = [];
  const real: number[] = [];
  play(flat, { delay: 3, jitter: 1, loss: 0, every }, 1200, runBoth, () => emptyInput(), ({ host, partner }) => {
    real.push(host.players[0].x);
    drawn.push(partner?.x ?? 0);
  });
  const error = (lag: number) => {
    let sum = 0;
    for (let i = 300; i < drawn.length; i++) sum += Math.abs(drawn[i] - real[i - lag]);
    return sum;
  };
  return Array.from({ length: 20 }, (_, lag) => lag).reduce((best, lag) => (error(lag) < error(best) ? lag : best), 0);
};
const lags = [partnerLag(1), partnerLag(2)];
assert.ok(lags[0] < lags[1] && lags[0] <= 6, `El compañero se ve con ${lags.join(' y ')} ticks de retraso`);
console.log(`✓ Retraso del compañero: ${lags[0]} ticks enviando a 60 Hz, ${lags[1]} a 30 Hz (la red tarda 3)`);

// 2d. En una pantalla de 90 o 120 Hz la física sigue a 60: lo dibujado debe avanzar lo mismo en cada
// frame, y quien empuja una caja no puede separarse de ella ni meterse dentro.
const crate: LevelDefinition = { ...flat, boxes: [{ id: 'c1', col: 5, row: 14 }] };
const spread = (list: number[], skip = 10) => {
  const steps = list.slice(skip).map((v, i) => v - list[i + skip - 1]);
  return Math.max(...steps) - Math.min(...steps);
};
for (const hz of [90, 120]) {
  const runner = new PhysicsSim(crate);
  let from = { player: { x: 0, y: 0 }, box: { x: 0, y: 0 }, tick: 0 };
  let acc = 0;
  const drawnX: number[] = [];
  const drawnBox: number[] = [];
  const drawnTicks: number[] = [];
  for (let frame = 0; frame < hz * 2.5; frame++) {
    acc += 1 / hz;
    while (acc >= FIXED_DT) {
      acc -= FIXED_DT;
      const [player, box] = [runner.players[1], runner.boxes[0]];
      from = { player: { x: player.x, y: player.y }, box: { x: box.x, y: box.y }, tick: runner.currentTick };
      runner.step(emptyInput(), inputFromBits(2), FIXED_DT);
    }
    drawnX.push(betweenTicks(from.player, runner.players[1], acc / FIXED_DT).x);
    drawnBox.push(betweenTicks(from.box, runner.boxes[0], acc / FIXED_DT).x);
    drawnTicks.push(tickBetween(from.tick, runner.currentTick, acc / FIXED_DT));
  }
  const pushing = hz; // Al cabo de 1 s ya va empujando
  assert.ok(runner.boxes[0].x > 8 * 30, 'La caja no se ha movido');
  assert.ok(spread(drawnX, pushing) < 0.01 && spread(drawnBox, pushing) < 0.01, `A ${hz} Hz el movimiento va a tirones`);
  assert.ok(spread(drawnTicks) < 0.001, `A ${hz} Hz las plataformas van a tirones`);
  const gaps = drawnBox.slice(pushing).map((x, i) => x - drawnX[i + pushing]);
  assert.ok(Math.max(...gaps) - Math.min(...gaps) < 0.01, `A ${hz} Hz la caja se separa de quien la empuja`);
}
assert.deepEqual(betweenTicks({ x: 0, y: 0 }, { x: 300, y: 0 }, 0.5), { x: 300, y: 0 }, 'Una reaparición no se desliza');
console.log('✓ Pantallas de 90 y 120 Hz: avance idéntico en todos los frames, también al empujar una caja');

// 2e. Por la red, la caja se ve pegada a quien la empuja: la mueva el Invitado o el Host.
const pushAndBack = (t: number): InputState => ({ left: t % 200 >= 150, right: t % 200 < 150, jump: false });
for (const mover of ['el Invitado', 'el Host']) {
  const own = mover === 'el Invitado';
  const room: LevelDefinition = own ? crate : { ...crate, spawns: { p1: { col: 2, row: 14 }, p2: { col: 27, row: 14 } } };
  let last: number | null = null;
  let step = 0;
  let overlap = 0;
  let moved = 0;
  play(room, { delay: 4, jitter: 2, loss: 0.02, every: 1 }, 500, own ? () => emptyInput() : pushAndBack, own ? pushAndBack : () => emptyInput(), ({ guest, partner, boxes }, tick) => {
    const who = own ? guest.displayed(1) : partner;
    if (!who || tick <= 40) return;
    if (last !== null) {
      step = Math.max(step, Math.abs(boxes[0].x - last));
      moved += Math.abs(boxes[0].x - last);
    }
    last = boxes[0].x;
    overlap = Math.max(overlap, Math.min(who.x + 22 - boxes[0].x, boxes[0].x + 26 - who.x));
  });
  assert.ok(moved > 200, `La caja que empuja ${mover} no se mueve (${moved.toFixed(0)} px)`);
  assert.ok(step < 5 && overlap < 3, `Si empuja ${mover}, la caja da saltos de ${step.toFixed(1)} px o se solapa ${overlap.toFixed(1)} px`);
  console.log(`✓ Caja empujada por ${mover} con 130–200 ms: máximo ${step.toFixed(1)} px por frame, solape ${Math.max(0, overlap).toFixed(1)} px`);
}

// 3. La cola del Host absorbe un corte sin quedarse con retraso, y no pierde pulsaciones.
const queue = new InputQueue();
queue.push(0, [2, 2]);
for (let i = 0; i < 12; i++) queue.next();
assert.deepEqual(queue.next(), inputFromBits(2), 'Durante un corte breve se mantiene el último input');
for (let i = 0; i < 30; i++) queue.next();
assert.deepEqual(queue.next(), emptyInput(), 'Durante un corte largo se sueltan los botones');
let seq = 2;
queue.push(seq, Array(12).fill(2));
seq += 12;
let jumps = 0;
for (let i = 0; i < 400; i++) {
  queue.push(seq, [i % 50 === 0 ? 6 : 2]);
  seq++;
  if (queue.next().jump) jumps++;
}
assert.ok(seq - 1 - queue.ackSeq <= 2, `La cola conserva ${seq - 1 - queue.ackSeq} ticks de retraso`);
assert.equal(jumps, 8, 'Al acortar la cola no se puede perder ningún salto');
queue.push(3, [4]);
assert.equal(queue.next().jump, false, 'Un input repetido o atrasado se ignora');
console.log('✓ Cola de inputs: recupera el ritmo tras un corte sin perder saltos');

// 4. Tras un corte se insiste hasta agotar el plazo, y un intento fallido no lo alarga.
mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
const attempts: number[] = [];
let gaveUpAt = -1;
const reconnector: Reconnector = new Reconnector({
  windowMs: 20_000,
  retryMs: 1500,
  attempt: () => {
    attempts.push(Date.now());
    reconnector.attemptFailed();
    reconnector.attemptFailed(); // Nearby avisa dos veces del mismo fallo
  },
  onTick: () => {},
  onGiveUp: () => (gaveUpAt = Date.now()),
});
reconnector.start();
reconnector.start();
for (let i = 0; i < 400; i++) mock.timers.tick(100);
assert.deepEqual(attempts, Array.from({ length: 14 }, (_, i) => i * 1500), 'Un intento cada 1,5 s, sin solaparse');
assert.equal(gaveUpAt, 20_000, 'El plazo no se alarga con cada fallo');
reconnector.start();
reconnector.stop();
const before = attempts.length;
mock.timers.tick(60_000);
assert.equal(attempts.length, before, 'Tras reconectar no quedan reintentos pendientes');
mock.timers.reset();
console.log('✓ Reconexión: insiste cada 1,5 s dentro de un plazo único');

// 5. Dos partidas completas y un corte breve: los dos se paran, se avisa y se sigue donde estaba.
const player = { unlockedLevel: 200, playerName: 'Prueba' };
function connect(): { link: Link; host: Phone; guest: Phone } {
  const link = new Link();
  const host = new Phone();
  const guest = new Phone();
  host.session.startHost(link.host, 1, player);
  guest.session.startGuest(link.guest, player);
  run(2, link, [host, guest]);
  return { link, host, guest };
}
for (const cutS of [2, 4, 6]) {
  const { link, host, guest } = connect();
  const start = host.worldTick();
  link.cut = true;
  run(cutS, link, [host, guest]);
  const alone = (host.worldTick() - start) / 60;
  assert.ok(alone < 0.5, `Con un corte de ${cutS} s, el Host juega solo ${alone.toFixed(1)} s`);
  assert.ok(host.hud?.waitingLink && guest.hud?.waitingLink, 'Los dos móviles deben avisar de que falta señal');
  link.cut = false;
  const back = host.worldTick();
  run(1, link, [host, guest]);
  assert.ok(host.worldTick() - back > 45, 'Al volver la señal la partida sigue sola');
  assert.ok(!host.hud?.waitingLink && !guest.hud?.waitingLink, 'El aviso se quita al volver la señal');
  assert.equal(host.silentAt ?? guest.silentAt, null, 'Un corte breve no obliga a reconectar');
}
console.log('✓ Cortes de 2 a 6 s: los dos móviles esperan y siguen sin reconectar');

// 5a. Con la irregularidad normal de una red móvil, el Host no se para.
{
  const { link, host, guest } = connect();
  const start = host.worldTick();
  let frame = 0;
  run(20, link, [host, guest], () => {
    link.cut = frame++ % 60 < 15; // Un hueco de 250 ms cada segundo
  });
  const lost = 20 - (host.worldTick() - start) / 60;
  assert.ok(lost < 0.1, `El Host se para ${lost.toFixed(1)} s de 20 con huecos cortos`);
}

// 5b. Una pausa larga no es un corte, ni al reanudar.
{
  const { link, host, guest } = connect();
  guest.session.setPaused(true);
  run(20, link, [host, guest]);
  assert.ok(host.hud?.remotePaused && !host.hud.waitingLink, 'En pausa no falta señal');
  guest.session.setPaused(false);
  let warned = false;
  run(1, link, [host, guest], () => (warned ||= !!host.hud?.waitingLink || !!guest.hud?.waitingLink));
  assert.ok(!warned, 'Al quitar la pausa no debe saltar el aviso');
}

// 5c. Se recupera la conexión con un móvil en segundo plano: el otro no juega contra nadie.
for (const away of ['host', 'guest'] as const) {
  const phones = connect();
  phones[away].hidden = true;
  phones.host.session.detach();
  phones.guest.session.detach();
  const link = new Link();
  phones.host.session.reattachHost(link.host, player);
  phones.guest.session.reattachGuest(link.guest, player);
  const start = phones.host.worldTick();
  run(10, link, [phones.host, phones.guest]);
  assert.ok((phones.host.worldTick() - start) / 60 < 0.5, 'El Host juega solo con el Invitado en segundo plano');
  assert.ok(phones[away === 'host' ? 'guest' : 'host'].hud?.waitingLink, 'Falta el aviso de que se espera al otro');
}

// 5d. Se vuelve de segundo plano con la conexión muerta: se nota enseguida; si está viva, no se toca.
for (const dead of [true, false]) {
  const { link, host, guest } = connect();
  guest.session.setPaused(true);
  run(0.2, link, [host, guest]);
  guest.hidden = true;
  link.cut = dead;
  run(30, link, dead ? [guest] : [host, guest]);
  guest.hidden = false;
  const back = now();
  run(10, link, dead ? [guest] : [host, guest]);
  if (!dead) assert.equal(guest.silentAt, null, 'Con la conexión viva no hay que reconectar al volver');
  else assert.ok(guest.silentAt! - back < 2500, `Al volver se tarda ${(guest.silentAt! - back) / 1000} s en notar el corte`);
}
console.log('✓ Segundo plano: nadie juega solo y, al volver, un corte se nota en 2 s');

// 5e. Tras reconectar a mitad de nivel, las cajas, llaves y palancas están en el mismo sitio en los dos móviles.
let movedObjects = 0;
let worstBox = 0;
for (const level of levels.filter((l) => l.boxes?.length || l.keys?.length || l.levers?.length)) {
  const rec = decodeRecording(solutions.find((s) => s.id === level.id)!.solutions[0]);
  const { host, guest } = connect();
  const worlds = [
    (host.session as unknown as { sim: PhysicsSim }).sim,
    (guest.session as unknown as { predictor: GuestPredictor }).predictor.sim,
  ];
  const objects = (w: PhysicsSim) => ({ boxes: w.boxes.map((b) => [b.x, b.y]), keys: w.keys, levers: w.leverRight });
  const play = new Link();
  host.session.detach();
  guest.session.detach();
  host.session.reattachHost(play.host, player);
  guest.session.reattachGuest(play.guest, player);
  host.session.selectLevel(level.id);
  worlds[0] = (host.session as unknown as { sim: PhysicsSim }).sim;
  const atStart = JSON.stringify(objects(worlds[0]));
  run((rec.length * 0.6) / 60, play, [host, guest], () => {
    host.input = inputFromBits((rec[worlds[0].currentTick] ?? 0) & 7);
    guest.input = inputFromBits(((rec[worlds[1].currentTick] ?? 0) >> 3) & 7);
  });
  if (JSON.stringify(objects(worlds[0])) !== atStart) movedObjects++;
  host.input = guest.input = emptyInput();
  play.cut = true;
  run(1, play, [host, guest]);
  host.session.detach();
  guest.session.detach();
  const again = new Link();
  host.session.reattachHost(again.host, player);
  guest.session.reattachGuest(again.guest, player);
  run(1.5, again, [host, guest]);
  const [real, seen] = worlds.map(objects);
  const apart = `Nivel ${level.id}: tras reconectar, los objetos no coinciden en los dos móviles`;
  assert.deepEqual([seen.keys, seen.levers], [real.keys, real.levers], apart);
  worstBox = Math.max(worstBox, ...real.boxes.map(([x, y], i) => Math.hypot(x - seen.boxes[i][0], y - seen.boxes[i][1])));
  assert.ok(worstBox < 0.1, `${apart} (${worstBox.toFixed(2)} px)`);
}
assert.ok(movedObjects >= 20, `Solo se han movido objetos en ${movedObjects} niveles: la prueba no comprueba nada`);
console.log(`✓ Reconexión a mitad de nivel: cajas, llaves y palancas coinciden en los dos móviles (${movedObjects} niveles, máximo ${worstBox.toFixed(3)} px)`);

// 6. Cuánto se tarda en volver a jugar desde que hay red otra vez.
mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
for (const [who, offline, medianS, worstS] of [
  ['el Host', ['host'], 7, 14],
  ['el Invitado', ['guest'], 3, 6],
  ['los dos', ['host', 'guest'], 7, 14],
] as const) {
  const waits: number[] = [];
  for (let cutMs = 7000; cutMs <= 45_000; cutMs += 500) waits.push(onlineRecovery(cutMs, offline));
  waits.sort((a, b) => a - b);
  const [median, worst] = [waits[waits.length >> 1], waits[waits.length - 1]];
  assert.ok(median <= medianS && worst <= worstS, `Si pierde la red ${who}, se tarda ${median} s, y hasta ${worst} s`);
  console.log(`✓ Pierde la red ${who}: se vuelve a jugar en ${median.toFixed(1)} s (peor caso, ${worst.toFixed(1)} s)`);
}
const nearbyWaits = [await nearbyRecovery({}), await nearbyRecovery({ unanswered: 1 }), await nearbyRecovery({ blindSearches: 1 })];
assert.ok(Math.max(...nearbyWaits) < 25, `Nearby se queda parado: ${nearbyWaits.join(', ')} s`);
mock.timers.reset();
console.log(`✓ Nearby: si la radio no contesta, se reintenta (${nearbyWaits.map((s) => s.toFixed(1)).join(', ')} s)`);
