import type { InputState } from './InputTypes.ts';

export type TouchAction = 'left' | 'right' | 'jump';

export interface TouchButtonRect {
  action: TouchAction;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
}

const TOUCH_SCALE_KEY = 'ldcoop_touch_scale';

export class TouchControls {
  private readonly element: HTMLElement;
  private readonly activePointers = new Map<number, TouchAction | null>();
  private enabled = false;
  private readonly onUnlock?: () => void;
  private viewWidth = 960;
  private viewHeight = 540;
  private scale = 1;

  constructor(element: HTMLElement, onUnlock?: () => void) {
    this.element = element;
    this.onUnlock = onUnlock;
    try {
      const saved = Number(window.localStorage.getItem(TOUCH_SCALE_KEY));
      if (Number.isFinite(saved) && saved >= 0.7 && saved <= 1.45) {
        this.scale = saved;
      }
    } catch {
      // noop
    }
  }

  public setScale(scale: number): void {
    this.scale = Math.max(0.75, Math.min(1.4, scale));
    try {
      window.localStorage.setItem(TOUCH_SCALE_KEY, String(this.scale));
    } catch {
      // noop
    }
  }

  public getScale(): number {
    return this.scale;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.activePointers.clear();
    }
  }

  /** Suelta todos los botones: al salir de la app, el dedo puede levantarse sin que llegue el aviso. */
  public releaseAll(): void {
    this.activePointers.clear();
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setViewport(width: number, height: number): void {
    this.viewWidth = Math.max(320, width);
    this.viewHeight = Math.max(200, height);
  }

  public attach(): void {
    this.element.addEventListener('pointerdown', this.handlePointerDown);
    this.element.addEventListener('pointermove', this.handlePointerMove);
    this.element.addEventListener('pointerup', this.handlePointerUp);
    this.element.addEventListener('pointercancel', this.handlePointerUp);
    this.element.addEventListener('lostpointercapture', this.handlePointerUp);
  }

  public detach(): void {
    this.element.removeEventListener('pointerdown', this.handlePointerDown);
    this.element.removeEventListener('pointermove', this.handlePointerMove);
    this.element.removeEventListener('pointerup', this.handlePointerUp);
    this.element.removeEventListener('pointercancel', this.handlePointerUp);
    this.element.removeEventListener('lostpointercapture', this.handlePointerUp);
    this.activePointers.clear();
  }

  public getButtons(): TouchButtonRect[] {
    const w = this.viewWidth;
    const h = this.viewHeight;
    const baseSize = Math.max(58, Math.min(92, Math.round(Math.min(w, h) * 0.165)));
    const size = Math.round(baseSize * this.scale);
    const padX = Math.max(16, Math.round(w * 0.03));
    const padY = Math.max(16, Math.round(h * 0.045));
    const gap = Math.max(10, Math.round(size * 0.18));
    const y = h - padY - size;
    const jumpSize = Math.round(size * 1.12);

    return [
      { action: 'left', x: padX, y, w: size, h: size, label: '◀' },
      { action: 'right', x: padX + size + gap, y, w: size, h: size, label: '▶' },
      { action: 'jump', x: w - padX - jumpSize, y: h - padY - jumpSize, w: jumpSize, h: jumpSize, label: '▲' },
    ];
  }

  public getInput(): InputState {
    if (!this.enabled) {
      return { left: false, right: false, jump: false };
    }
    let left = false;
    let right = false;
    let jump = false;
    for (const action of this.activePointers.values()) {
      if (action === 'left') left = true;
      else if (action === 'right') right = true;
      else if (action === 'jump') jump = true;
    }
    return { left, right, jump };
  }

  private hitTest(clientX: number, clientY: number): TouchAction | null {
    const rect = this.element.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const hitPad = 14;
    for (const btn of this.getButtons()) {
      if (
        x >= btn.x - hitPad &&
        x <= btn.x + btn.w + hitPad &&
        y >= btn.y - hitPad &&
        y <= btn.y + btn.h + hitPad
      ) {
        return btn.action;
      }
    }
    return null;
  }

  private readonly handlePointerDown = (e: PointerEvent): void => {
    this.onUnlock?.();
    if (!this.enabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const action = this.hitTest(e.clientX, e.clientY);
    if (action !== null) {
      e.preventDefault();
      try {
        this.element.setPointerCapture(e.pointerId);
      } catch {
        // Ignorar si el navegador no soporta captura sobre este puntero
      }
      this.activePointers.set(e.pointerId, action);
    }
  };

  private readonly handlePointerMove = (e: PointerEvent): void => {
    if (!this.enabled) return;
    if (!this.activePointers.has(e.pointerId)) return;
    e.preventDefault();
    const action = this.hitTest(e.clientX, e.clientY);
    this.activePointers.set(e.pointerId, action);
  };

  private readonly handlePointerUp = (e: PointerEvent): void => {
    if (this.activePointers.has(e.pointerId)) {
      this.activePointers.delete(e.pointerId);
    }
  };
}
