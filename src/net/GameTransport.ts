import type { GamePhase, PlayerNetState, SimNetState } from '../engine/PhysicsSim.ts';
import { inputFromBits, inputToBits, type InputState } from '../input/InputTypes.ts';

export type TransportState = 'idle' | 'hosting' | 'connecting' | 'connected' | 'disconnected' | 'error';

export type PingKind = 1 | 2 | 3;

/** Parte del snapshot que no existía en la v1.3.0: con ella el Invitado puede continuar la simulación. */
export interface SnapshotDetail {
  /** Número de snapshot, siempre creciente: descarta los que llegan tarde o repetidos. */
  serial: number;
  /** Cambia en cada reinicio o cambio de nivel. */
  run: number;
  levelId: number;
  /** Último tick de input del Invitado que el Host ya aplicó (-1 si ninguno). */
  ackSeq: number;
  p1Input: InputState;
  state: SimNetState;
}

export type NetMessage =
  | { kind: 'input'; input: InputState; history?: { firstSeq: number; bits: number[] } }
  | {
      kind: 'snapshot';
      p1x: number;
      p1y: number;
      p2x: number;
      p2y: number;
      trapBitmask: number;
      tick: number;
      detail?: SnapshotDetail;
    }
  | { kind: 'event'; event: 'LVL'; levelId: number }
  | { kind: 'event'; event: 'DIE'; deaths: number; who?: { playerId: 0 | 1; x: number; y: number } }
  /** `ticks`: duración del intento ganador; la v1.3.1 y anteriores no la envían. */
  | { kind: 'event'; event: 'WIN'; ticks?: number }
  | { kind: 'event'; event: 'VER'; version: string }
  | { kind: 'event'; event: 'RST' }
  /** El otro jugador ha salido a propósito: no hay que esperar a que vuelva. */
  | { kind: 'event'; event: 'BYE' }
  | { kind: 'event'; event: 'PRG'; unlockedLevel: number; playerName: string }
  | { kind: 'event'; event: 'PAU'; paused: boolean }
  | { kind: 'event'; event: 'PIN'; playerId: 0 | 1; ping: PingKind }
  | { kind: 'heartbeat'; phase: 'PING' | 'PONG' };

/** `relay`: a través de un servidor intermedio, porque los móviles no logran hablarse directamente. */
export type LinkRoute = 'lan' | 'direct' | 'relay' | 'nearby-wifi' | 'nearby-bluetooth' | 'unknown';

/** Lo que se espera a que salga la despedida antes de cortar. */
export const FAREWELL_MS = 300;

export interface GameTransport {
  readonly kind: 'peerjs' | 'nearby';
  /** Entrega garantizada y en orden: eventos de partida. */
  send(message: string): void;
  /**
   * Entrega inmediata, que puede perderse o desordenarse: inputs y snapshots. Un dato perdido
   * no debe frenar a los siguientes. Si el canal no lo permite, equivale a `send`.
   */
  sendFast(message: string): void;
  /** El canal rápido admite un mensaje por tick. Si no, se envía uno de cada dos. */
  readonly everyTick: boolean;
  /** Camino que siguen los datos, para enseñárselo al jugador. */
  route(): Promise<LinkRoute>;
  onMessage(handler: (line: string) => void): void;
  onStateChange(handler: (state: TransportState, detail?: string) => void): void;
  /** `farewell`: último mensaje, al que se le da tiempo de llegar antes de cerrar. */
  disconnect(farewell?: string): void;
}

export class LineFramer {
  private buffer = '';

  public push(chunk: string): string[] {
    this.buffer += chunk;
    const lines: string[] = [];
    let idx = this.buffer.indexOf('\n');
    while (idx !== -1) {
      const line = this.buffer.slice(0, idx).replace(/\r$/, '').trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (line.length > 0) {
        lines.push(line);
      }
      idx = this.buffer.indexOf('\n');
    }
    return lines;
  }

  public reset(): void {
    this.buffer = '';
  }
}

export function encodeInput(input: InputState, history?: { firstSeq: number; bits: readonly number[] }): string {
  const base = `I|${input.left ? 1 : 0}|${input.right ? 1 : 0}|${input.jump ? 1 : 0}`;
  return history ? `${base}|${history.firstSeq}|${history.bits.join('')}\n` : `${base}\n`;
}

const PHASES: readonly GamePhase[] = ['playing', 'respawning', 'won'];

/** Seis cifras significativas: más que suficiente para píxeles, y sin perder ceros exactos. */
function num(v: number): string {
  return String(Number(v.toPrecision(6)));
}

function encodePlayer(p: PlayerNetState): string {
  const flags =
    (p.facing > 0 ? 1 : 0) | (p.grounded ? 2 : 0) | (p.onIce ? 4 : 0) | (p.prevJump ? 8 : 0) | (p.alive ? 16 : 0);
  return [num(p.vx), num(p.vy), flags, num(p.coyoteTimer), num(p.jumpBufferTimer)].join(',');
}

