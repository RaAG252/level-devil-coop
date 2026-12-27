import { Capacitor, registerPlugin } from '@capacitor/core';

interface CoopHapticsPluginInterface {
  vibrate(options: { durationMs: number; amplitude?: number }): Promise<void>;
}

const CoopHaptics = registerPlugin<CoopHapticsPluginInterface>('CoopHaptics');
const STORAGE_KEY = 'ldcoop_haptics_enabled';

export class Haptics {
  private enabled = true;

  constructor() {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === '0') this.enabled = false;
    } catch {
      // noop
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    try {
      window.localStorage.setItem(STORAGE_KEY, enabled ? '1' : '0');
    } catch {
      // noop
    }
  }

  public pulse(durationMs: number, amplitude = 160): void {
    if (!this.enabled) return;
    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
      void CoopHaptics.vibrate({ durationMs, amplitude }).catch(() => {});
      return;
    }
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(durationMs);
      }
    } catch {
      // noop
    }
  }

  public light(): void {
    this.pulse(7, 110);
  }

  public medium(): void {
    this.pulse(14, 180);
  }

  public death(): void {
    this.pulse(32, 255);
  }
}
