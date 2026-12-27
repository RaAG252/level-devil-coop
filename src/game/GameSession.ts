import { SoundFX } from '../audio/SoundFX.ts';
import {
  FIXED_DT,
  PLAYER_HEIGHT,
  PLAYER_WIDTH,
  PhysicsSim,
} from '../engine/PhysicsSim.ts';
import { Renderer, type RenderPlayer } from '../engine/Renderer.ts';
import { deriveLevelState, type DerivedLevelState } from '../engine/TriggerEngine.ts';
import { emptyInput, inputsEqual, mergeInputs, type InputState } from '../input/InputTypes.ts';
import type { KeyboardControls } from '../input/KeyboardControls.ts';
import type { TouchControls } from '../input/TouchControls.ts';
import { LEVELS, getLevelById } from '../levels/index.ts';
import { TILE_SIZE, type LevelDefinition } from '../levels/LevelSchema.ts';
import {
  encodeDieEvent,
  encodeInput,
  encodeLevelEvent,
  encodeResetEvent,
  encodeSnapshot,
  encodeWinEvent,
  parseMessage,
  type GameTransport,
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
  }) => void;
}

interface NetSnapshotSample {
  timeMs: number;
  p1x: number;
  p1y: number;
  p2x: number;
  p2y: number;
  trapBitmask: number;
}

const NET_SEND_INTERVAL_MS = 1000 / 30;
const INTERP_DELAY_MS = 48;

export class GameSession {
  private readonly renderer: Renderer;
  private readonly keyboard: KeyboardControls;
  private readonly touch: TouchControls;
  private readonly sfx: SoundFX;
  private readonly callbacks: SessionHudCallbacks;

  private mode: SessionMode = 'menu';
  private transport: GameTransport | null = null;
  private level: LevelDefinition = LEVELS[0];
  private sim: PhysicsSim = new PhysicsSim(LEVELS[0]);

  // Estado para interpolación visual del Invitado (60 FPS desde snapshots 30 Hz)
  private guestDerived: DerivedLevelState = deriveLevelState(LEVELS[0], 0);
  private guestMask = 0;
  private guestDeaths = 0;
  private guestWon = false;
  private guestAlive = true;
  private guestSnapshots: NetSnapshotSample[] = [];
  private guestRenderPlayers: [RenderPlayer, RenderPlayer];
  private guestButtonPressed: Record<string, boolean> = {};

