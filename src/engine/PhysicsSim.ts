import {
  GRID_COLS,
  GRID_ROWS,
  TILE_SIZE,
  WORLD_HEIGHT,
  getLaserBounds,
  getLaserPhase,
  getActiveEntityBounds,
  getLethalBox,
  isSolidFor,
  isSpikeChar,
  type LevelDefinition,
  type MovingEntityBounds,
  type TileChar,
} from '../levels/LevelSchema.ts';
import type { InputState } from '../input/InputTypes.ts';
import {
  KEY_HOME,
  KEY_USED,
  deriveLevelState,
  evaluateTriggers,
  type DerivedLevelState,
  type KeyPlace,
  type PlayerBox,
} from './TriggerEngine.ts';

export const FIXED_DT = 1 / 60;
export const PLAYER_WIDTH = 22;
export const PLAYER_HEIGHT = 26;
export const MOVE_SPEED = 195;
export const GRAVITY = 1350;
export const MAX_FALL_SPEED = 620;
export const JUMP_VELOCITY = -470;
export const BOUNCE_VELOCITY = -650;
export const COYOTE_TIME_S = 0.1;
export const JUMP_BUFFER_S = 0.1;
export const RESPAWN_DELAY_S = 0.3;
/** Velocidad a la que avanza una caja: con uno empujando, con los dos, y la grande (siempre con los dos). */
export const PUSH_SPEED = 110;
export const PUSH_SPEED_PAIR = 140;
export const PUSH_SPEED_BIG = 100;
/** Algo más estrecha que su celda, para que caiga en un hueco de una columna. */
const BOX_SIDE_GAP = 2;
/** Separación (px) a la que dos jugadores empiezan a tocarse, y a la que dejan de hacerlo. */
const TOUCH_GAP = 1;
const UNTOUCH_GAP = 10;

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
  onIce: boolean;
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
  | { type: 'lever'; right: boolean }
  | { type: 'key'; place: KeyPlace }
  | { type: 'death'; playerId: 0 | 1; x: number; y: number; deaths: number }
  | { type: 'respawn' }
  | { type: 'goalEnter'; playerId: 0 | 1 }
  | { type: 'win' };

/** Estado de un jugador que viaja en cada snapshot (sin el squash, que es solo visual). */
export interface PlayerNetState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: -1 | 1;
  grounded: boolean;
  onIce: boolean;
  coyoteTimer: number;
  jumpBufferTimer: number;
  prevJump: boolean;
  alive: boolean;
}

export interface BoxState {
  x: number;
  y: number;
  w: number;
  h: number;
  vy: number;
  big: boolean;
}

/** Todo lo que el Invitado necesita para continuar la simulación del Host desde un tick. */
export interface SimNetState {
  tick: number;
  phase: GamePhase;
  deaths: number;
  trapBitmask: number;
  players: [PlayerNetState, PlayerNetState];
  jumpCount: number;
  jumpTicks: number[];
  pendingDelays: Record<number, number>;
  /** Tick en el que saltó cada trigger que mueve algo (`motion`). */
  trapTicks: Record<number, number>;
  /** Un bit por botón, en el orden de `level.buttons`. */
  pressedBits: number;
  wasPressedBits: number;
  /** En el orden de `level.boxes`. */
  boxes: Array<{ x: number; y: number; vy: number }>;
  /** Palancas (bits 0–7), dónde está cada llave (dos bits cada una, 8–15) y si los jugadores se tocan (16). */
  objectBits: number;
}

export interface PredictOptions {
  /**
   * Última posición de P1 confirmada por el Host. Las trampas y botones solo reaccionan a
   * ella, no a dónde se supone que está P1 ahora: así una suposición errónea sobre el
   * compañero nunca dispara una trampa que el Host no ha disparado.
   */
  confirmedP1: PlayerBox | null;
}

