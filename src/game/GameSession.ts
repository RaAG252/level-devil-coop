import type { Haptics } from '../audio/Haptics.ts';
import { SoundFX } from '../audio/SoundFX.ts';
import {
  FIXED_DT,
  GRAVITY,
  JUMP_VELOCITY,
  BOUNCE_VELOCITY,
  MAX_FALL_SPEED,
  MOVE_SPEED,
  PLAYER_HEIGHT,
  PLAYER_WIDTH,
  COYOTE_TIME_S,
  JUMP_BUFFER_S,
  PhysicsSim,
} from '../engine/PhysicsSim.ts';
import { Renderer, type ActivePing, type RenderPlayer } from '../engine/Renderer.ts';
import { deriveLevelState, type DerivedLevelState } from '../engine/TriggerEngine.ts';
import { emptyInput, inputsEqual, mergeInputs, type InputState } from '../input/InputTypes.ts';
import type { KeyboardControls } from '../input/KeyboardControls.ts';
import type { TouchControls } from '../input/TouchControls.ts';
import { LEVELS, TOTAL_LEVELS, getLevelById } from '../levels/index.ts';
import {
  GRID_COLS,
  GRID_ROWS,
  TILE_SIZE,
  getMovingEntityBounds,
  isSolidChar,
  type LevelDefinition,
} from '../levels/LevelSchema.ts';
import {
  encodeDieEvent,
  encodeHeartbeat,
  encodeInput,
  encodeLevelEvent,
  encodePauseEvent,
  encodePingEvent,
  encodeProgressEvent,
  encodeResetEvent,
  encodeSnapshot,
  encodeWinEvent,
  parseMessage,
  type GameTransport,
  type PingKind,
} from '../net/GameTransport.ts';

export type SessionMode = 'menu' | 'local' | 'host' | 'guest';

export interface SessionHudCallbacks {
  onHudUpdate: (info: {
    mode: SessionMode;
    levelId: number;
    levelName: string;
    deaths: number;
    won: boolean;
    hasNextLevel: boolean;
    remotePaused: boolean;
    customLevel: boolean;
  }) => void;
  onLevelWin?: (levelId: number, deaths: number, mode: SessionMode) => void;
  onRemoteProgress?: (unlockedLevel: number, playerName: string) => void;
}

interface NetSnapshotSample {
  timeMs: number;
  p1x: number;
  p1y: number;
  p2x: number;
  p2y: number;
  trapBitmask: number;
  tick: number;
}

const NET_SEND_INTERVAL_MS = 1000 / 30;
const INTERP_DELAY_MS = 48;
const HEARTBEAT_MS = 2000;
const PING_DURATION_S = 1.8;

export class GameSession {
  private readonly renderer: Renderer;
  private readonly keyboard: KeyboardControls;
  private readonly touch: TouchControls;
  private readonly sfx: SoundFX;
  private readonly haptics: Haptics;
  private readonly callbacks: SessionHudCallbacks;

  private mode: SessionMode = 'menu';
  private transport: GameTransport | null = null;
  private level: LevelDefinition = LEVELS[0];
  private customLevelActive = false;
  private sim: PhysicsSim = new PhysicsSim(LEVELS[0]);
  private localPaused = false;
  private remotePaused = false;
  private activePings: ActivePing[] = [];

  // Estado y predicción local del Invitado (P2)
  private guestDerived: DerivedLevelState = deriveLevelState(LEVELS[0], 0);
  private guestMask = 0;
  private guestTick = 0;
  private guestDeaths = 0;
  private guestWon = false;
  private guestAlive = true;
  private guestSnapshots: NetSnapshotSample[] = [];
  private guestRenderPlayers: [RenderPlayer, RenderPlayer];
  private guestButtonPressed: Record<string, boolean> = {};
  private guestPred = {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    grounded: false,
    onIce: false,
    coyoteTimer: 0,
    jumpBufferTimer: 0,
    prevJump: false,
    facing: 1 as -1 | 1,
  };

  // Red
  private remoteGuestInput: InputState = emptyInput();
  private lastSentGuestInput: InputState = emptyInput();
  private lastGuestSendMs = 0;
  private lastHeartbeatMs = 0;
  private simTickCounter = 0;

  // Bucle principal
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private accumulator = 0;
  private elapsedS = 0;
  private running = false;

