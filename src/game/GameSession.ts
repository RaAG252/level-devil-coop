import { APP_CONFIG } from '../config.ts';
import type { Haptics } from '../audio/Haptics.ts';
import { SoundFX } from '../audio/SoundFX.ts';
import { FIXED_DT, PLAYER_HEIGHT, PLAYER_WIDTH, PhysicsSim } from '../engine/PhysicsSim.ts';
import { Renderer, type ActivePing, type RenderPlayer } from '../engine/Renderer.ts';
import { deriveLevelState, type DerivedLevelState } from '../engine/TriggerEngine.ts';
import { emptyInput, inputToBits, mergeInputs, type InputState } from '../input/InputTypes.ts';
import type { KeyboardControls } from '../input/KeyboardControls.ts';
import type { TouchControls } from '../input/TouchControls.ts';
import { LEVELS, TOTAL_LEVELS, getLevelById } from '../levels/index.ts';
import { TILE_SIZE, type LevelDefinition } from '../levels/LevelSchema.ts';
import {
  encodeByeEvent,
  encodeDieEvent,
  encodeHeartbeat,
  encodeInput,
  encodeLevelEvent,
  encodePauseEvent,
  encodePingEvent,
  encodeProgressEvent,
  encodeResetEvent,
  encodeSnapshot,
  encodeVersionEvent,
  encodeWinEvent,
  parseMessage,
  type GameTransport,
  type LinkRoute,
  type PingKind,
  type SnapshotDetail,
} from '../net/GameTransport.ts';
import { InputQueue } from '../net/InputQueue.ts';
import { betweenTicks, tickBetween } from './FrameBlend.ts';
import { GuestPredictor } from './GuestPredictor.ts';
import { PartnerView } from './PartnerView.ts';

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
    /** El otro móvil ha dejado de enviar su partida: se espera a que vuelva o a dar el corte por hecho. */
    waitingLink: boolean;
    customLevel: boolean;
  }) => void;
  /** `timeS`: duración del intento ganador, desde la última reaparición. */
  onLevelWin?: (levelId: number, deaths: number, mode: SessionMode, timeS?: number) => void;
  onRemoteProgress?: (unlockedLevel: number, playerName: string) => void;
  /** Al presentarse el compañero. `null`: v1.3.1 o anterior, que no dice su versión. */
  onRemoteVersion?: (version: string | null) => void;
  /** Tiempo jugado (sin pausas) y muertes desde el último aviso, para las estadísticas del nivel. */
  onPlayed?: (levelId: number, timeS: number, deaths: number, mode: SessionMode) => void;
  /** Hace demasiado que no llega nada del otro móvil, aunque el canal parezca abierto. */
  onLinkSilent?: () => void;
  /** El otro jugador ha salido de la partida a propósito. */
  onRemoteLeft?: () => void;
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

/** Solo con un Host 1.3.0 o anterior, cuyos snapshots no permiten predecir. */
const LEGACY_INTERP_DELAY_MS = 70;
const HEARTBEAT_MS = 2000;
/** Tres latidos perdidos. WebRTC puede tardar medio minuto en dar el canal por cerrado. */
const LINK_SILENT_MS = 6500;
/**
 * Sin inputs del Invitado durante este tiempo, el Host para el mundo: si siguiera, su compañero
 * moriría sin poder hacer nada. Más corto, la irregularidad normal de la red lo pararía a menudo.
 */
