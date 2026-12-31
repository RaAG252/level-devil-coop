/**
 * Lo mínimo de navegador y de Android para ejecutar en Node el código real de la partida en red.
 * Importar antes que nada de `src/` que dependa de los niveles, de PeerJS o de Capacitor.
 */
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

const FAKES: Record<string, string> = {
  peerjs: new URL('./fakePeerJS.ts', import.meta.url).href,
  '@capacitor/core': new URL('./fakeCapacitor.ts', import.meta.url).href,
};

registerHooks({
  resolve: (specifier, context, next) => next(FAKES[specifier] ?? specifier, context),
  // Vite importa los JSON sin más; Node exige marcarlos
  load: (url, context, next) =>
    url.endsWith('.json')
      ? { format: 'module', shortCircuit: true, source: `export default ${readFileSync(fileURLToPath(url), 'utf-8')}` }
      : next(url, context),
});

/** Quien pide el siguiente frame lo deja aquí. */
export const frames: { request: (cb: (ms: number) => void) => void } = { request: () => {} };

Object.assign(globalThis, {
  window: {
    requestAnimationFrame: (cb: (ms: number) => void) => {
      frames.request(cb);
      return 1;
    },
    cancelAnimationFrame: () => {},
    // Se buscan en cada llamada para que valgan también los relojes simulados de las pruebas
    setTimeout: (cb: () => void, ms: number) => setTimeout(cb, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  },
});
