export interface InputState {
  left: boolean;
  right: boolean;
  jump: boolean;
}

export function emptyInput(): InputState {
  return { left: false, right: false, jump: false };
}

export function mergeInputs(a: InputState, b: InputState): InputState {
  return {
    left: a.left || b.left,
    right: a.right || b.right,
    jump: a.jump || b.jump,
  };
}

/** Un input en 3 bits: izquierda, derecha y salto. */
export function inputToBits(i: InputState): number {
  return (i.left ? 1 : 0) | (i.right ? 2 : 0) | (i.jump ? 4 : 0);
}

export function inputFromBits(bits: number): InputState {
  return { left: (bits & 1) !== 0, right: (bits & 2) !== 0, jump: (bits & 4) !== 0 };
}