  constructor(
    renderer: Renderer,
    keyboard: KeyboardControls,
    touch: TouchControls,
    sfx: SoundFX,
    haptics: Haptics,
    callbacks: SessionHudCallbacks
  ) {
    this.renderer = renderer;
    this.keyboard = keyboard;
    this.touch = touch;
    this.sfx = sfx;
    this.haptics = haptics;
    this.callbacks = callbacks;
    this.guestRenderPlayers = [
      this.makeGuestPlayer(0, this.level.spawns.p1),
      this.makeGuestPlayer(1, this.level.spawns.p2),
    ];
    this.resetGuestPred();
  }

  private makeGuestPlayer(id: 0 | 1, spawn: { col: number; row: number }): RenderPlayer {
    return {
      id,
      x: spawn.col * TILE_SIZE + (TILE_SIZE - PLAYER_WIDTH) * 0.5,
      y: (spawn.row + 1) * TILE_SIZE - PLAYER_HEIGHT,
      w: PLAYER_WIDTH,
      h: PLAYER_HEIGHT,
      vx: 0,
      vy: 0,
      facing: 1,
      alive: true,
      inGoal: false,
      squashX: 1,
      squashY: 1,
    };
  }

  private resetGuestPred(): void {
    const p2 = this.guestRenderPlayers[1];
    this.guestPred = {
      x: p2.x,
      y: p2.y,
      vx: 0,
      vy: 0,
      grounded: false,
      onIce: false,
      coyoteTimer: 0,
      jumpBufferTimer: 0,
      prevJump: false,
      facing: 1,
    };
  }

  public startLoop(): void {
    if (this.running) return;
    this.running = true;
    this.lastFrameMs = performance.now();
    const tick = (nowMs: number) => {
      if (!this.running) return;
      const rawDt = (nowMs - this.lastFrameMs) / 1000;
      this.lastFrameMs = nowMs;
      const frameDt = Math.max(0, Math.min(0.1, rawDt));
      this.elapsedS += frameDt;

      this.update(frameDt, nowMs);
      this.render();

      this.rafId = window.requestAnimationFrame(tick);
    };
    this.rafId = window.requestAnimationFrame(tick);
  }

