import {
  GRID_COLS,
  GRID_ROWS,
  TILE_SIZE,
  WORLD_HEIGHT,
  isSpikeChar,
  type LevelDefinition,
  type TileChar,
} from '../levels/LevelSchema.ts';
import type { InputState } from '../input/InputTypes.ts';
import { deriveLevelState, evaluateTriggers, type DerivedLevelState } from './TriggerEngine.ts';

export const FIXED_DT = 1 / 60;
export const PLAYER_WIDTH = 22;
export const PLAYER_HEIGHT = 26;
export const MOVE_SPEED = 195;
export const GRAVITY = 1350;
export const MAX_FALL_SPEED = 620;
export const JUMP_VELOCITY = -470;
export const COYOTE_TIME_S = 0.1;
export const JUMP_BUFFER_S = 0.1;
export const RESPAWN_DELAY_S = 0.3;

export type GamePhase = 'playing' | 'respawning' | 'won';

export interface PlayerState {
  id: 0 | 1;
  x: number;
  y: number;
  w: number;
  h: number;
  vx: number;
  vy: number;
  facing: -1 | 1;
  grounded: boolean;
  coyoteTimer: number;
  jumpBufferTimer: number;
  prevJump: boolean;
  inGoal: boolean;
  alive: boolean;
  squashX: number;
  squashY: number;
}

export type SimEvent =
  | { type: 'jump'; playerId: 0 | 1 }
  | { type: 'button'; buttonId: string; pressed: boolean }
  | { type: 'trap'; trapBitmask: number }
  | { type: 'death'; playerId: 0 | 1; x: number; y: number; deaths: number }
  | { type: 'respawn' }
  | { type: 'goalEnter'; playerId: 0 | 1 }
  | { type: 'win' };

export class PhysicsSim {
  public level: LevelDefinition;
  public players: [PlayerState, PlayerState];
  public trapBitmask = 0;
  public derived: DerivedLevelState;
  public phase: GamePhase = 'playing';
  public deaths = 0;
  public buttonPressed: Record<string, boolean> = {};
  public buttonWasPressed: Record<string, boolean> = {};
  public currentTick = 0;

  private respawnTimer = 0;
  private jumpCount = 0;
  private jumpTicks: number[] = [];

  constructor(level: LevelDefinition) {
    this.level = level;
    this.derived = deriveLevelState(level, 0);
    this.players = [
      this.createPlayer(0, level.spawns.p1.col, level.spawns.p1.row),
      this.createPlayer(1, level.spawns.p2.col, level.spawns.p2.row),
    ];
    this.resetButtons();
  }

  public loadLevel(level: LevelDefinition, resetDeaths = false): void {
    this.level = level;
    if (resetDeaths) {
      this.deaths = 0;
    }
    this.resetRun();
  }

  public resetRun(): void {
    this.trapBitmask = 0;
    this.derived = deriveLevelState(this.level, 0);
    this.phase = 'playing';
    this.respawnTimer = 0;
    this.jumpCount = 0;
    this.jumpTicks = [];
    this.currentTick = 0;
    this.resetButtons();
    this.players = [
      this.createPlayer(0, this.level.spawns.p1.col, this.level.spawns.p1.row),
      this.createPlayer(1, this.level.spawns.p2.col, this.level.spawns.p2.row),
    ];
  }

  private resetButtons(): void {
    this.buttonPressed = {};
    this.buttonWasPressed = {};
    for (const btn of this.level.buttons ?? []) {
      this.buttonPressed[btn.id] = false;
      this.buttonWasPressed[btn.id] = false;
    }
  }

  private createPlayer(id: 0 | 1, col: number, row: number): PlayerState {
    return {
      id,
      x: col * TILE_SIZE + (TILE_SIZE - PLAYER_WIDTH) * 0.5,
      y: (row + 1) * TILE_SIZE - PLAYER_HEIGHT,
      w: PLAYER_WIDTH,
      h: PLAYER_HEIGHT,
      vx: 0,
      vy: 0,
      facing: 1,
      grounded: false,
      coyoteTimer: 0,
      jumpBufferTimer: 0,
      prevJump: false,
      inGoal: false,
      alive: true,
      squashX: 1,
      squashY: 1,
    };
  }