/** Palancas, llaves y cajas; vacío en los niveles que no tienen. */
function encodeObjects({ boxes, objectBits }: SimNetState): string {
  if (boxes.length === 0 && objectBits === 0) return '';
  const position = (v: number) => String(Number(v.toFixed(3)));
  return [objectBits, ...boxes.flatMap((b) => [position(b.x), position(b.y), num(b.vy)])].join(',');
}

function parseObjects(text: string | undefined): Pick<SimNetState, 'boxes' | 'objectBits'> {
  const [objectBits = 0, ...values] = text ? text.split(',').map(Number) : [];
  const boxes: SimNetState['boxes'] = [];
  for (let i = 0; i + 2 < values.length; i += 3) boxes.push({ x: values[i], y: values[i + 1], vy: values[i + 2] });
  const valid = Number.isInteger(objectBits) && values.every(Number.isFinite);
  return valid ? { boxes, objectBits } : { boxes: [], objectBits: 0 };
}

export function encodeSnapshot(
  state: SimNetState,
  link: { serial: number; run: number; levelId: number; ackSeq: number; p1Input: InputState }
): string {
  const [p1, p2] = state.players;
  const pairs = (map: Record<number, number>) => Object.entries(map).map(([i, n]) => `${i}:${n}`).join(',');
  return (
    [
      'S',
      [p1.x, p1.y, p2.x, p2.y].map((v) => String(Number(v.toFixed(3)))).join(','),
      state.trapBitmask | 0,
      state.tick | 0,
      // La versión 1.3.0 y anteriores leen hasta aquí e ignoran el resto
      [
        link.serial,
        link.run,
        link.levelId,
        link.ackSeq,
        inputToBits(link.p1Input),
        PHASES.indexOf(state.phase),
        state.deaths,
        state.jumpCount,
        state.pressedBits,
        state.wasPressedBits,
      ].join(','),
      encodePlayer(p1),
      encodePlayer(p2),
      state.jumpTicks.join(','),
      pairs(state.pendingDelays),
      pairs(state.trapTicks),
      encodeObjects(state),
    ].join('|') + '\n'
  );
}

function parseNumbers(text: string | undefined, count: number): number[] | null {
  const values = (text ?? '').split(',').map(Number);
  return values.length === count && values.every(Number.isFinite) ? values : null;
}

function parsePairs(text: string | undefined): Record<number, number> {
  const out: Record<number, number> = {};
  for (const pair of text ? text.split(',') : []) {
    const [i, n] = pair.split(':').map(Number);
    if (Number.isFinite(i) && Number.isFinite(n)) out[i] = n;
  }
  return out;
}

function parsePlayer(x: number, y: number, text: string | undefined): PlayerNetState | null {
  const v = parseNumbers(text, 5);
  if (!v) return null;
  const flags = v[2];
  return {
    x,
    y,
    vx: v[0],
    vy: v[1],
    facing: flags & 1 ? 1 : -1,
    grounded: (flags & 2) !== 0,
    onIce: (flags & 4) !== 0,
    prevJump: (flags & 8) !== 0,
    alive: (flags & 16) !== 0,
    coyoteTimer: v[3],
    jumpBufferTimer: v[4],
  };
}

function parseSnapshotDetail(parts: string[], pos: number[], trapBitmask: number, tick: number): SnapshotDetail | undefined {
  if (parts.length < 9) return undefined;
  const link = parseNumbers(parts[4], 10);
  const p1 = parsePlayer(pos[0], pos[1], parts[5]);
  const p2 = parsePlayer(pos[2], pos[3], parts[6]);
  if (!link || !p1 || !p2) return undefined;
  return {
    serial: link[0],
    run: link[1],
    levelId: link[2],
    ackSeq: link[3],
    p1Input: inputFromBits(link[4]),
    state: {
      tick,
      phase: PHASES[link[5]] ?? 'playing',
      deaths: link[6],
      trapBitmask,
      players: [p1, p2],
      jumpCount: link[7],
      jumpTicks: parts[7] ? parts[7].split(',').map(Number).filter(Number.isFinite) : [],
      pendingDelays: parsePairs(parts[8]),
      trapTicks: parsePairs(parts[9]),
      pressedBits: link[8],
      wasPressedBits: link[9],
      ...parseObjects(parts[10]),
    },
  };
}

export function encodeLevelEvent(levelId: number): string {
  return `E|LVL|${levelId}\n`;
}

export function encodeDieEvent(deaths: number, playerId: 0 | 1, x: number, y: number): string {
  return `E|DIE|${deaths}|${playerId}|${x.toFixed(1)}|${y.toFixed(1)}\n`;
}

export function encodeWinEvent(ticks: number): string {
  return `E|WIN|${ticks | 0}\n`;
}

export function encodeByeEvent(): string {
  return 'E|BYE\n';
}

export function encodeResetEvent(): string {
  return 'E|RST\n';
}

/** Va siempre antes que `E|PRG`: si llega PRG sin VER, el otro móvil lleva la v1.3.1 o anterior. */
export function encodeVersionEvent(version: string): string {
  return `E|VER|${version}\n`;
}