  // Input de red
  private remoteGuestInput: InputState = emptyInput();
  private lastSentGuestInput: InputState = emptyInput();
  private lastGuestSendMs = 0;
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
    callbacks: SessionHudCallbacks
  ) {
    this.renderer = renderer;
    this.keyboard = keyboard;
    this.touch = touch;
    this.sfx = sfx;
    this.callbacks = callbacks;
    this.guestRenderPlayers = [this.makeGuestPlayer(0, this.level.spawns.p1), this.makeGuestPlayer(1, this.level.spawns.p2)];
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

  public startLocal(levelId = 1): void {
    this.transport = null;
    this.mode = 'local';
    this.level = getLevelById(levelId);
    this.sim = new PhysicsSim(this.level);
    this.remoteGuestInput = emptyInput();
    this.accumulator = 0;
    this.simTickCounter = 0;
    this.notifyHud();
  }

  public startHost(transport: GameTransport, levelId = 1): void {
    this.transport = transport;
    this.mode = 'host';
    this.level = getLevelById(levelId);
    this.sim = new PhysicsSim(this.level);
    this.remoteGuestInput = emptyInput();
    this.accumulator = 0;
    this.simTickCounter = 0;

    transport.onMessage((line) => {
      const msg = parseMessage(line);
      if (msg && msg.kind === 'input') {
        this.remoteGuestInput = msg.input;
      }
    });

    // Sincronizar nivel inicial y posición inmediatamente
    transport.send(encodeLevelEvent(this.level.id));
    this.sendSnapshotNow();
    this.notifyHud();
  }

  public startGuest(transport: GameTransport): void {
    this.transport = transport;
    this.mode = 'guest';
    this.resetGuestState(LEVELS[0]);
    this.lastSentGuestInput = emptyInput();
    this.lastGuestSendMs = 0;

    transport.onMessage((line) => {
      const msg = parseMessage(line);
      if (!msg) return;
      if (msg.kind === 'snapshot') {
        this.handleGuestSnapshot(msg.p1x, msg.p1y, msg.p2x, msg.p2y, msg.trapBitmask);
      } else if (msg.kind === 'event') {
        if (msg.event === 'LVL') {
          const nextLvl = getLevelById(msg.levelId);
          this.resetGuestState(nextLvl);
          this.notifyHud();
        } else if (msg.event === 'DIE') {
          this.guestDeaths = msg.deaths;
          this.guestAlive = false;
          this.sfx.playDeath();
          const midX = (this.guestRenderPlayers[0].x + this.guestRenderPlayers[1].x) * 0.5 + PLAYER_WIDTH * 0.5;
          const midY = (this.guestRenderPlayers[0].y + this.guestRenderPlayers[1].y) * 0.5 + PLAYER_HEIGHT * 0.5;
          this.renderer.spawnDeathBurst(midX, midY, 0);
          this.notifyHud();
        } else if (msg.event === 'RST') {
          this.guestMask = 0;
          this.guestDerived = deriveLevelState(this.level, 0);
          this.guestWon = false;
          this.guestAlive = true;
          this.guestSnapshots = [];
          this.guestRenderPlayers = [
            this.makeGuestPlayer(0, this.level.spawns.p1),
            this.makeGuestPlayer(1, this.level.spawns.p2),
          ];
          this.notifyHud();
        } else if (msg.event === 'WIN') {
          this.guestWon = true;
          this.sfx.playWin();
          this.notifyHud();
        }
      }
    });

    this.notifyHud();
  }

  public returnToMenu(): void {
    this.transport = null;
    this.mode = 'menu';
    this.level = LEVELS[0];
    this.sim = new PhysicsSim(LEVELS[0]);
    this.notifyHud();
  }

  public selectLevel(levelId: number): void {
    if (this.mode === 'guest') return;
    this.level = getLevelById(levelId);
    this.sim.loadLevel(this.level, false);
    this.accumulator = 0;
    if (this.mode === 'host' && this.transport) {
      this.transport.send(encodeLevelEvent(this.level.id));
      this.sendSnapshotNow();
    }
    this.notifyHud();
  }

  public restartLevel(): void {
    if (this.mode === 'guest') return;
    this.sim.resetRun();
    this.accumulator = 0;
    if (this.mode === 'host' && this.transport) {
      this.transport.send(encodeResetEvent());
      this.sendSnapshotNow();
    }
    this.notifyHud();
  }

  public nextLevel(): void {
    if (this.mode === 'guest') return;
    const idx = LEVELS.findIndex((l) => l.id === this.level.id);
    const next = LEVELS[(idx + 1) % LEVELS.length];
    this.selectLevel(next.id);
  }

  private resetGuestState(lvl: LevelDefinition): void {
    this.level = lvl;
    this.guestMask = 0;
    this.guestDerived = deriveLevelState(lvl, 0);
    this.guestWon = false;
    this.guestAlive = true;
    this.guestSnapshots = [];
    this.guestButtonPressed = {};
    this.guestRenderPlayers = [this.makeGuestPlayer(0, lvl.spawns.p1), this.makeGuestPlayer(1, lvl.spawns.p2)];
  }

  private handleGuestSnapshot(
    p1x: number,
    p1y: number,
    p2x: number,
    p2y: number,
    trapBitmask: number
  ): void {
    const now = performance.now();
    this.guestSnapshots.push({ timeMs: now, p1x, p1y, p2x, p2y, trapBitmask });
    if (this.guestSnapshots.length > 16) {
      this.guestSnapshots.shift();
    }
    if (trapBitmask !== this.guestMask) {
      this.guestMask = trapBitmask;
      this.guestDerived = deriveLevelState(this.level, trapBitmask);
      this.sfx.playTrap();
      this.renderer.triggerShake(3.5, 0.1);
    }
    this.guestAlive = true;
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

    if (this.mode === 'menu') {
      return;
    }

    if (this.mode === 'guest') {
      // Enviar input al Host cuando cambia o como máx. 30 Hz
      const input = mergeInputs(this.keyboard.getSinglePlayerInput(), this.touch.getInput());
      const changed = !inputsEqual(input, this.lastSentGuestInput);
      const due = nowMs - this.lastGuestSendMs >= NET_SEND_INTERVAL_MS;
      if (this.transport && (changed || (due && (input.left || input.right || input.jump)))) {
        this.transport.send(encodeInput(input));
        this.lastSentGuestInput = input;
        this.lastGuestSendMs = nowMs;
      }

      // Interpolación visual a 60 FPS sobre snapshots recibidos a 30 Hz
      this.interpolateGuest(nowMs);
      return;
    }

    // Modo Local o Host: simulación física determinista a 60 Hz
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
        // Enviar snapshot a 30 Hz (cada 2 ticks de 60 Hz)
        if (this.simTickCounter % 2 === 0) {
          this.sendSnapshotNow();
        }
      }
    }
  }

  private handleSimEvents(events: ReturnType<PhysicsSim['step']>): void {
    let hudDirty = false;
    for (const ev of events) {
      switch (ev.type) {
        case 'jump':
          this.sfx.playJump(ev.playerId);
          break;
        case 'button':
          this.sfx.playButton(ev.pressed);
          break;
        case 'trap':
          this.sfx.playTrap();
          this.renderer.triggerShake(3.5, 0.1);
          break;
        case 'death':
          this.sfx.playDeath();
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
          break;
        case 'win':
          this.sfx.playWin();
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
    this.transport.send(encodeSnapshot(p1.x, p1.y, p2.x, p2.y, this.sim.trapBitmask));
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
    const gx = this.guestDerived.goal.col * TILE_SIZE + 2;
    const gy = (this.guestDerived.goal.row + 1) * TILE_SIZE - 44;

    const applyPlayer = (idx: 0 | 1, nx: number, ny: number) => {
      const rp = this.guestRenderPlayers[idx];
      const dx = nx - rp.x;
      const dy = ny - rp.y;
      rp.vx = dx * 60;
      rp.vy = dy * 60;
      if (Math.abs(dx) > 0.25) {
        rp.facing = dx > 0 ? 1 : -1;
      }
      rp.x = nx;
      rp.y = ny;
      rp.alive = this.guestAlive;
      rp.inGoal =
        rp.x < gx + (TILE_SIZE - 4) &&
        rp.x + rp.w > gx &&
        rp.y < gy + 44 &&
        rp.y + rp.h > gy;
    };

    applyPlayer(0, interp(prev.p1x, next.p1x), interp(prev.p1y, next.p1y));
    applyPlayer(1, interp(prev.p2x, next.p2x), interp(prev.p2y, next.p2y));
    this.updateGuestButtons();
  }

  private render(): void {
    const touchInput = this.touch.getInput();
    if (this.mode === 'guest') {
      this.renderer.render({
        level: this.level,
        derived: this.guestDerived,
        players: this.guestRenderPlayers,
        buttonPressed: this.guestButtonPressed,
        deaths: this.guestDeaths,
        timeS: this.elapsedS,
        touchControls: this.touch,
        touchInput,
      });
      return;
    }

    this.renderer.render({
      level: this.level,
      derived: this.sim.derived,
      players: this.sim.players,
      buttonPressed: this.sim.buttonPressed,
      deaths: this.sim.deaths,
      timeS: this.elapsedS,
      touchControls: this.mode === 'menu' ? undefined : this.touch,
      touchInput,
    });
  }

  private notifyHud(): void {
    const idx = LEVELS.findIndex((l) => l.id === this.level.id);
    this.callbacks.onHudUpdate({
      mode: this.mode,
      levelId: this.level.id,
      levelName: this.level.name,
      deaths: this.mode === 'guest' ? this.guestDeaths : this.sim.deaths,
      won: this.mode === 'guest' ? this.guestWon : this.sim.phase === 'won',
      hasNextLevel: idx < LEVELS.length - 1,
    });
  }
}