  public step(rawP1: InputState, rawP2: InputState, dt: number = FIXED_DT): SimEvent[] {
    const events: SimEvent[] = [];

    if (this.phase === 'won') {
      return events;
    }

    if (this.phase === 'respawning') {
      this.respawnTimer -= dt;
      if (this.respawnTimer <= 0) {
        this.resetRun();
        events.push({ type: 'respawn' });
      }
      return events;
    }

    this.currentTick++;
    const inverted = this.derived.controlsInverted;
    const inputs: [InputState, InputState] = [
      inverted ? { left: rawP1.right, right: rawP1.left, jump: rawP1.jump } : rawP1,
      inverted ? { left: rawP2.right, right: rawP2.left, jump: rawP2.jump } : rawP2,
    ];

    const prevPos: [{ x: number; y: number; grounded: boolean }, { x: number; y: number; grounded: boolean }] = [
      { x: this.players[0].x, y: this.players[0].y, grounded: this.players[0].grounded },
      { x: this.players[1].x, y: this.players[1].y, grounded: this.players[1].grounded },
    ];

    // 1. Actualizar temporizadores de input (coyote + jump buffer) y velocidad horizontal
    for (let i = 0; i < 2; i++) {
      const p = this.players[i];
      const inp = inputs[i];

      if (p.grounded) {
        p.coyoteTimer = COYOTE_TIME_S;
      } else {
        p.coyoteTimer = Math.max(0, p.coyoteTimer - dt);
      }

      if (inp.jump && !p.prevJump) {
        p.jumpBufferTimer = JUMP_BUFFER_S;
      } else {
        p.jumpBufferTimer = Math.max(0, p.jumpBufferTimer - dt);
      }
      p.prevJump = inp.jump;

      const moveDir = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
      p.vx = moveDir * MOVE_SPEED;
      if (moveDir !== 0) {
        p.facing = moveDir > 0 ? 1 : -1;
      }

      if (p.jumpBufferTimer > 0 && p.coyoteTimer > 0) {
        p.vy = JUMP_VELOCITY;
        p.grounded = false;
        p.coyoteTimer = 0;
        p.jumpBufferTimer = 0;
        p.squashX = 0.82;
        p.squashY = 1.22;
        this.jumpCount++;
        this.jumpTicks.push(this.currentTick);
        if (this.jumpTicks.length > 32) {
          this.jumpTicks.shift();
        }
        events.push({ type: 'jump', playerId: p.id });
      }

      // Gravedad y corte suave al soltar salto
      if (!inp.jump && p.vy < -180) {
        p.vy *= 0.88;
      }
      p.vy = Math.min(MAX_FALL_SPEED, p.vy + GRAVITY * dt);

      // Recuperar squash & stretch suavemente
      p.squashX += (1 - p.squashX) * 0.25;
      p.squashY += (1 - p.squashY) * 0.25;
    }

    // 2. Detectar quién estaba apoyado sobre la cabeza del otro antes de mover
    const carrierBefore: [number, number] = [-1, -1];
    for (let i = 0; i < 2; i++) {
      const a = this.players[i];
      const b = this.players[1 - i];
      if (this.isStandingOn(a, b)) {
        carrierBefore[i] = 1 - i;
      }
    }

    // 3. Resolver movimiento contra el escenario (eje X luego Y)
    for (let i = 0; i < 2; i++) {
      const p = this.players[i];
      p.grounded = false;
      this.moveAndCollideX(p, p.vx * dt);
      this.moveAndCollideY(p, p.vy * dt);
    }

    // 4. Transportar al jugador que estaba sobre la cabeza del compañero
    for (let i = 0; i < 2; i++) {
      const cIdx = carrierBefore[i];
      if (cIdx === -1) continue;
      const rider = this.players[i];
      const carrier = this.players[cIdx];
      const carrierDx = carrier.x - prevPos[cIdx].x;
      const carrierDy = carrier.y - prevPos[cIdx].y;
      if (rider.vy >= carrier.vy - 10) {
        if (Math.abs(carrierDx) > 0.001) {
          this.moveAndCollideX(rider, carrierDx);
        }
        if (carrierDy < 0) {
          this.moveAndCollideY(rider, carrierDy);
        }
      }
    }

    // 5. Colisión sólida one-way superior entre jugadores (subirse a la cabeza del compañero)
    for (let i = 0; i < 2; i++) {
      const a = this.players[i];
      const b = this.players[1 - i];
      const prevBottomA = prevPos[i].y + a.h;
      const currBottomA = a.y + a.h;
      const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      if (
        overlapX > 4 &&
        a.vy >= 0 &&
        prevBottomA <= prevPos[1 - i].y + 8 &&
        currBottomA >= b.y
      ) {
        a.y = b.y - a.h;
        a.vy = 0;
        a.grounded = true;
      }
    }

    // Feedback de aterrizaje
    for (let i = 0; i < 2; i++) {
      const p = this.players[i];
      if (!prevPos[i].grounded && p.grounded) {
        p.squashX = 1.2;
        p.squashY = 0.82;
      }
    }

    // 6. Botones y evaluación declarativa de triggers
    for (const btn of this.level.buttons ?? []) {
      const bx = btn.col * TILE_SIZE;
      const by = btn.row * TILE_SIZE + TILE_SIZE - 14;
      const bw = TILE_SIZE;
      const bh = 14;
      const pressedNow = this.players.some(
        (p) => p.x < bx + bw && p.x + p.w > bx && p.y < by + bh && p.y + p.h > by
      );
      if (pressedNow !== this.buttonPressed[btn.id]) {
        this.buttonPressed[btn.id] = pressedNow;
        if (pressedNow) {
          this.buttonWasPressed[btn.id] = true;
        }
        events.push({ type: 'button', buttonId: btn.id, pressed: pressedNow });
      }
    }

    const nextMask = evaluateTriggers({
      level: this.level,
      trapBitmask: this.trapBitmask,
      players: [this.players[0], this.players[1]],
      buttonPressed: this.buttonPressed,
      buttonWasPressed: this.buttonWasPressed,
      jumpCount: this.jumpCount,
      jumpTicks: this.jumpTicks,
      currentTick: this.currentTick,
    });

    if (nextMask !== this.trapBitmask) {
      this.trapBitmask = nextMask;
      this.derived = deriveLevelState(this.level, this.trapBitmask);
      events.push({ type: 'trap', trapBitmask: this.trapBitmask });
    }

    // 7. Detección de muerte (pinchos o caída al vacío)
    for (let i = 0; i < 2; i++) {
      const p = this.players[i];
      if (p.y > WORLD_HEIGHT + 20 || this.touchesSpike(p)) {
        p.alive = false;
        this.deaths++;
        this.phase = 'respawning';
        this.respawnTimer = RESPAWN_DELAY_S;
        events.push({
          type: 'death',
          playerId: p.id,
          x: p.x + p.w * 0.5,
          y: p.y + p.h * 0.5,
          deaths: this.deaths,
        });
        return events;
      }
    }

    // 8. Comprobar puerta meta (exige ambos jugadores dentro)
    const gx = this.derived.goal.col * TILE_SIZE + 2;
    const gy = (this.derived.goal.row + 1) * TILE_SIZE - 44;
    const gw = TILE_SIZE - 4;
    const gh = 44;
    for (let i = 0; i < 2; i++) {
      const p = this.players[i];
      const wasIn = p.inGoal;
      p.inGoal = p.x < gx + gw && p.x + p.w > gx && p.y < gy + gh && p.y + p.h > gy;
      if (!wasIn && p.inGoal) {
        events.push({ type: 'goalEnter', playerId: p.id });
      }
    }

    if (this.players[0].inGoal && this.players[1].inGoal) {
      this.phase = 'won';
      events.push({ type: 'win' });
    }

    return events;
  }

