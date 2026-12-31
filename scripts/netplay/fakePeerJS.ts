/**
 * Sustituto de la librería `peerjs` y de su servidor de salas, con cortes de red por móvil.
 * Imita lo que importa al reconectar: el código sigue ocupado tras un corte salvo para quien trae
 * el mismo token, lo enviado a un móvil sin red o a una sala ya cerrada se pierde, y una sala que no
 * existe se confirma como tal a los 5 segundos.
 */
type Handler = (arg?: unknown) => void;

class Emitter {
  private handlers = new Map<string, Handler[]>();
  public on(event: string, handler: Handler): void {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
  }
  protected emit(event: string, arg?: unknown): void {
    for (const h of this.handlers.get(event) ?? []) h(arg);
  }
}

const SOCKET_MS = 400;
const SIGNAL_MS = 100;
const ICE_MS = 700;
const EXPIRE_MS = 5000;
/** Reintentos de TCP al abrir el socket sin que el móvil sepa aún que no tiene red. */
const SYN_RETRIES_MS = [0, 1000, 3000, 7000, 15_000, 31_000];

export const net = {
  online: { host: true, guest: true },
  rooms: new Map<string, { token: string; peer: Peer }>(),
};

export class Conn extends Emitter {
  public open = false;
  public other: Conn | null = null;
  public peerConnection = {
    createDataChannel: () => {
      throw new Error('sin canal rápido');
    },
  };
  public readonly peer: Peer;
  constructor(peer: Peer) {
    super();
    this.peer = peer;
  }
  public send(data: string): void {
    const { other } = this;
    if (net.online.host && net.online.guest) setTimeout(() => other?.open && other.emit('data', data), 40);
  }
  public close(): void {
    if (!this.open) {
      this.other = null;
      return;
    }
    this.open = false;
    const { other } = this;
    if (net.online.host && net.online.guest) setTimeout(() => other?.close(), 40);
    this.emit('close');
  }
  public openWith(other: Conn): void {
    this.other = other;
    this.open = true;
    this.emit('open');
  }
}

export default class Peer extends Emitter {
  public destroyed = false;
  public disconnected = false;
  private readonly id: string | null;
  private readonly token: string;
  /** Solo el Anfitrión pide un código concreto. */
  private readonly owner: 'host' | 'guest';
  private conns: Conn[] = [];

  constructor(a?: string | object, b?: { token?: string }) {
    super();
    this.id = typeof a === 'string' ? a : null;
    this.token = b?.token ?? '';
    this.owner = this.id ? 'host' : 'guest';
    this.dial();
  }

  private dial(): void {
    for (const at of SYN_RETRIES_MS) {
      setTimeout(() => {
        if (this.destroyed || this.disconnected || this.dialed || !net.online[this.owner]) return;
        this.dialed = true;
        setTimeout(() => this.register(), SOCKET_MS);
      }, at);
    }
  }
  private dialed = false;

  private register(): void {
    if (this.destroyed || !net.online[this.owner]) return;
    if (this.id) {
      const room = net.rooms.get(this.id);
      if (room && room.token !== this.token) return this.emit('error', { type: 'unavailable-id', message: '' });
      net.rooms.set(this.id, { token: this.token, peer: this });
    }
    this.emit('open', this.id);
  }

  public connect(target: string): Conn {
    const mine = new Conn(this);
    this.conns.push(mine);
    const offer = (waitedMs: number) => {
      if (this.destroyed) return;
      const room = net.rooms.get(target);
      if (!room) {
        // El servidor guarda la oferta un rato, por si la sala vuelve
        if (waitedMs >= EXPIRE_MS) this.emit('error', { type: 'peer-unavailable', message: '' });
        else setTimeout(() => offer(waitedMs + 100), 100);
        return;
      }
      room.peer.receive(mine);
    };
    if (net.online[this.owner]) setTimeout(() => offer(0), SIGNAL_MS);
    return mine;
  }

  private receive(from: Conn): void {
    if (this.destroyed || !net.online[this.owner]) return; // Oferta perdida
    const mine = new Conn(this);
    this.conns.push(mine);
    this.emit('connection', mine);
    setTimeout(() => {
      if (this.destroyed || from.peer.destroyed || !net.online.host || !net.online.guest) return;
      if (!this.conns.includes(mine)) return;
      mine.openWith(from);
      from.openWith(mine);
    }, ICE_MS);
  }

  public reconnect(): void {
    this.disconnected = false;
    this.dialed = false;
    this.dial();
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    // Sin red, el servidor no se entera de que la sala se ha cerrado
    if (this.id && net.online[this.owner] && net.rooms.get(this.id)?.peer === this) net.rooms.delete(this.id);
    for (const c of this.conns.splice(0)) c.close();
  }
}
