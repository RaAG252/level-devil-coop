import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { FAREWELL_MS, LineFramer, type GameTransport, type LinkRoute, type TransportState } from './GameTransport.ts';

export interface NearbyEndpoint {
  endpointId: string;
  endpointName: string;
}

interface CoopNearbyPluginInterface {
  requestNearbyPermissions(): Promise<{ granted: boolean; missing?: string[] }>;
  startAdvertising(options: { hostName: string }): Promise<void>;
  startDiscovery(): Promise<void>;
  connectToEndpoint(options: { endpointId: string; guestName: string }): Promise<void>;
  send(options: { data: string }): Promise<void>;
  /** Si aún no ha salido el anterior, este ocupa su lugar en vez de ponerse a la cola. */
  sendLatest(options: { data: string }): Promise<void>;
  setLowLatency(options: { enabled: boolean }): Promise<void>;
  disconnect(): Promise<void>;
  addListener(
    eventName: 'endpointFound',
    listenerFunc: (data: NearbyEndpoint) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'endpointLost',
    listenerFunc: (data: { endpointId: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'connected',
    listenerFunc: (data: { endpointId: string; endpointName?: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'disconnected',
    listenerFunc: (data: { reason?: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'message',
    listenerFunc: (data: { data: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'bandwidth',
    listenerFunc: (data: { quality: number }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'error',
    listenerFunc: (data: { message: string }) => void
  ): Promise<PluginListenerHandle>;
}

const CoopNearby = registerPlugin<CoopNearbyPluginInterface>('CoopNearby');

export function isNearbyNativeAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

/**
 * Sin esto Android apaga la radio Wi-Fi a ratos para ahorrar batería y los datos llegan a
 * trompicones, aunque los dos móviles estén en la misma casa.
 */
export function setWifiLowLatency(enabled: boolean): void {
  if (isNearbyNativeAvailable()) void CoopNearby.setLowLatency({ enabled }).catch(() => {});
}

/** `BandwidthInfo.Quality.HIGH` de Google: el enlace ya va por Wi-Fi y no por Bluetooth. */
const QUALITY_HIGH = 3;

/** Conexión nativa a la que se le está dejando mandar su despedida. Solo puede haber una. */
let farewellTimer: number | null = null;

function finishFarewell(): void {
  if (farewellTimer === null) return;
  window.clearTimeout(farewellTimer);
  farewellTimer = null;
  void CoopNearby.disconnect().catch(() => {});
}

export class NearbyTransport implements GameTransport {
  public readonly kind = 'nearby' as const;
  private quality = 0;
  private readonly framer = new LineFramer();
  private messageHandler: ((line: string) => void) | null = null;
  private stateHandler: ((state: TransportState, detail?: string) => void) | null = null;
  private endpointsHandler: ((endpoints: NearbyEndpoint[]) => void) | null = null;
  private readonly endpoints = new Map<string, NearbyEndpoint>();
  private handles: PluginListenerHandle[] = [];
  private listenersReady = false;
  private closed = false;

  public onMessage(handler: (line: string) => void): void {
    this.messageHandler = handler;
  }

  public onStateChange(handler: (state: TransportState, detail?: string) => void): void {
    this.stateHandler = handler;
  }

  public onEndpointsChange(handler: (endpoints: NearbyEndpoint[]) => void): void {
    this.endpointsHandler = handler;
  }

  public getEndpoints(): NearbyEndpoint[] {
    return Array.from(this.endpoints.values());
  }

  private emitEndpoints(): void {
    this.endpointsHandler?.(this.getEndpoints());
  }

  private async ensureListeners(): Promise<void> {
    if (this.listenersReady || !isNearbyNativeAvailable()) return;
    this.listenersReady = true;

    // El plugin nativo es único y avisa a todos los oyentes: los de un transporte cerrado se retiran
    this.handles.push(
      await CoopNearby.addListener('endpointFound', (ep) => {
        this.endpoints.set(ep.endpointId, ep);
        this.emitEndpoints();
      }),
      await CoopNearby.addListener('endpointLost', ({ endpointId }) => {
        if (this.endpoints.delete(endpointId)) {
          this.emitEndpoints();
        }
      }),
      await CoopNearby.addListener('connected', ({ endpointName }) => {
        this.framer.reset();
        setWifiLowLatency(true);
        this.stateHandler?.('connected', endpointName || 'Jugador cercano');
      }),
      await CoopNearby.addListener('disconnected', ({ reason }) => {
        this.framer.reset();
        this.stateHandler?.('disconnected', reason || 'Conexión cercana cerrada.');
      }),
      await CoopNearby.addListener('message', ({ data }) => {
        const lines = this.framer.push(data);
        for (const line of lines) {
          this.messageHandler?.(line);
        }
      }),
      await CoopNearby.addListener('bandwidth', ({ quality }) => {
        this.quality = quality;
      }),
      await CoopNearby.addListener('error', ({ message }) => {
        this.stateHandler?.('error', message || 'Error de Google Nearby Connections.');
      })
    );
    if (this.closed) this.removeListeners();
  }

  public async host(hostName: string): Promise<void> {
    if (!isNearbyNativeAvailable()) {
      this.stateHandler?.(
        'error',
        'El modo sin cobertura (Google Nearby Connections) solo está disponible en la APK de Android.'
      );
      return;
    }

    try {
      finishFarewell();
      await this.ensureListeners();
      const perm = await CoopNearby.requestNearbyPermissions();
      if (this.closed) return;
      if (!perm.granted) {
        this.stateHandler?.(
          'error',
          'Se necesitan permisos de Bluetooth/Wi-Fi cercano y Ubicación para jugar sin cobertura.'
        );
        return;
      }
      this.endpoints.clear();
      this.emitEndpoints();
      this.stateHandler?.('hosting', hostName);
      await CoopNearby.startAdvertising({ hostName });
    } catch (err) {
      this.stateHandler?.('error', err instanceof Error ? err.message : String(err));
    }
  }

  public async discover(): Promise<void> {
    if (!isNearbyNativeAvailable()) {
      this.stateHandler?.(
        'error',
        'El modo sin cobertura (Google Nearby Connections) solo está disponible en la APK de Android.'
      );
      return;
    }

    try {
      finishFarewell();
      await this.ensureListeners();
      const perm = await CoopNearby.requestNearbyPermissions();
      if (this.closed) return;
      if (!perm.granted) {
        this.stateHandler?.(
          'error',
          'Se necesitan permisos de Bluetooth/Wi-Fi cercano y Ubicación para buscar partidas.'
        );
        return;
      }
      this.endpoints.clear();
      this.emitEndpoints();
      this.stateHandler?.('connecting', 'Buscando anfitrión cercano...');
      await CoopNearby.startDiscovery();
    } catch (err) {
      this.stateHandler?.('error', err instanceof Error ? err.message : String(err));
    }
  }

  public async connectTo(endpointId: string, guestName: string): Promise<void> {
    if (!isNearbyNativeAvailable()) return;
    try {
      this.stateHandler?.('connecting', 'Conectando con el anfitrión...');
      await CoopNearby.connectToEndpoint({ endpointId, guestName });
    } catch (err) {
      this.stateHandler?.('error', err instanceof Error ? err.message : String(err));
    }
  }

  public send(message: string): void {
    if (!isNearbyNativeAvailable()) return;
    void CoopNearby.send({ data: message }).catch(() => {});
  }

  public get everyTick(): boolean {
    return this.quality === QUALITY_HIGH;
  }

  public sendFast(message: string): void {
    // Nearby solo ofrece entrega fiable y en orden: un atasco retrasaría todo lo que viniera detrás
    if (!isNearbyNativeAvailable()) return;
    void CoopNearby.sendLatest({ data: message }).catch(() => {});
  }

  public async route(): Promise<LinkRoute> {
    if (this.quality === 0) return 'unknown';
    return this.quality === QUALITY_HIGH ? 'nearby-wifi' : 'nearby-bluetooth';
  }

  /** Definitivo: para volver a conectar se crea otro transporte. */
  public disconnect(farewell?: string): void {
    this.closed = true;
    this.endpoints.clear();
    this.emitEndpoints();
    this.framer.reset();
    this.removeListeners();
    if (isNearbyNativeAvailable()) {
      setWifiLowLatency(false);
      if (farewell) this.send(farewell);
      finishFarewell();
      farewellTimer = window.setTimeout(finishFarewell, farewell ? FAREWELL_MS : 0);
    }
    this.stateHandler?.('idle');
    this.stateHandler = null;
    this.messageHandler = null;
    this.endpointsHandler = null;
  }

  private removeListeners(): void {
    for (const h of this.handles.splice(0)) void h.remove();
  }
}