const HOST_HOLD_MS = 400;
/** Cuándo se avisa de la espera. Es lo que aguanta la predicción del Invitado antes de pararse. */
const LINK_WAIT_MS = 750;
/** Al volver a la app, plazo para que el otro móvil conteste antes de reconectar. */
const RESUME_ANSWER_MS = 2000;
const PLAYED_REPORT_S = 10;
const PING_DURATION_S = 1.8;
/** Frames con los que se mide la fluidez: un segundo a 120 Hz. */
const FRAMES_MEASURED = 120;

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

  // Lo que ve el Invitado
  private readonly predictor = new GuestPredictor(LEVELS[0]);
  private readonly partnerView = new PartnerView();
  private guestRun: number | null = null;
  private guestSeenTraps = 0;
  private guestDerived: DerivedLevelState = deriveLevelState(LEVELS[0], 0);
  private guestMask = 0;
  private guestTick = 0;
  private guestDeaths = 0;
  private guestWon = false;
  private guestAlive = true;
  private guestRenderPlayers: [RenderPlayer, RenderPlayer];
  private guestButtonPressed: Record<string, boolean> = {};
  private guestBoxes: Array<{ x: number; y: number }> = [];
  /** Palancas y llaves tal como sonaron por última vez. */
  private guestObjectBits = 0;
  private legacySnapshots: NetSnapshotSample[] = [];

  // Red
  private guestInputs = new InputQueue();
  private hostP1Input: InputState = emptyInput();
  private snapshotSerial = 0;
  private hostRun = 0;
  private lastSentGuestInput: InputState = emptyInput();
  private lastGuestSendTick = 0;
  /** Latidos sin respuesta y lo que tardaron los últimos en ir y volver. */
  private pingSentMs = 0;
  private pingTimes: number[] = [];
  private lastHeartbeatMs = 0;
  private lastHeardMs = 0;
  /** Último input o snapshot del otro móvil. Los latidos no cuentan: también los envía quien no juega. */
  private lastPlayMs = 0;
  private waitingLink = false;
  private remoteVersion: string | null = null;
  private guestRecordedRun: number | null = null;
  private simTickCounter = 0;

  // Estadísticas aún sin comunicar del nivel en curso
  private playedS = 0;
  private playedDeaths = 0;

  // Bucle principal
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private accumulator = 0;
  private prevTick = 0;
  private prevPose = [
    { x: 0, y: 0 },
    { x: 0, y: 0 },
  ];
  private prevBoxes: Array<{ x: number; y: number }> = [];
  private elapsedS = 0;
  private frameTimes: number[] = [];
  private frameCount = 0;
  private workMs = 0;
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
      this.frameTimes[this.frameCount++ % FRAMES_MEASURED] = rawDt;
      const frameDt = Math.max(0, Math.min(0.1, rawDt));
      if (rawDt > 1) this.checkLinkAfterSleep(nowMs);
      this.elapsedS += frameDt;

      const startMs = performance.now();
      this.update(frameDt, nowMs);
      this.render();
      this.workMs += (performance.now() - startMs - this.workMs) * 0.05;

      this.rafId = window.requestAnimationFrame(tick);
    };
    this.rafId = window.requestAnimationFrame(tick);
  }

  /** Al volver de segundo plano, el silencio era nuestro: preguntar al otro y darle ocasión de contestar. */
  private checkLinkAfterSleep(nowMs: number): void {
    this.lastHeardMs = Math.max(this.lastHeardMs, nowMs - LINK_SILENT_MS + RESUME_ANSWER_MS);
    this.lastPlayMs = nowMs;
    this.lastHeartbeatMs = nowMs - HEARTBEAT_MS;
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
    if (syncNet && this.transport && (this.mode === 'host' || this.mode === 'guest')) {
      this.transport.send(encodePauseEvent(paused));
    }
    this.notifyHud();
  }

  /** Mensaje de despedida que el transporte debe enviar al cerrarse, si hay partida en red. */
  public farewell(): string | undefined {
    return this.transport ? encodeByeEvent() : undefined;
  }

  /** Fluidez del último segundo: frames por segundo y milisegundos que cuesta preparar cada uno. */
  public frameInfo(): { fps: number; workMs: number } | null {
    if (this.frameTimes.length < FRAMES_MEASURED) return null;
    const total = this.frameTimes.reduce((a, b) => a + b, 0);
    return { fps: this.frameTimes.length / total, workMs: this.workMs };
  }

  /** Estado de la conexión, para enseñarlo en el menú de pausa. `pingMs`: ida y vuelta. */
  public async linkInfo(): Promise<{ pingMs: number | null; route: LinkRoute } | null> {
    if (!this.transport) return null;
    const sorted = this.pingTimes.slice().sort((a, b) => a - b);
    return { pingMs: sorted.length ? sorted[sorted.length >> 1] : null, route: await this.transport.route() };
  }

  private handlePong(): void {
    if (this.pingSentMs === 0) return;
    this.pingTimes.push(performance.now() - this.pingSentMs);
    if (this.pingTimes.length > 9) this.pingTimes.shift();
    this.pingSentMs = 0;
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

  /** Suma al nivel actual lo jugado desde el último aviso. Llamar antes de cambiar de nivel. */
  public reportPlayed(): void {
    const { playedS, playedDeaths } = this;
    this.playedS = 0;
    this.playedDeaths = 0;
    // Menos de un segundo es el paso fugaz por un nivel al conectar, no una partida
    if (playedDeaths === 0 && playedS < 1) return;
    this.callbacks.onPlayed?.(this.level.id, playedS, playedDeaths, this.mode);
  }

  private countPlayed(frameDt: number): void {
    if (this.customLevelActive) return;
    this.playedS += frameDt;
    if (this.playedS >= PLAYED_REPORT_S) this.reportPlayed();
  }

  /** La conexión se ha perdido: congela la partida, sin olvidarla, hasta `reattach...`. */
  public detach(): void {
    this.transport = null;
    this.reportPlayed();
    this.localPaused = true;
    this.notifyHud();
  }

  private introduce(transport: GameTransport, me?: { unlockedLevel: number; playerName: string }): void {
    this.remoteVersion = null;
    this.waitingLink = false;
    this.lastHeartbeatMs = this.lastHeardMs = this.lastPlayMs = performance.now();
    this.pingSentMs = 0;
    this.pingTimes = [];
    transport.send(encodeVersionEvent(APP_CONFIG.appVersion));
    if (me) transport.send(encodeProgressEvent(me.unlockedLevel, me.playerName));
  }

  private handleIntroduction(unlockedLevel: number, playerName: string): void {
    this.callbacks.onRemoteProgress?.(unlockedLevel, playerName);
    this.callbacks.onRemoteVersion?.(this.remoteVersion);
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
    this.guestInputs = new InputQueue();
    this.hostRun++;
    this.accumulator = 0;
    this.simTickCounter = 0;

    this.bindHostMessages(transport);
    this.introduce(transport, hostProgress);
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
    this.guestInputs = new InputQueue();
    this.bindHostMessages(transport);
    this.introduce(transport, hostProgress);
    transport.send(encodeLevelEvent(this.level.id));
    this.sendSnapshotNow();
    // El corte pudo llevarse la victoria: sin ella el Invitado no guardaría el nivel
    if (this.sim.phase === 'won') transport.send(encodeWinEvent(this.sim.currentTick));
    transport.send(encodePauseEvent(false));
    this.notifyHud();
  }

  private bindHostMessages(transport: GameTransport): void {
    transport.onMessage((line) => {
      if (this.transport !== transport) return;
      this.lastHeardMs = performance.now();
      const msg = parseMessage(line);
      if (!msg) return;
      if (msg.kind === 'input') {
        this.lastPlayMs = performance.now();
        if (msg.history) this.guestInputs.push(msg.history.firstSeq, msg.history.bits);
        else this.guestInputs.pushLegacy(msg.input);
      } else if (msg.kind === 'heartbeat') {
        if (msg.phase === 'PING') transport.send(encodeHeartbeat('PONG'));
        else this.handlePong();
      } else if (msg.kind === 'event') {
        if (msg.event === 'VER') {
          this.remoteVersion = msg.version;
        } else if (msg.event === 'PRG') {
          this.handleIntroduction(msg.unlockedLevel, msg.playerName);
        } else if (msg.event === 'PAU') {
          this.remotePaused = msg.paused;
          this.notifyHud();
        } else if (msg.event === 'BYE') {
          this.callbacks.onRemoteLeft?.();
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
    this.predictor.resetLink();
    this.partnerView.reset();
    this.guestRun = null;
    this.resetGuestState(LEVELS[0]);
    this.lastSentGuestInput = emptyInput();
    this.lastGuestSendTick = 0;
    this.guestRecordedRun = null;

    this.bindGuestMessages(transport);
    this.introduce(transport, guestProgress);

    this.notifyHud();
  }

  public reattachGuest(
    transport: GameTransport,
    guestProgress?: { unlockedLevel: number; playerName: string }
  ): void {
    this.transport = transport;
    this.localPaused = false;
    this.remotePaused = false;
    this.predictor.resetLink();
    this.partnerView.reset();
    this.guestRun = null;
    this.bindGuestMessages(transport);
    this.introduce(transport, guestProgress);
    transport.send(encodePauseEvent(false));
    this.notifyHud();
  }

  private bindGuestMessages(transport: GameTransport): void {
    transport.onMessage((line) => {
      if (this.transport !== transport) return;
      this.lastHeardMs = performance.now();
      const msg = parseMessage(line);
      if (!msg) return;
      if (msg.kind === 'snapshot') {
        this.lastPlayMs = performance.now();
        if (msg.detail) this.handleGuestSnapshot(msg.detail);
        else this.handleLegacySnapshot(msg);
      } else if (msg.kind === 'heartbeat') {
        if (msg.phase === 'PING') transport.send(encodeHeartbeat('PONG'));
        else this.handlePong();
      } else if (msg.kind === 'event') {
        if (msg.event === 'LVL') {
          // Si ya se recibió un snapshot de este nivel, él mismo hizo el cambio
          if (this.guestRun === null) this.resetGuestState(getLevelById(msg.levelId));
          this.guestWon = false;
          this.notifyHud();
        } else if (msg.event === 'DIE') {
          this.guestDeaths = msg.deaths;
          this.playedDeaths++;
          this.reportPlayed();
          if (this.guestRun === null) this.guestAlive = false;
          this.sfx.playDeath();
          this.haptics.death();
          const midX = (this.guestRenderPlayers[0].x + this.guestRenderPlayers[1].x) * 0.5 + PLAYER_WIDTH * 0.5;
          const midY = (this.guestRenderPlayers[0].y + this.guestRenderPlayers[1].y) * 0.5 + PLAYER_HEIGHT * 0.5;
          this.renderer.spawnDeathBurst(msg.who?.x ?? midX, msg.who?.y ?? midY, msg.who?.playerId ?? 1);
          this.notifyHud();
        } else if (msg.event === 'RST') {
          if (this.guestRun === null) {
            const deaths = this.guestDeaths;
            this.resetGuestState(this.level);
            this.guestDeaths = deaths;
          }
          this.guestWon = false;
          this.notifyHud();
        } else if (msg.event === 'WIN') {
          this.guestWon = true;
          // Tras una reconexión el Host repite el aviso, por si no llegó
          if (this.guestRun === null || this.guestRun !== this.guestRecordedRun) {
            this.guestRecordedRun = this.guestRun;
            this.sfx.playWin();
            this.haptics.medium();
            this.reportPlayed();
            this.callbacks.onLevelWin?.(this.level.id, this.guestDeaths, 'guest', msg.ticks && msg.ticks * FIXED_DT);
          }
          this.notifyHud();
        } else if (msg.event === 'VER') {
          this.remoteVersion = msg.version;
        } else if (msg.event === 'PRG') {
          this.handleIntroduction(msg.unlockedLevel, msg.playerName);
        } else if (msg.event === 'PAU') {
          this.remotePaused = msg.paused;
          this.notifyHud();
        } else if (msg.event === 'BYE') {
          this.callbacks.onRemoteLeft?.();
        } else if (msg.event === 'PIN') {
          this.pushPing(msg.playerId, msg.ping);
          this.sfx.playPing(msg.ping);
          this.haptics.light();
        }
      }
    });
  }

  public returnToMenu(previewLevelId = 1): void {
    this.reportPlayed();
    this.transport = null;
    this.waitingLink = false;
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
    this.reportPlayed();
    this.customLevelActive = false;
    this.level = getLevelById(levelId);
    this.sim.loadLevel(this.level, true);
    this.hostRun++;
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
    this.hostRun++;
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
    if (lvl !== this.level) this.reportPlayed();
    this.level = lvl;
    this.guestMask = 0;
    this.guestTick = 0;
    this.guestDeaths = 0;
    this.guestDerived = deriveLevelState(lvl, 0);
    this.guestWon = false;
    this.guestAlive = true;
    this.guestSeenTraps = 0;
    this.legacySnapshots = [];
    this.guestButtonPressed = {};
    this.guestBoxes = [];
    this.guestRenderPlayers = [this.makeGuestPlayer(0, lvl.spawns.p1), this.makeGuestPlayer(1, lvl.spawns.p2)];
  }

  private handleGuestSnapshot(snap: SnapshotDetail): void {
    if (!this.predictor.receive(snap)) return;
    if (snap.run !== this.guestRun) {
      this.guestRun = snap.run;
      const won = this.guestWon;
      this.resetGuestState(getLevelById(snap.levelId));
      this.guestWon = won; // Lo borran E|LVL y E|RST, que llegan siempre después de E|WIN
      this.guestDeaths = snap.state.deaths;
      this.notifyHud();
    }
    this.partnerView.receive(snap, this.level);
  }

  private handleLegacySnapshot(snap: Omit<NetSnapshotSample, 'timeMs'>): void {
    this.legacySnapshots.push({ ...snap, timeMs: performance.now() });
    if (this.legacySnapshots.length > 16) this.legacySnapshots.shift();
    this.guestAlive = true;
    this.showGuestTraps(snap.trapBitmask, deriveLevelState(this.level, snap.trapBitmask));
  }

  /** Pinta el mapa que corresponde a `mask` y avisa (sonido, sacudida) de las trampas nuevas. */
  private showGuestTraps(mask: number, derived: DerivedLevelState): void {
    this.guestDerived = derived;
    if (mask === this.guestMask) return;
    const changed = mask ^ this.guestMask;
    this.guestMask = mask;
    // Una regla `once` solo suena una vez, aunque el Host la retrase un tick respecto a lo previsto
    const isNews = this.level.triggers.some((tr, i) => {
      const bit = 1 << i;
      return (changed & bit) !== 0 && !(tr.once && (this.guestSeenTraps & bit) !== 0);
    });
    this.guestSeenTraps |= mask;
    if (!isNews) return;
    this.sfx.playTrap();
    this.haptics.medium();
    this.renderer.triggerShake(3.5, 0.1);
  }

  private updateGuestButtons(): void {
    const map: Record<string, boolean> = {};
    for (const btn of this.level.buttons ?? []) {
      const bx = btn.col * TILE_SIZE;
      const by = btn.row * TILE_SIZE + TILE_SIZE - 14;
      map[btn.id] = this.guestRenderPlayers.some(
        (p) => p.x < bx + TILE_SIZE && p.x + p.w > bx && p.y < by + 14 && p.y + p.h > by
      );
      if (this.guestRun !== null) map[btn.id] ||= this.predictor.sim.buttonPressed[btn.id];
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
      this.sim.currentTick = this.elapsedS * 60;
      return;
    }

    // Heartbeat de red
    if (this.transport && (this.mode === 'host' || this.mode === 'guest') && nowMs - this.lastHeartbeatMs >= HEARTBEAT_MS) {
      this.transport.send(encodeHeartbeat('PING'));
      this.lastHeartbeatMs = nowMs;
      this.pingSentMs = performance.now();
    }
    if (this.transport && nowMs - this.lastHeardMs >= LINK_SILENT_MS) {
      this.callbacks.onLinkSilent?.();
      return;
    }

    if (this.localPaused || this.remotePaused) {
      this.lastPlayMs = nowMs; // En pausa nadie envía partida: el plazo empieza al reanudar
      this.setWaitingLink(false);
      return;
    }
    const linkGapMs = this.transport ? nowMs - this.lastPlayMs : 0;
    this.setWaitingLink(linkGapMs >= LINK_WAIT_MS);

    if (this.mode === 'guest') {
      this.updateGuest(frameDt, nowMs);
      return;
    }

    if (linkGapMs >= HOST_HOLD_MS) return;

    // Local / Host: simulación autoritativa a 60 Hz
    if (this.sim.phase !== 'won') this.countPlayed(frameDt);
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
        p2Input = this.guestInputs.next();
      }

      this.hostP1Input = p1Input;
      this.prevTick = this.sim.currentTick;
      this.prevPose = this.sim.players.map(({ x, y }) => ({ x, y }));
      this.prevBoxes = this.sim.boxes.map(({ x, y }) => ({ x, y }));
      const events = this.sim.step(p1Input, p2Input, FIXED_DT);
      this.handleSimEvents(events);

      if (this.mode === 'host' && this.transport) {
        this.simTickCounter++;
        if (this.transport.everyTick || this.simTickCounter % 2 === 0) {
          this.transport.sendFast(this.buildSnapshot());
        }
      }
    }
  }

  private setWaitingLink(waiting: boolean): void {
    if (this.waitingLink === waiting) return;
    this.waitingLink = waiting;
    this.notifyHud();
  }

  private updateGuest(frameDt: number, nowMs: number): void {
    const input = mergeInputs(this.keyboard.getSinglePlayerInput(), this.touch.getInput());
    if (!this.guestWon && (this.guestRun !== null || this.legacySnapshots.length > 0)) this.countPlayed(frameDt);

    this.predictor.decay(frameDt);
    this.predictor.reconcile(this.level);
    this.accumulator += frameDt;
    while (this.accumulator >= FIXED_DT) {
      this.accumulator -= FIXED_DT;
      this.simTickCounter++;
      for (const ev of this.predictor.advance(input)) {
        if (ev.type === 'jump' && ev.playerId === 1) {
          this.sfx.playJump(1);
          this.haptics.light();
        }
      }
    }

    const out = this.predictor.outgoing();
    if (this.transport && out.bits.length > 0) {
      const newestBits = out.bits[out.bits.length - 1];
      const changed = newestBits !== inputToBits(this.lastSentGuestInput);
      const waited = this.simTickCounter - this.lastGuestSendTick;
      if (changed || waited >= (this.transport.everyTick ? 1 : 2)) {
        this.transport.sendFast(encodeInput(input, out));
        this.lastSentGuestInput = input;
        this.lastGuestSendTick = this.simTickCounter;
      }
    }

    if (this.guestRun !== null) this.showPrediction(frameDt);
    else this.interpolateLegacy(nowMs);
  }

  private showPrediction(frameDt: number): void {
    const { sim, confirmed } = this.predictor;
    if (!confirmed) return;
    const alpha = this.accumulator / FIXED_DT;
    this.guestTick = this.predictor.displayedTick(alpha);
    this.guestAlive = confirmed.state.phase !== 'respawning';
    this.showGuestTraps(sim.trapBitmask, sim.derived);
    for (const i of [0, 1] as const) {
      const own = this.predictor.displayed(i, alpha);
      const partner = i === 0 ? this.partnerView.update(frameDt, this.guestTick, this.predictor.isStacking(), own) : null;
      const src = { ...sim.players[i], ...partner };
      const dst = this.guestRenderPlayers[i];
      const pos = partner ?? own;
      dst.x = pos.x;
      dst.y = pos.y;
      dst.vx = src.vx;
      dst.vy = src.vy;
      dst.facing = src.facing;
      dst.squashX = src.squashX;
      dst.squashY = src.squashY;
      dst.alive = confirmed.state.players[i].alive;
      dst.inGoal = this.isInGoal(dst);
    }
    this.guestBoxes = sim.boxes.map((_, i) =>
      this.partnerView.boxAt(i, frameDt, this.predictor.isHandling(i), this.predictor.displayedBox(i, alpha))
    );
    const bits = sim.exportNetState().objectBits & 0xffff;
    if (bits !== this.guestObjectBits && bits !== 0) {
      this.sfx.playButton(true);
      this.haptics.light();
    }
    this.guestObjectBits = bits;
    this.updateGuestButtons();
  }

  private isInGoal(p: RenderPlayer): boolean {
    const gx = this.guestDerived.goal.col * TILE_SIZE + 2;
    const gy = (this.guestDerived.goal.row + 1) * TILE_SIZE - 44;
    return p.x < gx + (TILE_SIZE - 4) && p.x + p.w > gx && p.y < gy + 44 && p.y + p.h > gy;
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
        case 'lever':
          this.sfx.playButton(ev.right);
          this.haptics.light();
          break;
        case 'key':
          this.sfx.playButton(true);
          this.haptics.light();
          break;
        case 'trap':
          this.sfx.playTrap();
          this.haptics.medium();
          this.renderer.triggerShake(3.5, 0.1);
          break;
        case 'death':
          if (!this.customLevelActive) {
            this.playedDeaths++;
            this.reportPlayed();
          }
          this.sfx.playDeath();
          this.haptics.death();
          this.renderer.spawnDeathBurst(ev.x, ev.y, ev.playerId);
          if (this.mode === 'host' && this.transport) {
            this.transport.send(encodeDieEvent(ev.deaths, ev.playerId, ev.x, ev.y));
          }
          hudDirty = true;
          break;
        case 'respawn':
          this.hostRun++;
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
            this.reportPlayed();
            this.callbacks.onLevelWin?.(this.level.id, this.sim.deaths, this.mode, this.sim.currentTick * FIXED_DT);
          }
          if (this.mode === 'host' && this.transport) {
            this.transport.send(encodeWinEvent(this.sim.currentTick));
          }
          hudDirty = true;
          break;
      }
    }
    if (hudDirty) {
      this.notifyHud();
    }
  }

  /** Por el canal garantizado: para cambios de nivel, reinicios y pausas, que no deben perderse. */
  private sendSnapshotNow(): void {
    this.transport?.send(this.buildSnapshot());
  }

  private buildSnapshot(): string {
    return encodeSnapshot(this.sim.exportNetState(), {
      serial: ++this.snapshotSerial,
      run: this.hostRun,
      levelId: this.level.id,
      ackSeq: this.guestInputs.ackSeq,
      p1Input: this.hostP1Input,
    });
  }

  /** Host 1.3.0 o anterior: se muestran sus posiciones con un pequeño retardo que las suaviza. */
  private interpolateLegacy(nowMs: number): void {
    const snaps = this.legacySnapshots;
    if (snaps.length === 0) return;
    const targetTime = nowMs - LEGACY_INTERP_DELAY_MS;
    let nextIdx = snaps.findIndex((s) => s.timeMs >= targetTime);
    if (nextIdx === -1) nextIdx = snaps.length - 1;
    const next = snaps[nextIdx];
    const prev = snaps[Math.max(0, nextIdx - 1)];
    const span = next.timeMs - prev.timeMs;
    const t = span > 0 ? Math.max(0, Math.min(1, (targetTime - prev.timeMs) / span)) : 1;
    const interp = (a: number, b: number) => a + (b - a) * t;

    this.guestTick = Math.round(interp(prev.tick, next.tick));
    const positions = [
      { x: interp(prev.p1x, next.p1x), y: interp(prev.p1y, next.p1y) },
      { x: interp(prev.p2x, next.p2x), y: interp(prev.p2y, next.p2y) },
    ];
    this.guestRenderPlayers.forEach((p, i) => {
      const dx = positions[i].x - p.x;
      p.vx = dx * 60;
      p.vy = (positions[i].y - p.y) * 60;
      if (Math.abs(dx) > 0.25) p.facing = dx > 0 ? 1 : -1;
      p.x = positions[i].x;
      p.y = positions[i].y;
      p.alive = this.guestAlive;
      p.inGoal = this.isInGoal(p);
    });
    this.updateGuestButtons();
  }

  private render(): void {
    const touchInput = this.touch.getInput();
    if (this.mode === 'guest') {
      this.renderer.render({
        level: this.level,
        derived: this.guestDerived,
        trapBitmask: this.guestMask,
        trapTicks: this.predictor.sim.trapTicks,
        simTick: this.guestTick,
        players: this.guestRenderPlayers,
        buttonPressed: this.guestButtonPressed,
        boxes: this.guestBoxes,
        leverRight: this.predictor.sim.leverRight,
        keys: this.predictor.sim.keys,
        deaths: this.guestDeaths,
        timeS: this.elapsedS,
        pings: this.activePings,
        touchControls: this.touch,
        touchInput,
      });
      return;
    }

    const alpha = this.accumulator / FIXED_DT;
    const [p1, p2] = this.sim.players;
    this.renderer.render({
      level: this.level,
      derived: this.sim.derived,
      trapBitmask: this.sim.trapBitmask,
      trapTicks: this.sim.trapTicks,
      simTick: tickBetween(this.prevTick, this.sim.currentTick, alpha),
      players: [
        { ...p1, ...betweenTicks(this.prevPose[0], p1, alpha) },
        { ...p2, ...betweenTicks(this.prevPose[1], p2, alpha) },
      ],
      buttonPressed: this.sim.buttonPressed,
      boxes: this.sim.boxes.map((box, i) => betweenTicks(this.prevBoxes[i] ?? box, box, alpha)),
      leverRight: this.sim.leverRight,
      keys: this.sim.keys,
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
      waitingLink: this.waitingLink,
      customLevel: this.customLevelActive,
    });
  }
}
