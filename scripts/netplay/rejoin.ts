/** Cuánto tarda en volver una partida cortada, con los transportes reales y una red simulada. */
import { mock } from 'node:test';
import './browser.ts';
import type { PeerJSTransport as PeerJSTransportType } from '../../src/net/PeerJSTransport.ts';
import { Reconnector } from '../../src/net/Reconnector.ts';

const { net } = await import('./fakePeerJS.ts');
const { nearby } = await import('./fakeCapacitor.ts');
const { PeerJSTransport } = await import('../../src/net/PeerJSTransport.ts');
const { NearbyTransport } = await import('../../src/net/NearbyTransport.ts');

type Role = 'host' | 'guest';
const ROLES: readonly Role[] = ['host', 'guest'];
const STEP_MS = 20;
const OPTIONS = { windowMs: 120_000, retryMs: 1500, onTick: () => {} };

/**
 * Segundos desde que vuelve la red hasta que los dos móviles juegan otra vez por internet.
 * Requiere los relojes simulados de `node:test`.
 */
export function onlineRecovery(cutMs: number, offline: readonly Role[], noticedMs = 6500): number {
  net.rooms.clear();
  const transports: Partial<Record<Role, PeerJSTransportType>> = {};
  const playing = { host: false, guest: false };
  let failed = false;

  const open = (role: Role, start: (t: PeerJSTransportType) => void) => {
    const t = new PeerJSTransport();
    transports[role] = t;
    t.onStateChange((state) => {
      if (state === 'connected') {
        playing[role] = true;
        reconnectors[role].stop();
      } else if (state === 'error') reconnectors[role].attemptFailed();
    });
    start(t);
  };
  const reconnectorOf = (role: Role) =>
    new Reconnector({
      ...OPTIONS,
      attempt: () => {
        transports[role]?.disconnect();
        open(role, (t) => (role === 'host' ? t.host(room) : t.join(room.code, true)));
      },
      onGiveUp: () => (failed = true),
    });
  const reconnectors: Record<Role, Reconnector> = { host: reconnectorOf('host'), guest: reconnectorOf('guest') };

  open('host', (t) => t.host());
  const room = transports.host!.getRoom();
  mock.timers.tick(1000);
  open('guest', (t) => t.join(room.code));
  for (let ms = 0; ms < 3000; ms += STEP_MS) mock.timers.tick(STEP_MS);
  if (!playing.host || !playing.guest) throw new Error('La partida simulada no llega a empezar');

  for (const role of offline) net.online[role] = false;
  let ms = 0;
  while (!failed && (ms <= noticedMs || !playing.host || !playing.guest)) {
    ms += STEP_MS;
    if (ms === noticedMs) {
      for (const role of ROLES) {
        playing[role] = false;
        reconnectors[role].start();
      }
    }
    if (ms >= cutMs) for (const role of offline) net.online[role] = true;
    mock.timers.tick(STEP_MS);
  }
  for (const role of ROLES) {
    reconnectors[role].stop();
    transports[role]?.disconnect();
  }
  mock.timers.tick(40_000);
  return failed ? Infinity : (ms - Math.max(cutMs, noticedMs)) / 1000;
}

/** Segundos que tarda el Invitado en recuperar una partida cercana si la radio falla en silencio. */
export async function nearbyRecovery(failures: { unanswered?: number; blindSearches?: number }): Promise<number> {
  nearby.unanswered = failures.unanswered ?? 0;
  nearby.blindSearches = failures.blindSearches ?? 0;
  let transport: InstanceType<typeof NearbyTransport> | null = null;
  let done = false;
  let failed = false;
  const reconnector: Reconnector = new Reconnector({
    ...OPTIONS,
    attempt: () => {
      transport?.disconnect();
      transport = new NearbyTransport();
      transport.onStateChange((state) => {
        if (state === 'connected') done = true;
        else if (state === 'error') reconnector.attemptFailed();
      });
      void transport.rejoin('Ana', 'Leo');
    },
    onGiveUp: () => (failed = true),
  });
  reconnector.start();
  let ms = 0;
  while (!done && !failed) {
    ms += 100;
    mock.timers.tick(100);
    await new Promise((r) => setImmediate(r)); // Los avisos nativos son promesas
  }
  reconnector.stop();
  return failed ? Infinity : ms / 1000;
}
