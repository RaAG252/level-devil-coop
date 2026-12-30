/** Sustituto de Capacitor con un `CoopNearby` que puede no contestar, como la radio de un móvil real. */
type Listener = (data: unknown) => void;

const HOST_NAME = 'Ana';
const listeners = new Map<string, Set<Listener>>();

export const nearby = {
  /** Peticiones de conexión que se quedan sin respuesta: ni conectan ni fallan. */
  unanswered: 0,
  /** Búsquedas que no encuentran a nadie. */
  blindSearches: 0,
};

function notify(event: string, data: unknown): void {
  for (const l of [...(listeners.get(event) ?? [])]) l(data);
}

const plugin: Record<string, (options?: never) => Promise<unknown>> = {
  requestNearbyPermissions: async () => ({ granted: true }),
  startDiscovery: async () => {
    if (nearby.blindSearches-- > 0) return;
    setTimeout(() => notify('endpointFound', { endpointId: 'E1', endpointName: HOST_NAME }), 1000);
  },
  connectToEndpoint: async () => {
    if (nearby.unanswered-- > 0) return;
    setTimeout(() => notify('connected', { endpointId: 'E1', endpointName: HOST_NAME }), 500);
  },
};

export const Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' };

export function registerPlugin(): unknown {
  return new Proxy(plugin, {
    get(target, name: string) {
      if (name !== 'addListener') return target[name] ?? (async () => {});
      return async (event: string, listener: Listener) => {
        const set = listeners.get(event) ?? new Set();
        listeners.set(event, set.add(listener));
        return { remove: async () => void set.delete(listener) };
      };
    },
  });
}
