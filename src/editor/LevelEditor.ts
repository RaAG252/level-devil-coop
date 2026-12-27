import { GRID_COLS, GRID_ROWS, type LevelDefinition } from '../levels/LevelSchema.ts';
import type { ThemeId } from '../levels/Themes.ts';

export type EditorTool = '.' | '#' | 'I' | 'J' | '^' | 'v' | 'B' | 'G' | 'P1' | 'P2';

export interface EditorState {
  themeId: ThemeId;
  name: string;
  tool: EditorTool;
  grid: string[][];
  p1: { col: number; row: number };
  p2: { col: number; row: number };
}

export function createBlankEditorState(): EditorState {
  const grid: string[][] = [];
  for (let r = 0; r < GRID_ROWS; r++) {
    const row: string[] = [];
    for (let c = 0; c < GRID_COLS; c++) {
      if (r === 0 || c === 0 || c === GRID_COLS - 1 || r >= 15) row.push('#');
      else row.push('.');
    }
    grid.push(row);
  }
  grid[14][28] = 'G';
  return {
    themeId: 'dungeon',
    name: '999. Nivel Custom',
    tool: '#',
    grid,
    p1: { col: 2, row: 14 },
    p2: { col: 4, row: 14 },
  };
}

export function applyEditorTool(state: EditorState, col: number, row: number): void {
  if (col < 0 || col >= GRID_COLS || row < 0 || row >= GRID_ROWS) return;
  if (state.tool === 'P1') {
    state.p1 = { col, row };
    return;
  }
  if (state.tool === 'P2') {
    state.p2 = { col, row };
    return;
  }
  if (state.tool === 'G') {
    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        if (state.grid[r][c] === 'G') state.grid[r][c] = '.';
      }
    }
  }
  state.grid[row][col] = state.tool;
}

export function editorStateToLevel(state: EditorState): LevelDefinition {
  const buttons: Array<{ id: string; col: number; row: number }> = [];
  for (let r = 0; r < GRID_ROWS; r++) {
    for (let c = 0; c < GRID_COLS; c++) {
      if (state.grid[r][c] === 'B') {
        buttons.push({ id: `b${buttons.length + 1}`, col: c, row: r });
      }
    }
  }
  return {
    id: 999,
    themeId: state.themeId,
    name: state.name.trim() || '999. Nivel Custom',
    grid: state.grid.map((row) => row.join('')),
    spawns: { p1: { ...state.p1 }, p2: { ...state.p2 } },
    buttons,
    triggers: [],
  };
}
