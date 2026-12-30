import Peer, { type DataConnection } from 'peerjs';
import { APP_CONFIG } from '../config.ts';
import { FAREWELL_MS, LineFramer, type GameTransport, type LinkRoute, type TransportState } from './GameTransport.ts';
import { setWifiLowLatency } from './NearbyTransport.ts';

/**
 * Canal rápido (sin orden ni reenvíos) paralelo al de PeerJS. Al ser `negotiated`, los dos
 * lados lo abren con el mismo id sin pasar por la señalización.
 */
const FAST_CHANNEL_ID = 101;
/** Aviso, por el canal fiable, de que este lado ya puede recibir por el rápido. */
const FAST_READY = 'F|1';

/** Con esto sin salir todavía, la red va atascada: más vale esperar a un dato nuevo que hacer cola. */
const MAX_BUFFERED_BYTES = 2000;

const HOST_TIMEOUT_MS = 12_000;
/**
 * Tras un corte, la primera llamada a la sala puede perderse en la conexión muerta del Anfitrión, así
 * que se repite pronto; las siguientes esperan más, por si solo es que la red va lenta.
 */
const JOIN_TIMEOUTS_MS = [6000, 10_000, 15_000];
/**
 * Al recuperar una partida se insiste más a menudo: la llamada que sale mientras el otro móvil aún no
 * tiene red se pierde, y hasta la siguiente no hay forma de volver.
 */
const REJOIN_TIMEOUTS_MS = [5000, 5000, 9000];
const REHOST_TIMEOUT_MS = 6000;
const SIGNALING_RETRY_MS = 2000;
/** Un canal abierto recibe al menos un latido cada 2 s: con este silencio, el otro lado ya no está. */
const STALE_CONN_MS = 4000;

/**
 * La sala es el código más un token secreto. Tras un corte, el servidor sigue creyendo ocupado
 * el código durante un minuto o más, y solo deja recuperarlo a quien presenta el mismo token.
 */
export interface PeerRoom {
  code: string;
  token: string;
}

function createToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
}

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
  private roomToken = '';
  private lastDataMs = 0;
  private openTimer: number | null = null;
  private signalingTimer: number | null = null;

  public getRoomCode(): string {
    return this.roomCode;
  }

  public getRoom(): PeerRoom {
    return { code: this.roomCode, token: this.roomToken };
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

  /** Crea una sala, o reabre `room` si se está recuperando una partida. */
  public host(room?: PeerRoom, attempt = 0): void {
    this.cleanup(false);
    this.roomCode = room?.code ?? generateRoomCode();
    this.roomToken = room?.token ?? createToken();
    const peerId = `${APP_CONFIG.peerPrefix}${this.roomCode.toLowerCase()}`;
    this.emitState('hosting', this.roomCode);

    const peer = new Peer(peerId, { debug: 0, token: this.roomToken });
    this.peer = peer;
    let opened = false;
    this.startOpenTimer(room ? REHOST_TIMEOUT_MS : HOST_TIMEOUT_MS, () => this.fail('El servidor de salas no responde.'));

    peer.on('open', () => {
      if (this.peer !== peer) return;
      this.clearTimers();
      if (!opened) this.emitState('hosting', this.roomCode);
      opened = true;
    });

    peer.on('connection', (incoming) => {
      const busy = this.conn?.open && Date.now() - this.lastDataMs < STALE_CONN_MS;
      if (this.peer !== peer || busy) {
        incoming.close();
        return;
      }
      this.attachConnection(incoming);
    });

    peer.on('error', (err) => {
      // Con la sala ya abierta, un fallo del servidor de salas no afecta a la partida en curso
      if (this.peer !== peer || opened) return;
      const errType = (err as { type?: string }).type ?? '';
      if (errType === 'unavailable-id' && attempt < 5 && !room) {
        this.host(undefined, attempt + 1);
        return;
      }
      this.fail(`Error de conexión online: ${err.message || errType || 'desconocido'}`);
    });

    peer.on('disconnected', () => {
      if (this.peer !== peer || !opened || this.signalingTimer !== null) return;
      // Volver al servidor de salas para que el código siga sirviendo (p. ej. al volver de otra app)
      this.signalingTimer = window.setTimeout(() => {
        this.signalingTimer = null;
        if (this.peer === peer && peer.disconnected && !peer.destroyed) peer.reconnect();
      }, SIGNALING_RETRY_MS);
    });
  }

  /** `rejoining`: se está recuperando una partida, no entrando por primera vez. */
  public join(rawCode: string, rejoining = false, attempt = 0): void {
    const timeouts = rejoining ? REJOIN_TIMEOUTS_MS : JOIN_TIMEOUTS_MS;
    const clean = rawCode.trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    if (clean.length !== 4) {
      this.emitState('error', 'Introduce un código válido de 4 letras.');
      return;
    }

    this.cleanup(false);
    this.roomCode = clean;
    this.roomToken = '';
    this.emitState('connecting', `Conectando a ${clean}...`);

    const peer = new Peer({ debug: 0 });
    this.peer = peer;
    this.startOpenTimer(timeouts[attempt], () => {
      if (attempt + 1 < timeouts.length) this.join(clean, rejoining, attempt + 1);
      else this.fail(`La sala ${clean} no responde.`);
    });

    peer.on('open', () => {
      if (this.peer !== peer) return;
      const targetId = `${APP_CONFIG.peerPrefix}${clean.toLowerCase()}`;
      const conn = peer.connect(targetId, { reliable: true, serialization: 'raw' });
      this.attachConnection(conn);
    });

    peer.on('error', (err) => {
      if (this.peer !== peer || this.conn?.open) return;
      const errType = (err as { type?: string }).type ?? '';
      if (errType === 'peer-unavailable') {
        this.fail(`No se encontró ninguna sala con código ${clean}.`);
        return;
      }
      this.fail(`No se pudo conectar: ${err.message || errType || 'error de red'}`);
    });
  }

  private startOpenTimer(timeoutMs: number, onTimeout: () => void): void {
    this.clearTimers();
    this.openTimer = window.setTimeout(onTimeout, timeoutMs);
  }

  private clearTimers(): void {
    if (this.openTimer !== null) window.clearTimeout(this.openTimer);
    if (this.signalingTimer !== null) window.clearTimeout(this.signalingTimer);
    this.openTimer = null;
    this.signalingTimer = null;
  }

  /** El intento ha terminado mal: no seguirá probando por su cuenta. */
  private fail(message: string): void {
    this.cleanup(false);
    this.emitState('error', message);
  }

  private attachConnection(conn: DataConnection): void {
    const previous = this.conn;
    this.conn = conn;
    previous?.close();
    this.fastChannel = null;
    this.remoteFastReady = false;
    this.framer.reset();
    let opened = false;

    conn.on('open', () => {
      if (this.conn !== conn) return;
      opened = true;
      this.lastDataMs = Date.now();
      if (this.openTimer !== null) window.clearTimeout(this.openTimer);
      this.openTimer = null;
      this.openFastChannel(conn);
      setWifiLowLatency(true);
      this.emitState('connected', this.roomCode);
    });

    conn.on('data', (data) => {
      if (this.conn !== conn) return;
      this.lastDataMs = Date.now();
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
      // Un canal que no llegó a abrirse no era una partida: la sala sigue esperando
      if (this.conn !== conn || !opened) return;
      this.emitState('disconnected', 'Se cortó la conexión con el otro jugador.');
    });

    conn.on('error', (err) => {
      // Con el canal abierto basta con `close` o con el aviso de silencio; el Anfitrión sigue esperando
      if (this.conn !== conn || opened || this.roomToken) return;
      this.fail(`Error de canal de datos: ${err.message}`);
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
        if (this.fastChannel !== channel || typeof ev.data !== 'string') return;
        this.lastDataMs = Date.now();
        const line = ev.data.trim();
        if (line) this.messageHandler?.(line);
      };
      this.fastChannel = channel;
    } catch {
      this.fastChannel = null; // Sin canal rápido se juega por el fiable
    }
  }

  public get everyTick(): boolean {
    return this.remoteFastReady && this.fastChannel?.readyState === 'open';
  }

  public sendFast(message: string): void {
    const channel = this.fastChannel;
    if (!channel || !this.everyTick) {
      if ((this.conn?.dataChannel?.bufferedAmount ?? 0) < MAX_BUFFERED_BYTES) this.send(message);
      return;
    }
    if (channel.bufferedAmount >= MAX_BUFFERED_BYTES) return;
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

  public async route(): Promise<LinkRoute> {
    const stats = await this.conn?.peerConnection?.getStats();
    if (!stats) return 'unknown';
    const byId = new Map<string, Record<string, unknown>>();
    stats.forEach((s) => byId.set(s.id, s));
    for (const s of byId.values()) {
      if (s.type !== 'candidate-pair' || !s.nominated || s.state !== 'succeeded') continue;
      const ends = [s.localCandidateId, s.remoteCandidateId].map((id) => byId.get(String(id))?.candidateType);
      if (ends.includes('relay')) return 'relay';
      return ends.every((t) => t === 'host') ? 'lan' : 'direct';
    }
    return 'unknown';
  }

  public disconnect(farewell?: string): void {
    const { conn, peer } = this;
    if (farewell && conn?.open) {
      this.send(farewell);
      // Se dejan vivos un instante, ya sin nadie que los escuche, para que salga el mensaje
      this.conn = null;
      this.peer = null;
      window.setTimeout(() => {
        conn.close();
        peer?.destroy();
      }, FAREWELL_MS);
    }
    this.cleanup(true);
  }

  private cleanup(emit: boolean): void {
    this.clearTimers();
    setWifiLowLatency(false);
    // Se sueltan antes de cerrarlos para que sus últimos avisos ya no cuenten
    const { conn, peer } = this;
    this.conn = null;
    this.peer = null;
    this.fastChannel = null;
    this.remoteFastReady = false;
    try {
      conn?.close();
    } catch {
      // noop
    }
    try {
      peer?.destroy();
    } catch {
      // noop
    }
    this.framer.reset();
    if (emit) {
      this.emitState('idle');
    }
  }
}