  private isStandingOn(rider: PlayerState, carrier: PlayerState): boolean {
    const overlapX = Math.min(rider.x + rider.w, carrier.x + carrier.w) - Math.max(rider.x, carrier.x);
    return overlapX > 4 && Math.abs(rider.y + rider.h - carrier.y) <= 2.5 && rider.vy >= -5;
  }

  private isSolid(col: number, row: number): boolean {
    if (col < 0 || col >= GRID_COLS) return true;
    if (row < 0) return true;
    if (row >= GRID_ROWS) return false; // Permitir caída mortal fuera del mapa
    return this.derived.tiles[row][col] === '#';
  }

  private moveAndCollideX(p: PlayerState, dx: number): void {
    p.x += dx;
    if (dx === 0) return;
    const topRow = Math.floor((p.y + 0.5) / TILE_SIZE);
    const botRow = Math.floor((p.y + p.h - 0.5) / TILE_SIZE);

    if (dx > 0) {
      const rightCol = Math.floor((p.x + p.w) / TILE_SIZE);
      for (let r = topRow; r <= botRow; r++) {
        if (this.isSolid(rightCol, r)) {
          p.x = rightCol * TILE_SIZE - p.w;
          p.vx = 0;
          break;
        }
      }
    } else {
      const leftCol = Math.floor(p.x / TILE_SIZE);
      for (let r = topRow; r <= botRow; r++) {
        if (this.isSolid(leftCol, r)) {
          p.x = (leftCol + 1) * TILE_SIZE;
          p.vx = 0;
          break;
        }
      }
    }
  }

