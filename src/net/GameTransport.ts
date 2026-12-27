import type { InputState } from '../input/InputTypes.ts';

export type TransportState = 'idle' | 'hosting' | 'connecting' | 'connected' | 'disconnected' | 'error';

export type PingKind = 1 | 2 | 3;

export type NetMessage =
  | { kind: 'input'; input: InputState }
  | { kind: 'snapshot'; p1x: number; p1y: number; p2x: number; p2y: number; trapBitmask: number; tick: number }
  | { kind: 'event'; event: 'LVL'; levelId: number }
  | { kind: 'event'; event: 'DIE'; deaths: number }
  | { kind: 'event'; event: 'WIN' }
  | { kind: 'event'; event: 'RST' }
  | { kind: 'event'; event: 'PRG'; unlockedLevel: number; playerName: string }
  | { kind: 'event'; event: 'PAU'; paused: boolean }
  | { kind: 'event'; event: 'PIN'; playerId: 0 | 1; ping: PingKind }
  | { kind: 'heartbeat'; phase: 'PING' | 'PONG' };

export interface GameTransport {
  readonly kind: 'peerjs' | 'nearby';
  send(message: string): void;
  onMessage(handler: (line: string) => void): void;
  onStateChange(handler: (state: TransportState, detail?: string) => void): void;
  disconnect(): void;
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

export function encodeInput(input: InputState): string {
  return `I|${input.left ? 1 : 0}|${input.right ? 1 : 0}|${input.jump ? 1 : 0}\n`;
}

export function encodeSnapshot(
  p1x: number,
  p1y: number,
  p2x: number,
  p2y: number,
  trapBitmask: number,
  tick: number
): string {
  return `S|${p1x.toFixed(1)},${p1y.toFixed(1)},${p2x.toFixed(1)},${p2y.toFixed(1)}|${trapBitmask | 0}|${tick | 0}\n`;
}

export function encodeLevelEvent(levelId: number): string {
  return `E|LVL|${levelId}\n`;
}

export function encodeDieEvent(deaths: number): string {
  return `E|DIE|${deaths}\n`;
}

export function encodeWinEvent(): string {
  return 'E|WIN\n';
}

export function encodeResetEvent(): string {
  return 'E|RST\n';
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
      return { kind: 'event', event: 'DIE', deaths };
    }
    if (sub === 'WIN') return { kind: 'event', event: 'WIN' };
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
