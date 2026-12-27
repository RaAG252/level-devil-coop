import type { InputState } from './InputTypes.ts';

export class KeyboardControls {
  private readonly pressed = new Set<string>();
  private readonly onUnlock?: () => void;

  constructor(onUnlock?: () => void) {
    this.onUnlock = onUnlock;
  }

  public attach(): void {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
  }

  public detach(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.pressed.clear();
  }

  public getP1Input(): InputState {
    return {
      left: this.pressed.has('KeyA'),
      right: this.pressed.has('KeyD'),
      jump: this.pressed.has('KeyW') || this.pressed.has('Space'),
    };
  }

  public getP2Input(): InputState {
    return {
      left: this.pressed.has('ArrowLeft'),
      right: this.pressed.has('ArrowRight'),
      jump: this.pressed.has('ArrowUp'),
    };
  }

  public getSinglePlayerInput(): InputState {
    const p1 = this.getP1Input();
    const p2 = this.getP2Input();
    return {
      left: p1.left || p2.left,
      right: p1.right || p2.right,
      jump: p1.jump || p2.jump,
    };
  }

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
      return;
    }
    if (
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight' ||
      e.code === 'Space'
    ) {
      e.preventDefault();
    }
    this.pressed.add(e.code);
    this.onUnlock?.();
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    this.pressed.delete(e.code);
  };

  private readonly handleBlur = (): void => {
    this.pressed.clear();
  };
}