  private moveAndCollideY(p: PlayerState, dy: number): void {
    p.y += dy;
    const leftCol = Math.floor((p.x + 0.5) / TILE_SIZE);
    const rightCol = Math.floor((p.x + p.w - 0.5) / TILE_SIZE);

    if (dy >= 0) {
      const botRow = Math.floor((p.y + p.h) / TILE_SIZE);
      for (let c = leftCol; c <= rightCol; c++) {
        if (this.isSolid(c, botRow)) {
          p.y = botRow * TILE_SIZE - p.h;
          p.vy = 0;
          p.grounded = true;
          break;
        }
      }
    } else {
      const topRow = Math.floor(p.y / TILE_SIZE);
      for (let c = leftCol; c <= rightCol; c++) {
        if (this.isSolid(c, topRow)) {
          p.y = (topRow + 1) * TILE_SIZE;
          p.vy = 0;
          break;
        }
      }
    }
  }

  private touchesSpike(p: PlayerState): boolean {
    const startCol = Math.max(0, Math.floor(p.x / TILE_SIZE));
    const endCol = Math.min(GRID_COLS - 1, Math.floor((p.x + p.w) / TILE_SIZE));
    const startRow = Math.max(0, Math.floor(p.y / TILE_SIZE));
    const endRow = Math.min(GRID_ROWS - 1, Math.floor((p.y + p.h) / TILE_SIZE));

    for (let r = startRow; r <= endRow; r++) {
      for (let c = startCol; c <= endCol; c++) {
        const ch: TileChar = this.derived.tiles[r][c];
        if (!isSpikeChar(ch)) continue;
        const pad = 5;
        let sx = c * TILE_SIZE;
        let sy = r * TILE_SIZE;
        let sw = TILE_SIZE;
        let sh = TILE_SIZE;
        if (ch === '^') {
          sx += pad;
          sw -= pad * 2;
          sy += 10;
          sh -= 10;
        } else if (ch === 'v') {
          sx += pad;
          sw -= pad * 2;
          sh -= 10;
        } else if (ch === '<') {
          sy += pad;
          sh -= pad * 2;
          sx += 10;
          sw -= 10;
        } else if (ch === '>') {
          sy += pad;
          sh -= pad * 2;
          sw -= 10;
        }
        if (p.x < sx + sw && p.x + p.w > sx && p.y < sy + sh && p.y + p.h > sy) {
          return true;
        }
      }
    }
    return false;
  }
}
