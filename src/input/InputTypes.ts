export interface InputState {
  left: boolean;
  right: boolean;
  jump: boolean;
}

export function emptyInput(): InputState {
  return { left: false, right: false, jump: false };
}

export function inputsEqual(a: InputState, b: InputState): boolean {
  return a.left === b.left && a.right === b.right && a.jump === b.jump;
}

export function mergeInputs(a: InputState, b: InputState): InputState {
  return {
    left: a.left || b.left,
    right: a.right || b.right,
    jump: a.jump || b.jump,
  };
}
