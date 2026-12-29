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
import { GuestPredictor } from '../src/game/GuestPredictor.ts';
import { PartnerView } from '../src/game/PartnerView.ts';
import { emptyInput, inputFromBits, type InputState } from '../src/input/InputTypes.ts';
import { GRID_COLS, GRID_ROWS, type LevelDefinition } from '../src/levels/LevelSchema.ts';
import { encodeInput, encodeSnapshot, parseMessage } from '../src/net/GameTransport.ts';
import { InputQueue } from '../src/net/InputQueue.ts';
import { Reconnector } from '../src/net/Reconnector.ts';
import { decodeRecording } from './levelgen/solver.ts';

interface Net {
  /** Retraso de ida, en ticks de 60 Hz. */
  delay: number;
  jitter: number;
  loss: number;
}

interface Frame {
  host: PhysicsSim;
  guest: GuestPredictor;
  /** Dónde ve el Invitado a P1. */
  partner: { x: number; y: number } | null;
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
    if (t % 2 === 0) {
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
    if (t % 2 === 0) send(toHost, t, encodeInput(own, guest.outgoing()));
    const partner = view.update(FIXED_DT, guest.sim.currentTick, guest.isStacking(), guest.displayed(0));
    onFrame?.({ host, guest, partner }, t);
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
    if (play(level, { delay, jitter: 0, loss: 0 }, rec.length + 60, at(0), at(3)).phase !== 'won') failed.push(level.id);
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
play(flat, { delay: 5, jitter: 3, loss: 0.03 }, 3600, () => emptyInput(), runBoth, ({ guest }, tick) => {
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
play(flat, { delay: 5, jitter: 3, loss: 0.03 }, 3600, (t) => runBoth(t % 97 < 48 ? t : t + 120), () => emptyInput(), ({ partner }, tick) => {
  if (!partner || tick <= 40) return;
  if (prevPartner !== null) {
    frames++;
    if (Math.abs(partner.x - prevPartner) > 4.9) impossible++;
  }
  prevPartner = partner.x;
});
assert.ok(frames > 3000 && impossible / frames < 0.02, `El compañero va a tirones en ${impossible} de ${frames} frames`);
console.log(`✓ Red mala: el compañero se ve continuo (${((100 * impossible) / frames).toFixed(1)} % de frames bruscos)`);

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