export function encodeProgressEvent(unlockedLevel: number, playerName: string): string {
  const safeName = playerName.replace(/[|\r\n]/g, ' ').trim().slice(0, 20) || 'Jugador';
  return `E|PRG|${Math.max(1, unlockedLevel | 0)}|${safeName}\n`;
}

export function encodePauseEvent(paused: boolean): string {
  return `E|PAU|${paused ? 1 : 0}\n`;
}

export function encodePingEvent(playerId: 0 | 1, ping: PingKind): string {
  return `E|PIN|${playerId}|${ping}\n`;
}

export function encodeHeartbeat(phase: 'PING' | 'PONG'): string {
  return `P|${phase}\n`;
}

function parseInputHistory(seqText?: string, bitsText?: string): { firstSeq: number; bits: number[] } | undefined {
  if (!seqText || !bitsText || !/^\d+$/.test(seqText) || !/^[0-7]+$/.test(bitsText)) return undefined;
  return { firstSeq: Number(seqText), bits: Array.from(bitsText, Number) };
}

export function parseMessage(rawLine: string): NetMessage | null {
  const line = rawLine.trim();
  if (!line) return null;
  const parts = line.split('|');
  const tag = parts[0];

  if (tag === 'I' && parts.length >= 4) {
    return {
      kind: 'input',
      input: {
        left: parts[1] === '1',
        right: parts[2] === '1',
        jump: parts[3] === '1',
      },
      history: parseInputHistory(parts[4], parts[5]),
    };
  }

  if (tag === 'S' && parts.length >= 3) {
    const coords = parts[1].split(',');
    if (coords.length !== 4) return null;
    const p1x = Number(coords[0]);
    const p1y = Number(coords[1]);
    const p2x = Number(coords[2]);
    const p2y = Number(coords[3]);
    const trapBitmask = Number.parseInt(parts[2], 10);
    const tick = parts.length >= 4 ? Number.parseInt(parts[3], 10) : 0;
    if (
      !Number.isFinite(p1x) ||
      !Number.isFinite(p1y) ||
      !Number.isFinite(p2x) ||
      !Number.isFinite(p2y) ||
      !Number.isFinite(trapBitmask)
    ) {
      return null;
    }
    return {
      kind: 'snapshot',
      p1x,
      p1y,
      p2x,
      p2y,
      trapBitmask: trapBitmask | 0,
      tick: Number.isFinite(tick) ? tick | 0 : 0,
      detail: parseSnapshotDetail(parts, [p1x, p1y, p2x, p2y], trapBitmask | 0, tick | 0),
    };
  }

  if (tag === 'P' && parts.length >= 2) {
    if (parts[1] === 'PING' || parts[1] === 'PONG') {
      return { kind: 'heartbeat', phase: parts[1] };
    }
  }

  if (tag === 'E' && parts.length >= 2) {
    const sub = parts[1];
    if (sub === 'LVL' && parts.length >= 3) {
      const levelId = Number.parseInt(parts[2], 10);
      if (!Number.isFinite(levelId)) return null;
      return { kind: 'event', event: 'LVL', levelId };
    }
    if (sub === 'DIE' && parts.length >= 3) {
      const deaths = Number.parseInt(parts[2], 10);
      if (!Number.isFinite(deaths)) return null;
      const x = Number(parts[4]);
      const y = Number(parts[5]);
      const who = parts.length >= 6 && Number.isFinite(x) && Number.isFinite(y);
      return {
        kind: 'event',
        event: 'DIE',
        deaths,
        who: who ? { playerId: parts[3] === '1' ? 1 : 0, x, y } : undefined,
      };
    }
    if (sub === 'WIN') {
      const ticks = Number.parseInt(parts[2] ?? '', 10);
      return ticks > 0 ? { kind: 'event', event: 'WIN', ticks } : { kind: 'event', event: 'WIN' };
    }
    if (sub === 'VER' && parts.length >= 3) {
      return { kind: 'event', event: 'VER', version: parts[2].trim().slice(0, 20) };
    }
    if (sub === 'BYE') return { kind: 'event', event: 'BYE' };
    if (sub === 'RST') return { kind: 'event', event: 'RST' };
    if (sub === 'PAU' && parts.length >= 3) {
      return { kind: 'event', event: 'PAU', paused: parts[2] === '1' };
    }
    if (sub === 'PIN' && parts.length >= 4) {
      const playerId = parts[2] === '1' ? 1 : 0;
      const pNum = Number.parseInt(parts[3], 10);
      const ping: PingKind = pNum === 2 ? 2 : pNum === 3 ? 3 : 1;
      return { kind: 'event', event: 'PIN', playerId, ping };
    }
    if (sub === 'PRG' && parts.length >= 3) {
      const unlockedLevel = Number.parseInt(parts[2], 10);
      if (!Number.isFinite(unlockedLevel)) return null;
      const playerName = parts.slice(3).join(' ').trim() || 'Jugador';
      return { kind: 'event', event: 'PRG', unlockedLevel: Math.max(1, unlockedLevel), playerName };
    }
  }

  return null;
}