function overlaps(a: PlayerBox, b: PlayerBox): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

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
  public trapTicks: Record<number, number> = {};
  public boxes: BoxState[] = [];
  /** Palancas inclinadas a la derecha. */
  public leverRight: boolean[] = [];
  public keys: KeyPlace[] = [];

  /** Los jugadores se están tocando: la llave solo cambia de manos al empezar a hacerlo. */
  private touching = false;
  private respawnTimer = 0;
  private jumpCount = 0;
  private jumpTicks: number[] = [];
  private pendingDelays: Record<number, number> = {};

  constructor(level: LevelDefinition) {
    this.level = level;
    this.derived = deriveLevelState(level, 0);
    this.players = [
      this.createPlayer(0, level.spawns.p1.col, level.spawns.p1.row),
      this.createPlayer(1, level.spawns.p2.col, level.spawns.p2.row),
    ];
    this.resetButtons();
    this.resetObjects();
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
    this.pendingDelays = {};
    this.trapTicks = {};
    this.currentTick = 0;
    this.resetButtons();
    this.resetObjects();
    this.players = [
      this.createPlayer(0, this.level.spawns.p1.col, this.level.spawns.p1.row),
      this.createPlayer(1, this.level.spawns.p2.col, this.level.spawns.p2.row),
    ];
  }

  public exportNetState(): SimNetState {
    let window = 0;
    for (const tr of this.level.triggers) {
      if (tr.condition.type === 'onJumpCount') {
        window = Math.max(window, tr.condition.simultaneousWindowTicks ?? 0);
      }
    }
    let pressedBits = 0;
    let wasPressedBits = 0;
    (this.level.buttons ?? []).forEach((btn, i) => {
      if (this.buttonPressed[btn.id]) pressedBits |= 1 << i;
      if (this.buttonWasPressed[btn.id]) wasPressedBits |= 1 << i;
    });
    return {
      tick: this.currentTick,
      phase: this.phase,
      deaths: this.deaths,
      trapBitmask: this.trapBitmask,
      players: this.players,
      jumpCount: this.jumpCount,
      jumpTicks: window > 0 ? this.jumpTicks.filter((t) => t >= this.currentTick - window) : [],
      pendingDelays: this.pendingDelays,
      trapTicks: this.trapTicks,
      pressedBits,
      wasPressedBits,
      boxes: this.boxes,
      objectBits: this.objectBits,
    };
  }

  private get objectBits(): number {
    let bits = this.touching ? 1 << 16 : 0;
    this.leverRight.forEach((right, i) => (bits |= right ? 1 << i : 0));
    this.keys.forEach((place, i) => (bits |= place << (8 + i * 2)));
    return bits;
  }

  public importNetState(st: SimNetState): void {
    if (st.trapBitmask !== this.trapBitmask) {
      this.trapBitmask = st.trapBitmask;
      this.derived = deriveLevelState(this.level, st.trapBitmask);
    }
    this.currentTick = st.tick;
    this.phase = st.phase;
    this.deaths = st.deaths;
    this.jumpCount = st.jumpCount;
    this.jumpTicks = st.jumpTicks.slice();
    this.pendingDelays = { ...st.pendingDelays };
    this.trapTicks = { ...st.trapTicks };
    (this.level.buttons ?? []).forEach((btn, i) => {
      this.buttonPressed[btn.id] = (st.pressedBits & (1 << i)) !== 0;
      this.buttonWasPressed[btn.id] = (st.wasPressedBits & (1 << i)) !== 0;
    });
    this.boxes.forEach((box, i) => {
      const src = st.boxes[i];
      if (src) [box.x, box.y, box.vy] = [src.x, src.y, src.vy];
    });
    this.leverRight = this.leverRight.map((_, i) => (st.objectBits & (1 << i)) !== 0);
    this.keys = this.keys.map((_, i) => ((st.objectBits >> (8 + i * 2)) & 3) as KeyPlace);
    this.touching = (st.objectBits & (1 << 16)) !== 0;
    for (let i = 0; i < 2; i++) {
      const src = st.players[i];
      const p = this.players[i];
      p.x = src.x;
      p.y = src.y;
      p.vx = src.vx;
      p.vy = src.vy;
      p.facing = src.facing;
      p.grounded = src.grounded;
      p.onIce = src.onIce;
      p.coyoteTimer = src.coyoteTimer;
      p.jumpBufferTimer = src.jumpBufferTimer;
      p.prevJump = src.prevJump;
      p.alive = src.alive;
    }
  }

  private resetButtons(): void {
    this.buttonPressed = {};
    this.buttonWasPressed = {};
    for (const btn of this.level.buttons ?? []) {
      this.buttonPressed[btn.id] = false;
      this.buttonWasPressed[btn.id] = false;
    }
  }

  private resetObjects(): void {
    this.boxes = (this.level.boxes ?? []).map((_, i) => this.createBox(i));
    this.leverRight = (this.level.levers ?? []).map((l) => l.right ?? false);
    this.keys = (this.level.keys ?? []).map(() => KEY_HOME);
    this.touching = false;
  }

  private createBox(i: number): BoxState {
    const def = this.level.boxes![i];
    const side = (def.size ?? 1) * TILE_SIZE;
    return {
      x: def.col * TILE_SIZE + BOX_SIDE_GAP,
      y: (def.row + 1) * TILE_SIZE - side,
      w: side - BOX_SIDE_GAP * 2,
      h: side,
      vy: 0,
      big: def.size === 2,
    };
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
      onIce: false,
      coyoteTimer: 0,
      jumpBufferTimer: 0,
      prevJump: false,
      inGoal: false,
      alive: true,
      squashX: 1,
      squashY: 1,
    };
  }

  /**
   * Avanza un tick. Con `predict` (solo en el Invitado) se adelanta lo que hará el Host sin
   * decidir por él: ni la muerte de P1 ni la victoria se dan por hechas.
   */
  public step(rawP1: InputState, rawP2: InputState, dt: number = FIXED_DT, predict?: PredictOptions): SimEvent[] {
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

    const prevTick = this.currentTick;
    this.currentTick++;
    const invertedControls = this.derived.controlsInverted;
    const gDir = this.derived.gravityInverted ? -1 : 1;
    const { windVx, jumpScale, speedScale, airJump, autoJump } = this.derived;

    const inputs: [InputState, InputState] = [
      invertedControls ? { left: rawP1.right, right: rawP1.left, jump: rawP1.jump } : rawP1,
      invertedControls ? { left: rawP2.right, right: rawP2.left, jump: rawP2.jump } : rawP2,
    ];

    const prevPos: [{ x: number; y: number; grounded: boolean }, { x: number; y: number; grounded: boolean }] = [
      { x: this.players[0].x, y: this.players[0].y, grounded: this.players[0].grounded },
      { x: this.players[1].x, y: this.players[1].y, grounded: this.players[1].grounded },
    ];

    // Precalcular plataformas móviles del tick anterior y actual para colisión y transporte
    const movingPlatforms: Array<{ prev: MovingEntityBounds; curr: MovingEntityBounds }> = [];
    for (const ent of this.level.movingEntities ?? []) {
      if (ent.kind !== 'platform') continue;
      const prev = getActiveEntityBounds(ent, prevTick, this.trapBitmask, this.trapTicks);
      const curr = getActiveEntityBounds(ent, this.currentTick, this.trapBitmask, this.trapTicks);
      if (prev && curr) movingPlatforms.push({ prev, curr });
    }

    // 1. Timers de input (coyote + jump buffer), hielo, viento y velocidad
    for (let i = 0; i < 2; i++) {
      const p = this.players[i];
      const inp = inputs[i];

      if (p.grounded) {
        p.coyoteTimer = COYOTE_TIME_S;
      } else {
        p.coyoteTimer = Math.max(0, p.coyoteTimer - dt);
      }

      if ((inp.jump && !p.prevJump) || (autoJump && p.grounded)) {
        p.jumpBufferTimer = JUMP_BUFFER_S;
      } else {
        p.jumpBufferTimer = Math.max(0, p.jumpBufferTimer - dt);
      }
      p.prevJump = inp.jump;

      const moveDir = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
      const targetVx = moveDir * MOVE_SPEED * speedScale + windVx;
      if (p.onIce && p.grounded) {
        // Inercia resbaladiza en bloques de hielo
        const accel = moveDir !== 0 ? 480 : 145;
        if (p.vx < targetVx) p.vx = Math.min(targetVx, p.vx + accel * dt);
        else if (p.vx > targetVx) p.vx = Math.max(targetVx, p.vx - accel * dt);
      } else {
        p.vx = targetVx;
      }
      if (moveDir !== 0) {
        p.facing = moveDir > 0 ? 1 : -1;
      }

      if (p.jumpBufferTimer > 0 && (p.coyoteTimer > 0 || airJump)) {
        p.vy = JUMP_VELOCITY * jumpScale * gDir;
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

      // Corte suave al soltar salto
      if (!inp.jump && p.vy * gDir < -180) {
        p.vy *= 0.88;
      }
      p.vy += GRAVITY * gDir * dt;
      if (p.vy > MAX_FALL_SPEED) p.vy = MAX_FALL_SPEED;
      if (p.vy < -MAX_FALL_SPEED) p.vy = -MAX_FALL_SPEED;

      p.squashX += (1 - p.squashX) * 0.25;
      p.squashY += (1 - p.squashY) * 0.25;
    }

    // 2. Detectar quién estaba apoyado sobre la cabeza del compañero
    const carrierBefore: [number, number] = [-1, -1];
    for (let i = 0; i < 2; i++) {
      if (this.isStandingOn(this.players[i], this.players[1 - i], gDir)) {
        carrierBefore[i] = 1 - i;
      }
    }

    // 2b. Empujar y dejar caer las cajas, llevándose a quien vaya encima
    if (this.boxes.length > 0) this.moveBoxes(dt, gDir, movingPlatforms);

    // 3. Mover y colisionar contra el escenario
    for (let i = 0; i < 2; i++) {
      const p = this.players[i];
      p.grounded = false;
      p.onIce = false;
      this.moveAndCollideX(p, p.vx * dt);
      const bounced = this.moveAndCollideY(p, p.vy * dt, gDir);
      if (bounced) {
        p.vy = BOUNCE_VELOCITY * gDir;
        p.grounded = false;
        p.coyoteTimer = 0;
        p.squashX = 0.78;
        p.squashY = 1.28;
        events.push({ type: 'jump', playerId: p.id });
      }
    }

    // 3b. Colisión y transporte en plataformas móviles (one-way superior según gravedad)
    for (let i = 0; i < 2; i++) {
      const p = this.players[i];
      for (const mp of movingPlatforms) {
        const overlapX = Math.min(p.x + p.w, mp.curr.x + mp.curr.w) - Math.max(p.x, mp.curr.x);
        if (overlapX <= 2) continue;

        const platDx = mp.curr.x - mp.prev.x;
        const platDy = mp.curr.y - mp.prev.y;

        if (gDir === 1) {
          const wasAbove = prevPos[i].y + p.h <= mp.prev.y + 8;
          const nowTouching = p.y + p.h >= mp.curr.y && p.y + p.h <= mp.curr.y + mp.curr.h + 10;
          if (wasAbove && nowTouching && p.vy >= -20) {
            p.y = mp.curr.y - p.h;
            p.vy = 0;
            p.grounded = true;
            if (Math.abs(platDx) > 0.001) this.moveAndCollideX(p, platDx);
            if (Math.abs(platDy) > 0.001 && p.y + p.h > mp.curr.y) p.y = mp.curr.y - p.h;
          }
        } else {
          const wasBelow = prevPos[i].y >= mp.prev.y + mp.prev.h - 8;
          const nowTouching = p.y <= mp.curr.y + mp.curr.h && p.y >= mp.curr.y - 10;
          if (wasBelow && nowTouching && p.vy <= 20) {
            p.y = mp.curr.y + mp.curr.h;
            p.vy = 0;
            p.grounded = true;
            if (Math.abs(platDx) > 0.001) this.moveAndCollideX(p, platDx);
          }
        }
      }
    }

    // 4. Transportar al jugador apoyado sobre la cabeza del compañero
    for (let i = 0; i < 2; i++) {
      const cIdx = carrierBefore[i];
      if (cIdx === -1) continue;
      const rider = this.players[i];
      const carrier = this.players[cIdx];
      const carrierDx = carrier.x - prevPos[cIdx].x;
      const carrierDy = carrier.y - prevPos[cIdx].y;
      if ((rider.vy - carrier.vy) * gDir >= -10) {
        if (Math.abs(carrierDx) > 0.001) {
          this.moveAndCollideX(rider, carrierDx);
        }
        if (carrierDy * gDir < 0) {
          this.moveAndCollideY(rider, carrierDy, gDir);
        }
      }
    }

    // 5. Colisión sólida one-way superior entre jugadores
    let anyStacked = false;
    for (let i = 0; i < 2; i++) {
      const a = this.players[i];
      const b = this.players[1 - i];
      const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      if (gDir === 1) {
        const prevBottomA = prevPos[i].y + a.h;
        const currBottomA = a.y + a.h;
        if (overlapX > 4 && a.vy >= 0 && prevBottomA <= prevPos[1 - i].y + 8 && currBottomA >= b.y) {
          a.y = b.y - a.h;
          a.vy = 0;
          a.grounded = true;
          anyStacked = true;
        }
      } else {
        const prevTopA = prevPos[i].y;
        const currTopA = a.y;
        if (overlapX > 4 && a.vy <= 0 && prevTopA >= prevPos[1 - i].y + b.h - 8 && currTopA <= b.y + b.h) {
          a.y = b.y + b.h;
          a.vy = 0;
          a.grounded = true;
          anyStacked = true;
        }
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

    // 6. Botones y evaluación declarativa de triggers (con retardo delayTicks)
    const triggerP1: PlayerBox = predict?.confirmedP1 ?? this.players[0];
    for (const btn of this.level.buttons ?? []) {
      const bx = btn.col * TILE_SIZE;
      const by = btn.row * TILE_SIZE + TILE_SIZE - 14;
      const bw = TILE_SIZE;
      const bh = 14;
      const pressedNow = [triggerP1, this.players[1], ...this.boxes].some(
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

    this.updateLevers(events, predict !== undefined);
    this.updateKeys(events, predict !== undefined);

    const prevMask = this.trapBitmask;
    const nextMask = evaluateTriggers({
      level: this.level,
      trapBitmask: prevMask,
      players: [triggerP1, this.players[1]],
      buttonPressed: this.buttonPressed,
      buttonWasPressed: this.buttonWasPressed,
      boxes: this.boxes,
      leverRight: this.leverRight,
      keys: this.keys,
      playersStacked: anyStacked,
      jumpCount: this.jumpCount,
      jumpTicks: this.jumpTicks,
      currentTick: this.currentTick,
      predicting: predict !== undefined,
      pendingDelays: this.pendingDelays,
    });

    if (nextMask !== prevMask) {
      this.trapBitmask = nextMask;
      this.derived = deriveLevelState(this.level, this.trapBitmask);
      const moved = new Set((this.level.movingEntities ?? []).filter((e) => e.motion).map((e) => e.triggerBit));
      // Ejecutar swapPlayers y sendTo one-shot cuando su bit cambia 0 -> 1
      for (let i = 0; i < this.level.triggers.length; i++) {
        const bit = 1 << i;
        if ((prevMask & bit) === 0 && (nextMask & bit) !== 0) {
          if (moved.has(i)) this.trapTicks[i] = this.currentTick;
          const action = this.level.triggers[i].action;
          if (action.type === 'sendTo') {
            [action.p1, action.p2].forEach((to, k) => {
              if (to) this.players[k] = { ...this.createPlayer(k as 0 | 1, to.col, to.row), prevJump: this.players[k].prevJump };
            });
            if (predict) predict.confirmedP1 = null;
          }
          if (action.type === 'swapPlayers') {
            const tmpX = this.players[0].x;
            const tmpY = this.players[0].y;
            this.players[0].x = this.players[1].x;
            this.players[0].y = this.players[1].y;
            this.players[1].x = tmpX;
            this.players[1].y = tmpY;
            // La posición confirmada de P1 era la de antes del intercambio
            if (predict) predict.confirmedP1 = null;
          }
        }
      }
      events.push({ type: 'trap', trapBitmask: this.trapBitmask });
    }

    // 7. Detección de muerte (pinchos, sierras, láseres o caída/subida fuera del mapa)
    for (let i = predict ? 1 : 0; i < 2; i++) {
      const p = this.players[i];
      if (
        this.derived.deadly ||
        p.y > WORLD_HEIGHT + 24 ||
        p.y + p.h < -24 ||
        this.touchesSpike(p) ||
        this.touchesHazardEntity(p)
      ) {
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

    // 8. Puerta meta (exige ambos jugadores dentro)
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

    if (!predict && this.players[0].inGoal && this.players[1].inGoal) {
      this.phase = 'won';
      events.push({ type: 'win' });
    }

    return events;
  }

  /** Hacia dónde y a qué velocidad va una caja: hay que estar en el suelo, pegado a ella y andando. */
  private pushSpeed(box: BoxState): number {
    let push = 0;
    let pushers = 0;
    for (const p of this.players) {
      if (!p.grounded || p.vx === 0 || p.y + p.h <= box.y + 4 || p.y >= box.y + box.h - 4) continue;
      const gap = p.vx > 0 ? box.x - (p.x + p.w) : p.x - (box.x + box.w);
      if (Math.abs(gap) > 1.5) continue;
      push += Math.sign(p.vx);
      pushers++;
    }
    if (push === 0 || (box.big && pushers < 2)) return 0;
    return Math.sign(push) * (box.big ? PUSH_SPEED_BIG : pushers === 2 ? PUSH_SPEED_PAIR : PUSH_SPEED);
  }

  private moveBoxes(dt: number, gDir: 1 | -1, platforms: Array<{ prev: MovingEntityBounds; curr: MovingEntityBounds }>): void {
    // Todo se decide con las posiciones del tick anterior: da igual en qué orden estén las cajas
    const speeds = this.boxes.map((box) => this.pushSpeed(box));
    const riders = this.boxes.map((box) => this.players.filter((p) => this.isStandingOn(p, box, gDir)));
    this.boxes.forEach((box, k) => {
      const fromX = box.x;
      if (speeds[k] !== 0) this.moveBoxX(box, speeds[k] * dt);

      const fromY = box.y;
      box.vy = Math.max(-MAX_FALL_SPEED, Math.min(MAX_FALL_SPEED, box.vy + GRAVITY * gDir * dt));
      box.y += box.vy * dt;
      const floor = this.boxFloor(box, fromY, gDir, platforms);
      if (floor) {
        box.y = gDir === 1 ? floor.y - box.h : floor.y;
        box.vy = 0;
        if (floor.dx !== 0) this.moveBoxX(box, floor.dx);
      }
      const dx = box.x - fromX;
      if (dx !== 0) for (const p of riders[k]) this.moveAndCollideX(p, dx);
      if (box.y > WORLD_HEIGHT + 24 || box.y + box.h < -24) Object.assign(box, this.createBox(k));
    });
  }

  private moveBoxX(box: BoxState, dx: number): void {
    const from = box.x;
    box.x += dx;
    const col = Math.floor((dx > 0 ? box.x + box.w : box.x) / TILE_SIZE);
    const topRow = Math.floor((box.y + 0.5) / TILE_SIZE);
    const botRow = Math.floor((box.y + box.h - 0.5) / TILE_SIZE);
    for (let r = topRow; r <= botRow; r++) {
      if (this.isSolid(col, r, null)) box.x = dx > 0 ? col * TILE_SIZE - box.w : (col + 1) * TILE_SIZE;
    }
    // Ni otra caja ni un jugador que esté al otro lado se dejan arrastrar
    for (const o of [...this.boxes, ...this.players]) {
      if (o === box || o.y + 2 >= box.y + box.h || o.y + o.h <= box.y + 2) continue;
      if (dx > 0 && o.x >= from + box.w - 1) box.x = Math.min(box.x, o.x - box.w);
      if (dx < 0 && o.x + o.w <= from + 1) box.x = Math.max(box.x, o.x + o.w);
    }
    if ((box.x - from) * dx < 0) box.x = from;
  }

  /** Lo que detiene la caída de una caja: suelo, plataforma, otra caja o la cabeza de un jugador. */
  private boxFloor(
    box: BoxState,
    fromY: number,
    gDir: 1 | -1,
    platforms: Array<{ prev: MovingEntityBounds; curr: MovingEntityBounds }>
  ): { y: number; dx: number } | null {
    const down = gDir === 1;
    const edge = down ? box.y + box.h : box.y;
    const fromEdge = down ? fromY + box.h : fromY;
    const row = Math.floor(edge / TILE_SIZE);
    const lastCol = Math.floor((box.x + box.w - 0.5) / TILE_SIZE);
    for (let c = Math.floor((box.x + 0.5) / TILE_SIZE); c <= lastCol; c++) {
      if (this.isSolid(c, row, null)) return { y: (down ? row : row + 1) * TILE_SIZE, dx: 0 };
    }
    const lands = (b: { x: number; y: number; w: number; h: number }, before: number, reach: number): boolean => {
      if (Math.min(box.x + box.w, b.x + b.w) - Math.max(box.x, b.x) <= 2) return false;
      const y = down ? b.y : b.y + b.h;
      return (fromEdge - before) * gDir <= reach && (edge - y) * gDir >= 0;
    };
    for (const { prev, curr } of platforms) {
      if (lands(curr, down ? prev.y : prev.y + prev.h, 8)) return { y: down ? curr.y : curr.y + curr.h, dx: curr.x - prev.x };
    }
    for (const o of [...this.boxes, ...this.players]) {
      const y = down ? o.y : o.y + o.h;
      if (o !== box && lands(o, y, 6)) return { y, dx: 0 };
    }
    return null;
  }

  /** En el Invitado, lo que haga P1 con palancas y llaves llega en los snapshots del Host. */
  private updateLevers(events: SimEvent[], guest: boolean): void {
    (this.level.levers ?? []).forEach((lever, i) => {
      const box = { x: lever.col * TILE_SIZE + 10, y: lever.row * TILE_SIZE + 6, w: 10, h: 24 };
      for (const p of guest ? [this.players[1]] : this.players) {
        const right = p.vx > 0;
        if (Math.abs(p.vx) < 20 || this.leverRight[i] === right || !overlaps(p, box)) continue;
        this.leverRight[i] = right;
        events.push({ type: 'lever', right });
      }
    });
  }

  private updateKeys(events: SimEvent[], guest: boolean): void {
    const defs = this.level.keys;
    if (!defs || defs.length === 0) return;
    const give = (i: number, place: KeyPlace) => {
      this.keys[i] = place;
      events.push({ type: 'key', place });
    };
    if (!guest) {
      const [a, b] = this.players;
      const gap = Math.max(a.x - b.x - b.w, b.x - a.x - a.w, a.y - b.y - b.h, b.y - a.y - a.h);
      const touching = gap <= (this.touching ? UNTOUCH_GAP : TOUCH_GAP);
      if (touching && !this.touching) {
        this.keys.forEach((place, i) => {
          if (place !== KEY_HOME && place !== KEY_USED) give(i, (3 - place) as KeyPlace);
        });
      }
      this.touching = touching;
    }
    defs.forEach((def, i) => {
      for (const p of guest ? [this.players[1]] : this.players) {
        const mine = (p.id + 1) as KeyPlace;
        const { col, row, w = 1, h = 1 } = def.lock;
        const spot = { x: def.col * TILE_SIZE + 5, y: def.row * TILE_SIZE + 3, w: 20, h: 27 };
        const lock = { x: col * TILE_SIZE - 4, y: row * TILE_SIZE - 4, w: w * TILE_SIZE + 8, h: h * TILE_SIZE + 8 };
        if (this.keys[i] === KEY_HOME && overlaps(p, spot)) give(i, mine);
        if (this.keys[i] === mine && overlaps(p, lock)) give(i, KEY_USED);
      }
    });
  }

  private isStandingOn(rider: PlayerState, carrier: PlayerBox, gDir: 1 | -1): boolean {
    const overlapX = Math.min(rider.x + rider.w, carrier.x + carrier.w) - Math.max(rider.x, carrier.x);
    if (overlapX <= 4) return false;
    if (gDir === 1) {
      return Math.abs(rider.y + rider.h - carrier.y) <= 2.5 && rider.vy >= -5;
    }
    return Math.abs(rider.y - (carrier.y + carrier.h)) <= 2.5 && rider.vy <= 5;
  }

  private getTileAt(col: number, row: number): TileChar {
    if (col < 0 || col >= GRID_COLS) return '#';
    if (row < 0 || row >= GRID_ROWS) return '.';
    return this.derived.tiles[row][col];
  }

  private isSolid(col: number, row: number, who: 0 | 1 | null): boolean {
    if (col < 0 || col >= GRID_COLS) return true;
    if (row < 0 || row >= GRID_ROWS) return false; // Permitir caída o salida superior mortal
    return isSolidFor(this.derived.tiles[row][col], who);
  }

  private moveAndCollideX(p: PlayerState, dx: number): void {
    const from = p.x;
    p.x += dx;
    if (dx === 0) return;
    const topRow = Math.floor((p.y + 0.5) / TILE_SIZE);
    const botRow = Math.floor((p.y + p.h - 0.5) / TILE_SIZE);

    if (dx > 0) {
      const rightCol = Math.floor((p.x + p.w) / TILE_SIZE);
      for (let r = topRow; r <= botRow; r++) {
        if (this.isSolid(rightCol, r, p.id)) {
          p.x = rightCol * TILE_SIZE - p.w;
          p.vx = 0;
          break;
        }
      }
    } else {
      const leftCol = Math.floor(p.x / TILE_SIZE);
      for (let r = topRow; r <= botRow; r++) {
        if (this.isSolid(leftCol, r, p.id)) {
          p.x = (leftCol + 1) * TILE_SIZE;
          p.vx = 0;
          break;
        }
      }
    }

    for (const box of this.boxes) {
      if (p.y + p.h <= box.y + 3 || p.y >= box.y + box.h - 3 || p.x + p.w <= box.x || p.x >= box.x + box.w) continue;
      // Quien ya estaba dentro (un traslado, por ejemplo) puede salir
      if (dx > 0 ? from + p.w > box.x + 1 : from < box.x + box.w - 1) continue;
      p.x = dx > 0 ? box.x - p.w : box.x + box.w;
      p.vx = 0;
    }
  }

  private moveAndCollideY(p: PlayerState, dy: number, gDir: 1 | -1): boolean {
    let bounced = false;
    const from = p.y;
    p.y += dy;
    const leftCol = Math.floor((p.x + 0.5) / TILE_SIZE);
    const rightCol = Math.floor((p.x + p.w - 0.5) / TILE_SIZE);

    if (dy >= 0) {
      const botRow = Math.floor((p.y + p.h) / TILE_SIZE);
      for (let c = leftCol; c <= rightCol; c++) {
        const ch = this.getTileAt(c, botRow);
        if (isSolidFor(ch, p.id)) {
          p.y = botRow * TILE_SIZE - p.h;
          if (gDir === 1) {
            p.vy = 0;
            p.grounded = true;
            if (ch === 'I') p.onIce = true;
            if (ch === 'J') bounced = true;
          } else {
            p.vy = 0;
          }
          break;
        }
      }
    } else {
      const topRow = Math.floor(p.y / TILE_SIZE);
      for (let c = leftCol; c <= rightCol; c++) {
        const ch = this.getTileAt(c, topRow);
        if (isSolidFor(ch, p.id)) {
          p.y = (topRow + 1) * TILE_SIZE;
          if (gDir === -1) {
            p.vy = 0;
            p.grounded = true;
            if (ch === 'I') p.onIce = true;
            if (ch === 'J') bounced = true;
          } else {
            p.vy = 0;
          }
          break;
        }
      }
    }

    for (const box of this.boxes) {
      if (Math.min(p.x + p.w, box.x + box.w) - Math.max(p.x, box.x) <= 1) continue;
      const onTop = dy >= 0 && from + p.h <= box.y + 6 && p.y + p.h >= box.y;
      const below = dy < 0 && from >= box.y + box.h - 6 && p.y <= box.y + box.h;
      if (!onTop && !below) continue;
      p.y = onTop ? box.y - p.h : box.y + box.h;
      p.vy = 0;
      bounced = false;
      if (onTop === (gDir === 1)) p.grounded = true;
    }
    return bounced;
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

  private touchesHazardEntity(p: PlayerState): boolean {
    const pcx = p.x + p.w * 0.5;
    const pcy = p.y + p.h * 0.5;

    for (const ent of this.level.movingEntities ?? []) {
      if (ent.kind === 'platform') continue;
      const b = getActiveEntityBounds(ent, this.currentTick, this.trapBitmask, this.trapTicks);
      if (!b) continue;
      if (ent.kind !== 'saw') {
        const k = getLethalBox(ent, b);
        if (p.x < k.x + k.w && p.x + p.w > k.x && p.y < k.y + k.h && p.y + p.h > k.y) return true;
        continue;
      }
      const scx = b.x + b.w * 0.5;
      const scy = b.y + b.h * 0.5;
      const sawRadius = Math.min(b.w, b.h) * 0.42;
      const playerRadius = 9;
      if (Math.hypot(pcx - scx, pcy - scy) < sawRadius + playerRadius) {
        return true;
      }
    }

    for (const laser of this.level.lasers ?? []) {
      if (getLaserPhase(laser, this.currentTick) !== 'on') continue;
      const lb = getLaserBounds(laser);
      if (p.x + 2 < lb.x + lb.w && p.x + p.w - 2 > lb.x && p.y + 2 < lb.y + lb.h && p.y + p.h - 2 > lb.y) {
        return true;
      }
    }

    return false;
  }
}
