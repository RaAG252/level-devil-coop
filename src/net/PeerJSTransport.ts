import Peer, { type DataConnection } from 'peerjs';
import { APP_CONFIG } from '../config.ts';
import { LineFramer, type GameTransport, type TransportState } from './GameTransport.ts';

/**
 * Canal rápido (sin orden ni reenvíos) paralelo al de PeerJS. Al ser `negotiated`, los dos
 * lados lo abren con el mismo id sin pasar por la señalización.
 */
const FAST_CHANNEL_ID = 101;
/** Aviso, por el canal fiable, de que este lado ya puede recibir por el rápido. */
const FAST_READY = 'F|1';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

function generateRoomCode(): string {
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return code;
}

export class PeerJSTransport implements GameTransport {
  public readonly kind = 'peerjs' as const;
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private fastChannel: RTCDataChannel | null = null;
  private remoteFastReady = false;
  private readonly framer = new LineFramer();
  private messageHandler: ((line: string) => void) | null = null;
  private stateHandler: ((state: TransportState, detail?: string) => void) | null = null;
  private roomCode = '';
  private destroyed = false;

  public getRoomCode(): string {
    return this.roomCode;
  }

  public onMessage(handler: (line: string) => void): void {
    this.messageHandler = handler;
  }

  public onStateChange(handler: (state: TransportState, detail?: string) => void): void {
    this.stateHandler = handler;
  }

  private emitState(state: TransportState, detail?: string): void {
    this.stateHandler?.(state, detail);
  }

  public host(attempt = 0, fixedCode?: string): void {
    this.cleanup(false);
    this.destroyed = false;
    this.roomCode = fixedCode ? fixedCode.trim().toUpperCase().slice(0, 4) : generateRoomCode();
    const peerId = `${APP_CONFIG.peerPrefix}${this.roomCode.toLowerCase()}`;
    this.emitState('hosting', this.roomCode);

    const peer = new Peer(peerId, { debug: 0 });
    this.peer = peer;

    peer.on('open', () => {
      if (this.destroyed) return;
      this.emitState('hosting', this.roomCode);
    });

    peer.on('connection', (incoming) => {
      if (this.destroyed) {
        incoming.close();
        return;
      }
      if (this.conn && this.conn.open) {
        incoming.close();
        return;
      }
      this.attachConnection(incoming);
    });

    peer.on('error', (err) => {
      if (this.destroyed) return;
      const errType = (err as { type?: string }).type ?? '';
      if (errType === 'unavailable-id' && attempt < 5 && !fixedCode) {
        this.host(attempt + 1);
        return;
      }
      this.emitState('error', `Error de conexión online: ${err.message || errType || 'desconocido'}`);
    });

    peer.on('disconnected', () => {
      if (!this.destroyed && (!this.conn || !this.conn.open)) {
        this.emitState('disconnected', 'Se perdió el servidor de señalización.');
      }
    });
  }

  public join(rawCode: string): void {
    const clean = rawCode.trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    if (clean.length !== 4) {
      this.emitState('error', 'Introduce un código válido de 4 letras.');
      return;
    }

    this.cleanup(false);
    this.destroyed = false;
    this.roomCode = clean;
    this.emitState('connecting', `Conectando a ${clean}...`);

    const peer = new Peer({ debug: 0 });
    this.peer = peer;

    peer.on('open', () => {
      if (this.destroyed) return;
      const targetId = `${APP_CONFIG.peerPrefix}${clean.toLowerCase()}`;
      const conn = peer.connect(targetId, { reliable: true, serialization: 'raw' });
      this.attachConnection(conn);
    });

    peer.on('error', (err) => {
      if (this.destroyed) return;
      const errType = (err as { type?: string }).type ?? '';
      if (errType === 'peer-unavailable') {
        this.emitState('error', `No se encontró ninguna sala con código ${clean}.`);
        return;
      }
      this.emitState('error', `No se pudo conectar: ${err.message || errType || 'error de red'}`);
    });
  }

  private attachConnection(conn: DataConnection): void {
    this.conn = conn;
    this.fastChannel = null;
    this.remoteFastReady = false;
    this.framer.reset();

    conn.on('open', () => {
      if (this.destroyed) return;
      this.openFastChannel(conn);
      this.emitState('connected', this.roomCode);
    });

    conn.on('data', (data) => {
      if (this.destroyed) return;
      const text =
        typeof data === 'string'
          ? data
          : data instanceof ArrayBuffer
            ? new TextDecoder().decode(data)
            : String(data);
      const lines = this.framer.push(text);
      for (const line of lines) {
        if (line === FAST_READY) this.remoteFastReady = true;
        else this.messageHandler?.(line);
      }
    });

    conn.on('close', () => {
      if (this.destroyed) return;
      this.emitState('disconnected', 'El otro jugador cerró la conexión.');
    });

    conn.on('error', (err) => {
      if (this.destroyed) return;
      this.emitState('error', `Error de canal de datos: ${err.message}`);
    });
  }

  private openFastChannel(conn: DataConnection): void {
    try {
      const channel = conn.peerConnection.createDataChannel('fast', {
        negotiated: true,
        id: FAST_CHANNEL_ID,
        ordered: false,
        maxRetransmits: 0,
      });
      channel.onopen = () => {
        if (this.fastChannel === channel) this.send(`${FAST_READY}\n`);
      };
      channel.onmessage = (ev: MessageEvent) => {
        if (this.destroyed || this.fastChannel !== channel || typeof ev.data !== 'string') return;
        const line = ev.data.trim();
        if (line) this.messageHandler?.(line);
      };
      this.fastChannel = channel;
    } catch {
      this.fastChannel = null; // Sin canal rápido se juega por el fiable
    }
  }

  public sendFast(message: string): void {
    const channel = this.fastChannel;
    if (!channel || !this.remoteFastReady || channel.readyState !== 'open') {
      this.send(message);
      return;
    }
    try {
      channel.send(message);
    } catch {
      this.send(message);
    }
  }

  public send(message: string): void {
    if (!this.conn || !this.conn.open) return;
    try {
      this.conn.send(message);
    } catch {
      // Ignorar fallo transitorio si el canal se cierra
    }
  }

  public disconnect(): void {
    this.destroyed = true;
    this.cleanup(true);
  }

  private cleanup(emit: boolean): void {
    try {
      this.conn?.close();
    } catch {
      // noop
    }
    this.conn = null;
    this.fastChannel = null;
    this.remoteFastReady = false;
    try {
      this.peer?.destroy();
    } catch {
      // noop
    }
    this.peer = null;
    this.framer.reset();
    if (emit) {
      this.emitState('idle');
    }
  }
}