  public stopLoop(): void {
    this.running = false;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public getMode(): SessionMode {
    return this.mode;
  }

  public getLevelId(): number {
    return this.level.id;
  }

  public getDeaths(): number {
    return this.mode === 'guest' ? this.guestDeaths : this.sim.deaths;
  }

  public isCustomLevel(): boolean {
    return this.customLevelActive;
  }

  public setPaused(paused: boolean, syncNet = true): void {
    if (this.localPaused === paused) return;
    this.localPaused = paused;
    this.accumulator = 0;
    if (syncNet && this.transport && (this.mode === 'host' || this.mode === 'guest')) {
      this.transport.send(encodePauseEvent(paused));
    }
    this.notifyHud();
  }

  public sendProgress(unlockedLevel: number, playerName: string): void {
    if (this.transport) {
      this.transport.send(encodeProgressEvent(unlockedLevel, playerName));
    }
  }

  public sendPing(kind: PingKind): void {
    const playerId: 0 | 1 = this.mode === 'guest' ? 1 : 0;
    this.pushPing(playerId, kind);
    this.sfx.playPing(kind);
    this.haptics.light();
    if (this.transport && (this.mode === 'host' || this.mode === 'guest')) {
      this.transport.send(encodePingEvent(playerId, kind));
    }
  }

  private pushPing(playerId: 0 | 1, kind: PingKind): void {
    this.activePings = this.activePings.filter((p) => p.playerId !== playerId);
    this.activePings.push({ playerId, kind, remainingS: PING_DURATION_S });
  }

  public startLocal(levelId = 1): void {
    this.transport = null;
    this.mode = 'local';
    this.customLevelActive = false;
    this.localPaused = false;
    this.remotePaused = false;
    this.activePings = [];
    this.level = getLevelById(levelId);
    this.sim = new PhysicsSim(this.level);
    this.remoteGuestInput = emptyInput();
    this.accumulator = 0;
    this.simTickCounter = 0;
    this.notifyHud();
  }

  public startCustomLevel(level: LevelDefinition): void {
    this.transport = null;
    this.mode = 'local';
    this.customLevelActive = true;
    this.localPaused = false;
    this.remotePaused = false;
    this.activePings = [];
    this.level = level;
    this.sim = new PhysicsSim(level);
    this.remoteGuestInput = emptyInput();
    this.accumulator = 0;
    this.notifyHud();
  }

  public startHost(
    transport: GameTransport,
    levelId = 1,
    hostProgress?: { unlockedLevel: number; playerName: string }
  ): void {
    this.transport = transport;
    this.mode = 'host';
    this.customLevelActive = false;
    this.localPaused = false;
    this.remotePaused = false;
    this.activePings = [];
    this.level = getLevelById(levelId);
    this.sim = new PhysicsSim(this.level);
    this.remoteGuestInput = emptyInput();
    this.accumulator = 0;
    this.simTickCounter = 0;
    this.lastHeartbeatMs = performance.now();

    this.bindHostMessages(transport);

    if (hostProgress) {
      transport.send(encodeProgressEvent(hostProgress.unlockedLevel, hostProgress.playerName));
    }
    transport.send(encodeLevelEvent(this.level.id));
    this.sendSnapshotNow();
    this.notifyHud();
  }

  public reattachHost(
    transport: GameTransport,
    hostProgress?: { unlockedLevel: number; playerName: string }
  ): void {
    this.transport = transport;
    this.localPaused = false;
    this.remotePaused = false;
    this.lastHeartbeatMs = performance.now();
    this.bindHostMessages(transport);
    if (hostProgress) {
      transport.send(encodeProgressEvent(hostProgress.unlockedLevel, hostProgress.playerName));
    }
    transport.send(encodeLevelEvent(this.level.id));
    this.sendSnapshotNow();
    transport.send(encodePauseEvent(false));
    this.notifyHud();
  }

  private bindHostMessages(transport: GameTransport): void {
    transport.onMessage((line) => {
      const msg = parseMessage(line);
      if (!msg) return;
      if (msg.kind === 'input') {
        this.remoteGuestInput = msg.input;
      } else if (msg.kind === 'heartbeat') {
        if (msg.phase === 'PING') transport.send(encodeHeartbeat('PONG'));
      } else if (msg.kind === 'event') {
        if (msg.event === 'PRG') {
          this.callbacks.onRemoteProgress?.(msg.unlockedLevel, msg.playerName);
        } else if (msg.event === 'PAU') {
          this.remotePaused = msg.paused;
          this.notifyHud();
        } else if (msg.event === 'PIN') {
          this.pushPing(msg.playerId, msg.ping);
          this.sfx.playPing(msg.ping);
          this.haptics.light();
        }
      }
    });
  }

  public startGuest(
    transport: GameTransport,
    guestProgress?: { unlockedLevel: number; playerName: string }
  ): void {
    this.transport = transport;
    this.mode = 'guest';
    this.customLevelActive = false;
    this.localPaused = false;
    this.remotePaused = false;
    this.activePings = [];
    this.resetGuestState(LEVELS[0]);
    this.lastSentGuestInput = emptyInput();
    this.lastGuestSendMs = 0;
    this.lastHeartbeatMs = performance.now();

    this.bindGuestMessages(transport);

    if (guestProgress) {
      transport.send(encodeProgressEvent(guestProgress.unlockedLevel, guestProgress.playerName));
    }

    this.notifyHud();
  }

  public reattachGuest(
    transport: GameTransport,
    guestProgress?: { unlockedLevel: number; playerName: string }
  ): void {
    this.transport = transport;
    this.localPaused = false;
    this.remotePaused = false;
    this.lastHeartbeatMs = performance.now();
    this.bindGuestMessages(transport);
    if (guestProgress) {
      transport.send(encodeProgressEvent(guestProgress.unlockedLevel, guestProgress.playerName));
    }
    transport.send(encodePauseEvent(false));
    this.notifyHud();
  }

  private bindGuestMessages(transport: GameTransport): void {
    transport.onMessage((line) => {
      const msg = parseMessage(line);
      if (!msg) return;
      if (msg.kind === 'snapshot') {
        this.handleGuestSnapshot(msg.p1x, msg.p1y, msg.p2x, msg.p2y, msg.trapBitmask, msg.tick);
      } else if (msg.kind === 'heartbeat') {
        if (msg.phase === 'PING') transport.send(encodeHeartbeat('PONG'));
      } else if (msg.kind === 'event') {
        if (msg.event === 'LVL') {
          const nextLvl = getLevelById(msg.levelId);
          this.resetGuestState(nextLvl);
          this.notifyHud();
        } else if (msg.event === 'DIE') {
          this.guestDeaths = msg.deaths;
          this.guestAlive = false;
          this.sfx.playDeath();
          this.haptics.death();
          const midX = (this.guestRenderPlayers[0].x + this.guestRenderPlayers[1].x) * 0.5 + PLAYER_WIDTH * 0.5;
          const midY = (this.guestRenderPlayers[0].y + this.guestRenderPlayers[1].y) * 0.5 + PLAYER_HEIGHT * 0.5;
          this.renderer.spawnDeathBurst(midX, midY, 1);
          this.notifyHud();
        } else if (msg.event === 'RST') {
          this.guestMask = 0;
          this.guestTick = 0;
          this.guestDerived = deriveLevelState(this.level, 0);
          this.guestWon = false;
          this.guestAlive = true;
          this.guestSnapshots = [];
          this.guestRenderPlayers = [
            this.makeGuestPlayer(0, this.level.spawns.p1),
            this.makeGuestPlayer(1, this.level.spawns.p2),
          ];
          this.resetGuestPred();
          this.notifyHud();
        } else if (msg.event === 'WIN') {
          this.guestWon = true;
          this.sfx.playWin();
          this.haptics.medium();
          this.callbacks.onLevelWin?.(this.level.id, this.guestDeaths, 'guest');
          this.notifyHud();
        } else if (msg.event === 'PRG') {
          this.callbacks.onRemoteProgress?.(msg.unlockedLevel, msg.playerName);
        } else if (msg.event === 'PAU') {
          this.remotePaused = msg.paused;
          this.notifyHud();
        } else if (msg.event === 'PIN') {
          this.pushPing(msg.playerId, msg.ping);
          this.sfx.playPing(msg.ping);
          this.haptics.light();
        }
      }
    });
  }

  public returnToMenu(previewLevelId = 1): void {
    this.transport = null;
    this.mode = 'menu';
    this.customLevelActive = false;
    this.localPaused = false;
    this.remotePaused = false;
    this.activePings = [];
    this.level = getLevelById(previewLevelId);
    this.sim = new PhysicsSim(this.level);
    this.notifyHud();
  }

  public selectLevel(levelId: number): void {
    if (this.mode === 'guest') return;
    this.customLevelActive = false;
    this.level = getLevelById(levelId);
    this.sim.loadLevel(this.level, true);
    this.accumulator = 0;
    this.localPaused = false;
    this.activePings = [];
    if (this.mode === 'host' && this.transport) {
      this.transport.send(encodeLevelEvent(this.level.id));
      this.sendSnapshotNow();
      this.transport.send(encodePauseEvent(false));
    }
    this.notifyHud();
  }

  public restartLevel(): void {
    if (this.mode === 'guest') return;
    this.sim.resetRun();
    this.accumulator = 0;
    this.localPaused = false;
    if (this.mode === 'host' && this.transport) {
      this.transport.send(encodeResetEvent());
      this.sendSnapshotNow();
      this.transport.send(encodePauseEvent(false));
    }
    this.notifyHud();
  }

  public nextLevel(): void {
    if (this.mode === 'guest') return;
    const nextId = this.level.id < TOTAL_LEVELS ? this.level.id + 1 : 1;
    this.selectLevel(nextId);
  }

  private resetGuestState(lvl: LevelDefinition): void {
    this.level = lvl;
    this.guestMask = 0;
    this.guestTick = 0;
    this.guestDeaths = 0;
    this.guestDerived = deriveLevelState(lvl, 0);
    this.guestWon = false;
    this.guestAlive = true;
    this.guestSnapshots = [];
    this.guestButtonPressed = {};
    this.guestRenderPlayers = [this.makeGuestPlayer(0, lvl.spawns.p1), this.makeGuestPlayer(1, lvl.spawns.p2)];
    this.resetGuestPred();
  }

  private handleGuestSnapshot(
    p1x: number,
    p1y: number,
    p2x: number,
    p2y: number,
    trapBitmask: number,
    tick: number
  ): void {
    const now = performance.now();
    this.guestSnapshots.push({ timeMs: now, p1x, p1y, p2x, p2y, trapBitmask, tick });
    if (this.guestSnapshots.length > 16) {
      this.guestSnapshots.shift();
    }

    const maskChanged = trapBitmask !== this.guestMask;
    if (maskChanged) {
      this.guestMask = trapBitmask;
      this.guestDerived = deriveLevelState(this.level, trapBitmask);
      this.sfx.playTrap();
      this.haptics.medium();
      this.renderer.triggerShake(3.5, 0.1);
    }
    this.guestAlive = true;

    // Reconciliación suave de predicción local P2 contra estado autoritativo del Host
    const err = Math.hypot(this.guestPred.x - p2x, this.guestPred.y - p2y);
    if (maskChanged || err > 44) {
      this.guestPred.x = p2x;
      this.guestPred.y = p2y;
      if (maskChanged) {
        this.guestPred.vx = 0;
        this.guestPred.vy = 0;
      }
    } else if (err > 1.5) {
      this.guestPred.x += (p2x - this.guestPred.x) * 0.28;
      this.guestPred.y += (p2y - this.guestPred.y) * 0.28;
    }

    this.updateGuestButtons();
  }

  private updateGuestButtons(): void {
    const map: Record<string, boolean> = {};
    for (const btn of this.level.buttons ?? []) {
      const bx = btn.col * TILE_SIZE;
      const by = btn.row * TILE_SIZE + TILE_SIZE - 14;
      map[btn.id] = this.guestRenderPlayers.some(
        (p) => p.x < bx + TILE_SIZE && p.x + p.w > bx && p.y < by + 14 && p.y + p.h > by
      );
    }
    this.guestButtonPressed = map;
  }

  private update(frameDt: number, nowMs: number): void {
    this.renderer.updateEffects(frameDt);

    // Actualizar temporizadores de burbujas ping
    for (let i = this.activePings.length - 1; i >= 0; i--) {
      this.activePings[i].remainingS -= frameDt;
      if (this.activePings[i].remainingS <= 0) {
        this.activePings.splice(i, 1);
      }
    }

    if (this.mode === 'menu') {
      this.sim.currentTick = Math.floor(this.elapsedS * 60);
      return;
    }

    // Heartbeat de red
    if (this.transport && (this.mode === 'host' || this.mode === 'guest') && nowMs - this.lastHeartbeatMs >= HEARTBEAT_MS) {
      this.transport.send(encodeHeartbeat('PING'));
      this.lastHeartbeatMs = nowMs;
    }

    const isPaused = this.localPaused || this.remotePaused;
    if (isPaused) {
      return;
    }

    if (this.mode === 'guest') {
      const input = mergeInputs(this.keyboard.getSinglePlayerInput(), this.touch.getInput());
      const changed = !inputsEqual(input, this.lastSentGuestInput);
      const due = nowMs - this.lastGuestSendMs >= NET_SEND_INTERVAL_MS;
      if (this.transport && (changed || (due && (input.left || input.right || input.jump)))) {
        this.transport.send(encodeInput(input));
        this.lastSentGuestInput = input;
        this.lastGuestSendMs = nowMs;
      }

      // Predicción local 60 Hz para P2 + interpolación para P1 y tick
      this.accumulator += frameDt;
      while (this.accumulator >= FIXED_DT) {
        this.accumulator -= FIXED_DT;
        if (this.guestAlive && !this.guestWon) {
          this.stepGuestPrediction(input, FIXED_DT);
        }
      }
      this.interpolateGuest(nowMs);
      return;
    }

    // Local / Host: simulación autoritativa a 60 Hz
    this.accumulator += frameDt;
    while (this.accumulator >= FIXED_DT) {
      this.accumulator -= FIXED_DT;

      let p1Input: InputState;
      let p2Input: InputState;
      if (this.mode === 'local') {
        p1Input = mergeInputs(this.keyboard.getP1Input(), this.touch.getInput());
        p2Input = this.keyboard.getP2Input();
      } else {
        p1Input = mergeInputs(this.keyboard.getSinglePlayerInput(), this.touch.getInput());
        p2Input = this.remoteGuestInput;
      }

      const events = this.sim.step(p1Input, p2Input, FIXED_DT);
      this.handleSimEvents(events);

      if (this.mode === 'host' && this.transport) {
        this.simTickCounter++;
        if (this.simTickCounter % 2 === 0) {
          this.sendSnapshotNow();
        }
      }
    }
  }

  private stepGuestPrediction(rawInput: InputState, dt: number): void {
    const pr = this.guestPred;
    const inv = this.guestDerived.controlsInverted;
    const gDir = this.guestDerived.gravityInverted ? -1 : 1;
    const inp = inv ? { left: rawInput.right, right: rawInput.left, jump: rawInput.jump } : rawInput;

    if (pr.grounded) pr.coyoteTimer = COYOTE_TIME_S;
    else pr.coyoteTimer = Math.max(0, pr.coyoteTimer - dt);

    if (inp.jump && !pr.prevJump) pr.jumpBufferTimer = JUMP_BUFFER_S;
    else pr.jumpBufferTimer = Math.max(0, pr.jumpBufferTimer - dt);
    pr.prevJump = inp.jump;

    const dir = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
    const targetVx = dir * MOVE_SPEED + this.guestDerived.windVx;
    if (pr.onIce && pr.grounded) {
      const accel = dir !== 0 ? 480 : 145;
      if (pr.vx < targetVx) pr.vx = Math.min(targetVx, pr.vx + accel * dt);
      else if (pr.vx > targetVx) pr.vx = Math.max(targetVx, pr.vx - accel * dt);
    } else {
      pr.vx = targetVx;
    }
    if (dir !== 0) pr.facing = dir > 0 ? 1 : -1;

    if (pr.jumpBufferTimer > 0 && pr.coyoteTimer > 0) {
      pr.vy = JUMP_VELOCITY * gDir;
      pr.grounded = false;
      pr.coyoteTimer = 0;
      pr.jumpBufferTimer = 0;
      this.sfx.playJump(1);
      this.haptics.light();
    }

    if (!inp.jump && pr.vy * gDir < -180) pr.vy *= 0.88;
    pr.vy = Math.max(-MAX_FALL_SPEED, Math.min(MAX_FALL_SPEED, pr.vy + GRAVITY * gDir * dt));

    const prevY = pr.y;
    pr.grounded = false;
    pr.onIce = false;

    // Eje X
    pr.x += pr.vx * dt;
    const topR = Math.floor((pr.y + 0.5) / TILE_SIZE);
    const botR = Math.floor((pr.y + PLAYER_HEIGHT - 0.5) / TILE_SIZE);
    if (pr.vx > 0) {
      const rc = Math.floor((pr.x + PLAYER_WIDTH) / TILE_SIZE);
      for (let r = topR; r <= botR; r++) {
        if (this.guestIsSolid(rc, r)) {
          pr.x = rc * TILE_SIZE - PLAYER_WIDTH;
          pr.vx = 0;
          break;
        }
      }
    } else if (pr.vx < 0) {
      const lc = Math.floor(pr.x / TILE_SIZE);
      for (let r = topR; r <= botR; r++) {
        if (this.guestIsSolid(lc, r)) {
          pr.x = (lc + 1) * TILE_SIZE;
          pr.vx = 0;
          break;
        }
      }
    }

    // Eje Y
    pr.y += pr.vy * dt;
    const leftC = Math.floor((pr.x + 0.5) / TILE_SIZE);
    const rightC = Math.floor((pr.x + PLAYER_WIDTH - 0.5) / TILE_SIZE);
    if (pr.vy >= 0) {
      const br = Math.floor((pr.y + PLAYER_HEIGHT) / TILE_SIZE);
      for (let c = leftC; c <= rightC; c++) {
        const ch = this.guestTileAt(c, br);
        if (isSolidChar(ch)) {
          pr.y = br * TILE_SIZE - PLAYER_HEIGHT;
          if (gDir === 1) {
            pr.vy = ch === 'J' ? BOUNCE_VELOCITY : 0;
            pr.grounded = ch !== 'J';
            pr.onIce = ch === 'I';
          } else {
            pr.vy = 0;
          }
          break;
        }
      }
    } else {
      const tr = Math.floor(pr.y / TILE_SIZE);
      for (let c = leftC; c <= rightC; c++) {
        const ch = this.guestTileAt(c, tr);
        if (isSolidChar(ch)) {
          pr.y = (tr + 1) * TILE_SIZE;
          if (gDir === -1) {
            pr.vy = ch === 'J' ? -BOUNCE_VELOCITY : 0;
            pr.grounded = ch !== 'J';
            pr.onIce = ch === 'I';
          } else {
            pr.vy = 0;
          }
          break;
        }
      }
    }

    // Plataformas móviles
    for (const ent of this.level.movingEntities ?? []) {
      if (ent.kind !== 'platform') continue;
      if (ent.triggerBit !== undefined && (this.guestMask & (1 << ent.triggerBit)) === 0) continue;
      const b = getMovingEntityBounds(ent, this.guestTick);
      const ovX = Math.min(pr.x + PLAYER_WIDTH, b.x + b.w) - Math.max(pr.x, b.x);
      if (ovX <= 2) continue;
      if (gDir === 1 && prevY + PLAYER_HEIGHT <= b.y + 8 && pr.y + PLAYER_HEIGHT >= b.y && pr.vy >= -20) {
        pr.y = b.y - PLAYER_HEIGHT;
        pr.vy = 0;
        pr.grounded = true;
      } else if (gDir === -1 && prevY >= b.y + b.h - 8 && pr.y <= b.y + b.h && pr.vy <= 20) {
        pr.y = b.y + b.h;
        pr.vy = 0;
        pr.grounded = true;
      }
    }

    // Colisión one-way sobre la cabeza de P1
    const p1 = this.guestRenderPlayers[0];
    const ovP = Math.min(pr.x + PLAYER_WIDTH, p1.x + p1.w) - Math.max(pr.x, p1.x);
    if (ovP > 4) {
      if (gDir === 1 && pr.vy >= 0 && prevY + PLAYER_HEIGHT <= p1.y + 8 && pr.y + PLAYER_HEIGHT >= p1.y) {
        pr.y = p1.y - PLAYER_HEIGHT;
        pr.vy = 0;
        pr.grounded = true;
      } else if (gDir === -1 && pr.vy <= 0 && prevY >= p1.y + p1.h - 8 && pr.y <= p1.y + p1.h) {
        pr.y = p1.y + p1.h;
        pr.vy = 0;
        pr.grounded = true;
      }
    }
  }

  private guestTileAt(col: number, row: number): string {
    if (col < 0 || col >= GRID_COLS) return '#';
    if (row < 0 || row >= GRID_ROWS) return '.';
    return this.guestDerived.tiles[row][col];
  }

  private guestIsSolid(col: number, row: number): boolean {
    if (col < 0 || col >= GRID_COLS) return true;
    if (row < 0 || row >= GRID_ROWS) return false;
    return isSolidChar(this.guestDerived.tiles[row][col]);
  }

  private handleSimEvents(events: ReturnType<PhysicsSim['step']>): void {
    let hudDirty = false;
    for (const ev of events) {
      switch (ev.type) {
        case 'jump':
          this.sfx.playJump(ev.playerId);
          this.haptics.light();
          break;
        case 'button':
          this.sfx.playButton(ev.pressed);
          this.haptics.light();
          break;
        case 'trap':
          this.sfx.playTrap();
          this.haptics.medium();
          this.renderer.triggerShake(3.5, 0.1);
          break;
        case 'death':
          this.sfx.playDeath();
          this.haptics.death();
          this.renderer.spawnDeathBurst(ev.x, ev.y, ev.playerId);
          if (this.mode === 'host' && this.transport) {
            this.transport.send(encodeDieEvent(ev.deaths));
          }
          hudDirty = true;
          break;
        case 'respawn':
          if (this.mode === 'host' && this.transport) {
            this.transport.send(encodeResetEvent());
            this.sendSnapshotNow();
          }
          hudDirty = true;
          break;
        case 'goalEnter':
          this.sfx.playDoorEnter();
          this.haptics.light();
          break;
        case 'win':
          this.sfx.playWin();
          this.haptics.medium();
          if (!this.customLevelActive) {
            this.callbacks.onLevelWin?.(this.level.id, this.sim.deaths, this.mode);
          }
          if (this.mode === 'host' && this.transport) {
            this.transport.send(encodeWinEvent());
          }
          hudDirty = true;
          break;
      }
    }
    if (hudDirty) {
      this.notifyHud();
    }
  }

  private sendSnapshotNow(): void {
    if (!this.transport) return;
    const p1 = this.sim.players[0];
    const p2 = this.sim.players[1];
    this.transport.send(
      encodeSnapshot(p1.x, p1.y, p2.x, p2.y, this.sim.trapBitmask, this.sim.currentTick)
    );
  }

  private interpolateGuest(nowMs: number): void {
    const snaps = this.guestSnapshots;
    if (snaps.length === 0) return;

    const targetTime = nowMs - INTERP_DELAY_MS;
    let prev = snaps[0];
    let next = snaps[snaps.length - 1];

    if (snaps.length >= 2) {
      for (let i = 0; i < snaps.length - 1; i++) {
        if (snaps[i].timeMs <= targetTime && snaps[i + 1].timeMs >= targetTime) {
          prev = snaps[i];
          next = snaps[i + 1];
          break;
        }
      }
      if (targetTime >= snaps[snaps.length - 1].timeMs) {
        prev = snaps[snaps.length - 1];
        next = snaps[snaps.length - 1];
      }
    }

    const span = next.timeMs - prev.timeMs;
    const t = span > 0 ? Math.max(0, Math.min(1, (targetTime - prev.timeMs) / span)) : 1;
    const interp = (a: number, b: number) => a + (b - a) * t;
    this.guestTick = Math.round(interp(prev.tick, next.tick));

    const gx = this.guestDerived.goal.col * TILE_SIZE + 2;
    const gy = (this.guestDerived.goal.row + 1) * TILE_SIZE - 44;

    // P1 interpolado suavemente
    const p1x = interp(prev.p1x, next.p1x);
    const p1y = interp(prev.p1y, next.p1y);
    const rp1 = this.guestRenderPlayers[0];
    const d1x = p1x - rp1.x;
    const d1y = p1y - rp1.y;
    rp1.vx = d1x * 60;
    rp1.vy = d1y * 60;
    if (Math.abs(d1x) > 0.25) rp1.facing = d1x > 0 ? 1 : -1;
    rp1.x = p1x;
    rp1.y = p1y;
    rp1.alive = this.guestAlive;
    rp1.inGoal = rp1.x < gx + (TILE_SIZE - 4) && rp1.x + rp1.w > gx && rp1.y < gy + 44 && rp1.y + rp1.h > gy;

    // P2 predicho localmente con respuesta instantánea
    const rp2 = this.guestRenderPlayers[1];
    rp2.x = this.guestPred.x;
    rp2.y = this.guestPred.y;
    rp2.vx = this.guestPred.vx;
    rp2.vy = this.guestPred.vy;
    rp2.facing = this.guestPred.facing;
    rp2.alive = this.guestAlive;
    rp2.inGoal = rp2.x < gx + (TILE_SIZE - 4) && rp2.x + rp2.w > gx && rp2.y < gy + 44 && rp2.y + rp2.h > gy;

    this.updateGuestButtons();
  }

  private render(): void {
    const touchInput = this.touch.getInput();
    if (this.mode === 'guest') {
      this.renderer.render({
        level: this.level,
        derived: this.guestDerived,
        trapBitmask: this.guestMask,
        simTick: this.guestTick,
        players: this.guestRenderPlayers,
        buttonPressed: this.guestButtonPressed,
        deaths: this.guestDeaths,
        timeS: this.elapsedS,
        pings: this.activePings,
        touchControls: this.touch,
        touchInput,
      });
      return;
    }

    this.renderer.render({
      level: this.level,
      derived: this.sim.derived,
      trapBitmask: this.sim.trapBitmask,
      simTick: this.sim.currentTick,
      players: this.sim.players,
      buttonPressed: this.sim.buttonPressed,
      deaths: this.sim.deaths,
      timeS: this.elapsedS,
      pings: this.activePings,
      touchControls: this.mode === 'menu' ? undefined : this.touch,
      touchInput,
    });
  }

  private notifyHud(): void {
    this.callbacks.onHudUpdate({
      mode: this.mode,
      levelId: this.level.id,
      levelName: this.level.name,
      deaths: this.mode === 'guest' ? this.guestDeaths : this.sim.deaths,
      won: this.mode === 'guest' ? this.guestWon : this.sim.phase === 'won',
      hasNextLevel: !this.customLevelActive && this.level.id < TOTAL_LEVELS,
      remotePaused: this.remotePaused,
      customLevel: this.customLevelActive,
    });
  }
}
