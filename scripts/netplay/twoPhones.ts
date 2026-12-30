/**
 * Dos móviles completos sin navegador: dos `GameSession` reales unidas por una red simulada que
 * se puede cortar. El reloj es falso, así que un minuto de partida se prueba en milisegundos.
 */
import { frames } from './browser.ts';
import type { GameSession as GameSessionType, SessionHudCallbacks } from '../../src/game/GameSession.ts';
import { emptyInput, type InputState } from '../../src/input/InputTypes.ts';
import type { GameTransport, LinkRoute } from '../../src/net/GameTransport.ts';

const FRAME_MS = 1000 / 60;

let nowMs = 1000;
/** Móvil cuyo código se está ejecutando. */
let running: Phone | null = null;
Object.defineProperty(globalThis.performance, 'now', { value: () => nowMs, configurable: true });
frames.request = (cb) => {
  if (running) running.frame = cb;
};

const { GameSession } = await import('../../src/game/GameSession.ts');

/** Un extremo de la conexión. Lo que se envía durante un corte se pierde, salvo lo garantizado. */
class FakeTransport implements GameTransport {
  public readonly kind = 'peerjs' as const;
  public readonly everyTick = true;
  public peer: FakeTransport | null = null;
  private inbox: Array<{ at: number; line: string }> = [];
  private handler: ((line: string) => void) | null = null;
  private readonly link: Link;

  constructor(link: Link) {
    this.link = link;
  }

  public send(message: string): void {
    this.peer?.inbox.push({ at: nowMs + this.link.delayMs, line: message.trim() });
  }
  public sendFast(message: string): void {
    if (this.link.cut) return;
    this.peer?.inbox.push({ at: nowMs + this.link.delayMs, line: message.trim() });
  }
  public async route(): Promise<LinkRoute> {
    return 'direct';
  }
  public onMessage(handler: (line: string) => void): void {
    this.handler = handler;
  }
  public onStateChange(): void {}
  public disconnect(): void {}

  public deliver(): void {
    if (this.link.cut) return;
    const ready = this.inbox.filter((m) => m.at <= nowMs);
    this.inbox = this.inbox.filter((m) => m.at > nowMs);
    for (const m of ready) this.handler?.(m.line);
  }
}

export class Link {
  public cut = false;
  public delayMs = 40;
  public readonly host = new FakeTransport(this);
  public readonly guest = new FakeTransport(this);

  constructor() {
    this.host.peer = this.guest;
    this.guest.peer = this.host;
  }
}

export class Phone {
  public frame: ((ms: number) => void) | null = null;
  public input: InputState = emptyInput();
  /** Con la app en segundo plano Android no pide frames, pero los mensajes siguen llegando. */
  public hidden = false;
  public silentAt: number | null = null;
  public hud: Parameters<SessionHudCallbacks['onHudUpdate']>[0] | null = null;
  public readonly session: GameSessionType;

  constructor() {
    const nothing = () => {};
    const quiet = new Proxy({}, { get: () => nothing });
    this.session = new GameSession(
      quiet as never,
      { getSinglePlayerInput: () => this.input } as never,
      { getInput: emptyInput } as never,
      quiet as never,
      quiet as never,
      {
        onHudUpdate: (info) => (this.hud = info),
        onLinkSilent: () => (this.silentAt ??= nowMs),
      }
    );
    running = this;
    this.session.startLoop();
    running = null;
  }

  /** Tick de la partida que este móvil está simulando como Host. */
  public worldTick(): number {
    return (this.session as unknown as { sim: { currentTick: number } }).sim.currentTick;
  }

  public drawFrame(): void {
    if (this.hidden) return;
    running = this;
    this.frame?.(nowMs);
    running = null;
  }
}

export const now = (): number => nowMs;

/** Avanza el reloj de los dos móviles y de la red. */
export function run(seconds: number, link: Link, phones: readonly Phone[], onFrame?: () => void): void {
  const end = nowMs + seconds * 1000;
  while (nowMs < end) {
    nowMs += FRAME_MS;
    link.host.deliver();
    link.guest.deliver();
    for (const p of phones) p.drawFrame();
    onFrame?.();
  }
}
