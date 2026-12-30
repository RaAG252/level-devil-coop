import {
  GRID_COLS,
  GRID_ROWS,
  TILE_SIZE,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  getLaserBounds,
  getLaserPhase,
  spikeCharForDir,
  getActiveEntityBounds,
  type LevelDefinition,
  type TileChar,
  type TrapTicks,
} from '../levels/LevelSchema.ts';
import { getThemeMeta, type ThemePalette } from '../levels/Themes.ts';
import { KEY_HOME, KEY_USED, type DerivedLevelState, type KeyPlace } from './TriggerEngine.ts';
import type { TouchControls } from '../input/TouchControls.ts';
import type { InputState } from '../input/InputTypes.ts';

export interface RenderPlayer {
  id: 0 | 1;
  x: number;
  y: number;
  w: number;
  h: number;
  vx: number;
  vy: number;
  facing: -1 | 1;
  alive: boolean;
  inGoal: boolean;
  squashX: number;
  squashY: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
}

export interface ActivePing {
  playerId: 0 | 1;
  kind: 1 | 2 | 3;
  remainingS: number;
}

export interface RenderSnapshot {
  level: LevelDefinition;
  derived: DerivedLevelState;
  trapBitmask: number;
  trapTicks: TrapTicks;
  simTick: number;
  players: [RenderPlayer, RenderPlayer];
  buttonPressed: Readonly<Record<string, boolean>>;
  /** Posición de cada caja, en el orden de `level.boxes`. */
  boxes: ReadonlyArray<{ x: number; y: number }>;
  leverRight: readonly boolean[];
  keys: readonly KeyPlace[];
  deaths: number;
  timeS: number;
  pings?: readonly ActivePing[];
  touchControls?: TouchControls;
  touchInput?: InputState;
}

const FIXED_COLORS = {
  buttonBase: '#3f3834',
  buttonCap: '#f59e0b',
  buttonCapPressed: '#10b981',
  p1: '#e63946',
  p2: '#2563eb',
  doorReady: '#f59e0b',
  doorWin: '#10b981',
  crate: '#b7793f',
  crateDark: '#6f4422',
  crateLight: '#d9a066',
  steel: '#64748b',
  steelDark: '#334155',
  steelLight: '#a8b6c9',
  key: '#fbbf24',
  keyDark: '#7c4a03',
};

/** Rapidez con la que la llave sigue a quien la lleva y con la que gira una palanca (1/s). */
const FOLLOW_RATE = 14;
const LEVER_RATE = 26;

/** Parte del nivel que no cambia de un frame a otro, dibujada una sola vez del tamaño del canvas. */
interface StaticLayer {
  canvas: HTMLCanvasElement;
  key: readonly unknown[];
}

export class Renderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private particles: Particle[] = [];
  private shakeTime = 0;
  private shakeStrength = 0;
  private dpr = 1;
  private viewW = 960;
  private viewH = 540;
  private backdrop: StaticLayer | null = null;
  private tiles: StaticLayer | null = null;
  /** Lo que se mueve solo de adorno (llaves que siguen al jugador, palancas que giran). */
  private follow: { level: LevelDefinition | null; timeS: number; keys: Array<{ x: number; y: number }>; levers: number[] } = {
    level: null,
    timeS: 0,
    keys: [],
    levers: [],
  };

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) {
      throw new Error('No se pudo inicializar CanvasRenderingContext2D.');
    }
    this.ctx = context;
    this.resize();
  }

  public resize(): { width: number; height: number } {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    this.viewW = Math.max(320, Math.round(rect.width || window.innerWidth));
    this.viewH = Math.max(200, Math.round(rect.height || window.innerHeight));
    this.canvas.width = Math.round(this.viewW * this.dpr);
    this.canvas.height = Math.round(this.viewH * this.dpr);
    this.backdrop = this.tiles = null;
    return { width: this.viewW, height: this.viewH };
  }

  public spawnDeathBurst(x: number, y: number, playerId: 0 | 1): void {
    const color = playerId === 0 ? FIXED_COLORS.p1 : FIXED_COLORS.p2;
    for (let i = 0; i < 22; i++) {
      const angle = (Math.PI * 2 * i) / 22 + (Math.random() - 0.5) * 0.35;
      const speed = 75 + Math.random() * 240;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 60,
        size: 4 + Math.random() * 6,
        color: i % 4 === 0 ? '#ffffff' : color,
        life: 0.42 + Math.random() * 0.25,
        maxLife: 0.67,
      });
    }
    this.triggerShake(8, 0.22);
  }

  public triggerShake(strength: number, duration: number): void {
    this.shakeStrength = Math.max(this.shakeStrength, strength);
    this.shakeTime = Math.max(this.shakeTime, duration);
  }

  public updateEffects(dt: number): void {
    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
      if (this.shakeTime === 0) {
        this.shakeStrength = 0;
      }
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      pt.vy += 680 * dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
    }
  }

  public render(snap: RenderSnapshot): void {
    const ctx = this.ctx;
    const theme = getThemeMeta(snap.level.themeId);
    const pal = theme.palette;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // Escala 16:9 centrada
    const scale = Math.min(this.viewW / WORLD_WIDTH, this.viewH / WORLD_HEIGHT);
    const offsetX = Math.floor((this.viewW - WORLD_WIDTH * scale) * 0.5);
    const offsetY = Math.floor((this.viewH - WORLD_HEIGHT * scale) * 0.5);

    const shakeX = this.shakeTime > 0 ? (Math.random() - 0.5) * 2 * this.shakeStrength : 0;
    const shakeY = this.shakeTime > 0 ? (Math.random() - 0.5) * 2 * this.shakeStrength : 0;

    // El fondo ya lo tapa todo, salvo los bordes que deja al descubierto una sacudida
    if (this.shakeTime > 0) {
      ctx.fillStyle = pal.outerBg;
      ctx.fillRect(0, 0, this.viewW, this.viewH);
    }

    ctx.save();
    ctx.translate(offsetX + shakeX * scale, offsetY + shakeY * scale);
    ctx.scale(scale, scale);

    const blit = (layer: HTMLCanvasElement) => {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, shakeX * scale * this.dpr, shakeY * scale * this.dpr);
      ctx.drawImage(layer, 0, 0);
      ctx.restore();
    };
    const prepare = (layer: CanvasRenderingContext2D) => {
      layer.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      layer.translate(offsetX, offsetY);
      layer.scale(scale, scale);
    };

    this.backdrop = this.staticLayer(this.backdrop, [snap.level, snap.derived.controlsInverted], (layer) => {
      layer.fillStyle = pal.outerBg;
      layer.fillRect(0, 0, this.canvas.width, this.canvas.height);
      prepare(layer);
      this.drawBackdrop(layer, snap, pal);
    });
    blit(this.backdrop.canvas);

    // Efecto visual de viento
    if (Math.abs(snap.derived.windVx) > 1) {
      this.drawWindLines(ctx, snap.derived.windVx, snap.timeS);
    }

    // Puerta meta
    const insideCount = (snap.players[0].inGoal ? 1 : 0) + (snap.players[1].inGoal ? 1 : 0);
    this.drawGoal(ctx, snap.derived.goal.col, snap.derived.goal.row, insideCount, snap.timeS, pal);

    for (const d of snap.level.decoys ?? []) {
      if (d.hideBit !== undefined && (snap.trapBitmask & (1 << d.hideBit)) !== 0) continue;
      this.drawGoal(ctx, d.col, d.row, 0, snap.timeS, pal);
    }

    this.tiles = this.staticLayer(this.tiles, [snap.level, snap.derived], (layer) => {
      prepare(layer);
      this.drawTiles(layer, snap.derived, pal);
      this.drawPlates(layer, snap.level);
    });
    blit(this.tiles.canvas);

    // Láseres intermitentes
    for (const laser of snap.level.lasers ?? []) {
      const phase = getLaserPhase(laser, snap.simTick);
      const b = getLaserBounds(laser);
      this.drawLaser(ctx, b.x, b.y, b.w, b.h, laser.orientation, phase, snap.timeS);
    }

    // Entidades móviles
    for (const ent of snap.level.movingEntities ?? []) {
      const b = getActiveEntityBounds(ent, snap.simTick, snap.trapBitmask, snap.trapTicks);
      if (!b) continue;
      if (ent.kind === 'platform') {
        this.drawMovingPlatform(ctx, b.x, b.y, b.w, b.h, pal);
      } else if (ent.kind === 'spikes') {
        this.drawSpikes(ctx, b.x, b.y, spikeCharForDir(ent.dir), pal, ent.w, ent.h);
      } else if (ent.kind === 'crusher') {
        this.drawCrusher(ctx, b.x, b.y, b.w, b.h, pal);
      } else {
        this.drawSaw(ctx, b.x + b.w * 0.5, b.y + b.h * 0.5, Math.min(b.w, b.h) * 0.48, snap.timeS, pal);
      }
    }

    // Botones interactivos
    for (const btn of snap.level.buttons ?? []) {
      const pressed = Boolean(snap.buttonPressed[btn.id]);
      this.drawButton(ctx, btn.col * TILE_SIZE, btn.row * TILE_SIZE, pressed);
    }

    this.updateFollow(snap);
    (snap.level.levers ?? []).forEach((lever, i) => {
      this.drawLever(ctx, lever.col * TILE_SIZE, lever.row * TILE_SIZE, this.follow.levers[i]);
    });
    (snap.level.boxes ?? []).forEach((box, i) => {
      const at = snap.boxes[i];
      if (at) this.drawBox(ctx, at.x, at.y, (box.size ?? 1) * TILE_SIZE, box.size === 2);
    });
    (snap.level.keys ?? []).forEach((key, i) => {
      if (snap.keys[i] === KEY_USED) return;
      const { col, row, w = 1, h = 1 } = key.lock;
      this.drawLock(ctx, (col + w / 2) * TILE_SIZE, (row + h / 2) * TILE_SIZE);
    });

    // Jugadores
    this.drawRope(ctx, snap);
    for (const p of snap.players) {
      if (p.alive) {
        this.drawPlayer(ctx, p, snap.derived.gravityInverted);
      }
    }

    this.follow.keys.forEach((at, i) => {
      if (snap.keys[i] !== KEY_USED) this.drawKey(ctx, at.x, at.y);
    });

    // Burbujas de ping cooperativo
    if (snap.pings && snap.pings.length > 0) {
      for (const ping of snap.pings) {
        const pl = snap.players[ping.playerId];
        if (!pl.alive) continue;
        this.drawPingBubble(ctx, pl, ping, snap.timeS, snap.derived.gravityInverted);
      }
    }

    // Partículas
    for (const pt of this.particles) {
      const alpha = Math.max(0, pt.life / pt.maxLife);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = pt.color;
      ctx.fillRect(pt.x - pt.size * 0.5, pt.y - pt.size * 0.5, pt.size, pt.size);
    }
    ctx.globalAlpha = 1;

    ctx.restore();

    if (snap.touchControls && snap.touchControls.isEnabled()) {
      this.drawTouchControls(ctx, snap.touchControls, snap.touchInput);
    }
  }

  /**
   * Dibujar cada bloque, línea y texto en todos los frames es lo que más cuesta, y en un móvil
   * modesto impide llegar a la frecuencia de la pantalla. Se repite solo cuando cambia `key`.
   */
  private staticLayer(
    current: StaticLayer | null,
    key: readonly unknown[],
    draw: (ctx: CanvasRenderingContext2D) => void
  ): StaticLayer {
    if (current && current.key.every((k, i) => k === key[i])) return current;
    const canvas = current?.canvas ?? document.createElement('canvas');
    const { width, height } = this.canvas;
    // Reservar otra vez la memoria justo cuando salta una trampa costaría un frame
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, width, height);
      draw(ctx);
    }
    return { canvas, key };
  }

  private drawBackdrop(ctx: CanvasRenderingContext2D, snap: RenderSnapshot, pal: ThemePalette): void {
    // Fondo del nivel
    ctx.fillStyle = snap.derived.controlsInverted ? pal.worldBgInverted : pal.worldBg;
    ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

    // Rejilla sutil
    ctx.strokeStyle = pal.worldGrid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let c = 1; c < GRID_COLS; c++) {
      ctx.moveTo(c * TILE_SIZE, 0);
      ctx.lineTo(c * TILE_SIZE, WORLD_HEIGHT);
    }
    for (let r = 1; r < GRID_ROWS; r++) {
      ctx.moveTo(0, r * TILE_SIZE);
      ctx.lineTo(WORLD_WIDTH, r * TILE_SIZE);
    }
    ctx.stroke();

    // Título discreto (y subtítulo SOLO en los niveles tutorial 1–3). Cero carteles de spoiler.
    ctx.save();
    ctx.fillStyle = pal.titleColor;
    ctx.font = '800 18px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(snap.level.name.toUpperCase(), WORLD_WIDTH * 0.5, 62);
    if (snap.level.subtitle) {
      ctx.font = '600 12px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = pal.subtitleColor;
      ctx.fillText(snap.level.subtitle, WORLD_WIDTH * 0.5, 81);
    }
    ctx.restore();
  }

  private drawTiles(ctx: CanvasRenderingContext2D, derived: DerivedLevelState, pal: ThemePalette): void {
    // Tiles del mapa
    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        const ch = derived.tiles[r][c];
        const x = c * TILE_SIZE;
        const y = r * TILE_SIZE;
        if (derived.fakeFloors[r][c]) {
          this.drawFakeFloor(ctx, x, y, pal);
          continue;
        }
        if (ch === '#') {
          this.drawSolidTile(ctx, x, y, pal);
        } else if (ch === 'I') {
          this.drawIceTile(ctx, x, y);
        } else if (ch === 'J') {
          this.drawBounceTile(ctx, x, y, pal);
        } else if (ch === '^' || ch === 'v' || ch === '<' || ch === '>') {
          this.drawSpikes(ctx, x, y, ch, pal);
        } else if (ch === 'R' || ch === 'A') {
          this.drawColorTile(ctx, x, y, ch === 'R' ? FIXED_COLORS.p1 : FIXED_COLORS.p2);
        }
      }
    }
  }

  /** Placas del suelo que piden algo a los dos: saltar a la vez (dos flechas) o subirse uno encima (dos cuadros). */
  private drawPlates(ctx: CanvasRenderingContext2D, level: LevelDefinition): void {
    for (const { condition: cond } of level.triggers) {
      if ((cond.type !== 'onJumpCount' && cond.type !== 'onPlayersStacked') || !cond.rect) continue;
      const { col, row, w = 1, h = 1 } = cond.rect;
      const cx = (col + w / 2) * TILE_SIZE;
      const y = (row + h) * TILE_SIZE;
      ctx.fillStyle = FIXED_COLORS.buttonCap;
      ctx.fillRect(col * TILE_SIZE + 3, y, w * TILE_SIZE - 6, 5);
      ctx.fillStyle = FIXED_COLORS.buttonBase;
      if (cond.type === 'onJumpCount') {
        for (const dx of [-9, 9]) {
          ctx.beginPath();
          ctx.moveTo(cx + dx - 6, y + 20);
          ctx.lineTo(cx + dx, y + 10);
          ctx.lineTo(cx + dx + 6, y + 20);
          ctx.fill();
        }
      } else {
        ctx.fillRect(cx - 5, y + 9, 10, 8);
        ctx.fillRect(cx - 5, y + 19, 10, 8);
      }
    }
  }

  /** Cuerda que une a los dos jugadores; se tensa y enrojece antes de romperse. */
  private drawRope(ctx: CanvasRenderingContext2D, snap: RenderSnapshot): void {
    const rope = snap.level.triggers.find((t) => t.condition.type === 'onPlayerSeparated');
    if (rope?.condition.type !== 'onPlayerSeparated') return;
    const [a, b] = snap.players;
    if (!a.alive || !b.alive) return;
    const [ax, ay, bx, by] = [a.x + a.w / 2, a.y + a.h * 0.6, b.x + b.w / 2, b.y + b.h * 0.6];
    const tension = Math.min(1, Math.hypot(ax - bx, ay - by) / (rope.condition.maxDistTiles * TILE_SIZE));
    ctx.strokeStyle = tension > 0.75 ? '#dc2626' : '#8b5e34';
    ctx.lineWidth = 4 - tension * 1.5;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.quadraticCurveTo((ax + bx) / 2, (ay + by) / 2 + (1 - tension) * 34, bx, by);
    ctx.stroke();
  }

  /** Barrera de color: translúcida, porque uno de los dos puede atravesarla. */
  private drawColorTile(ctx: CanvasRenderingContext2D, x: number, y: number, color: string): void {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, TILE_SIZE, TILE_SIZE);
    ctx.clip();
    ctx.globalAlpha = 0.3;
    ctx.fillStyle = color;
    ctx.fillRect(x, y, TILE_SIZE, TILE_SIZE);
    ctx.globalAlpha = 0.75;
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let d = -TILE_SIZE; d <= TILE_SIZE; d += 15) {
      ctx.moveTo(x + d, y + TILE_SIZE);
      ctx.lineTo(x + d + TILE_SIZE, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  /** Los adornos se mueven con el tiempo real de cada frame, no con los ticks de la física. */
  private updateFollow(snap: RenderSnapshot): void {
    const f = this.follow;
    const inverted = snap.derived.gravityInverted;
    const fresh = f.level !== snap.level;
    const dt = Math.max(0, Math.min(0.1, snap.timeS - f.timeS));
    f.level = snap.level;
    f.timeS = snap.timeS;
    const targets = (snap.level.keys ?? []).map((key, i) => {
      const place = snap.keys[i] ?? KEY_HOME;
      if (place === KEY_HOME || place === KEY_USED) {
        return { x: (key.col + 0.5) * TILE_SIZE, y: (key.row + 0.5) * TILE_SIZE + Math.sin(snap.timeS * 3) * 3 };
      }
      const p = snap.players[place - 1];
      return { x: p.x + p.w * 0.5 - p.facing * 16, y: inverted ? p.y + p.h + 12 : p.y - 12 };
    });
    const levers = (snap.level.levers ?? []).map((_, i) => (snap.leverRight[i] ? 1 : -1));
    if (fresh) {
      f.keys = targets;
      f.levers = levers;
      return;
    }
    const k = 1 - Math.exp(-dt * FOLLOW_RATE);
    f.keys.forEach((pos, i) => {
      // Al reiniciar el intento la llave vuelve a su sitio de golpe
      const back = snap.keys[i] === KEY_HOME;
      pos.x += (targets[i].x - pos.x) * (back ? 1 : k);
      pos.y += (targets[i].y - pos.y) * (back ? 1 : k);
    });
    const turn = 1 - Math.exp(-dt * LEVER_RATE);
    levers.forEach((to, i) => (f.levers[i] += (to - f.levers[i]) * turn));
  }

  /** `size`: lado en px. La grande es de acero y lleva dos asas: hacen falta los dos. */
  private drawBox(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, big: boolean): void {
    const w = size - 4;
    const [base, dark, light] = big
      ? [FIXED_COLORS.steel, FIXED_COLORS.steelDark, FIXED_COLORS.steelLight]
      : [FIXED_COLORS.crate, FIXED_COLORS.crateDark, FIXED_COLORS.crateLight];
    ctx.fillStyle = dark;
    ctx.fillRect(x, y, w, size);
    ctx.fillStyle = base;
    ctx.fillRect(x + 3, y + 3, w - 6, size - 6);
    ctx.fillStyle = light;
    ctx.fillRect(x + 3, y + 3, w - 6, 3);
    ctx.fillStyle = dark;
    if (big) {
      for (const dx of [w * 0.3, w * 0.7]) ctx.fillRect(x + dx - 7, y + size * 0.42, 14, 6);
      for (const [dx, dy] of [[7, 9], [w - 10, 9], [7, size - 11], [w - 10, size - 11]]) ctx.fillRect(x + dx, y + dy, 3, 3);
    } else {
      ctx.fillRect(x + 3, y + size / 2 - 1.5, w - 6, 3);
      ctx.fillRect(x + w / 2 - 1.5, y + 6, 3, size - 9);
    }
  }

  /** `lean`: de -1 (izquierda) a 1 (derecha). */
  private drawLever(ctx: CanvasRenderingContext2D, x: number, y: number, lean: number): void {
    const cx = x + TILE_SIZE / 2;
    const base = y + TILE_SIZE - 5;
    const tipX = cx + Math.sin(lean * 0.75) * 21;
    const tipY = base - Math.cos(lean * 0.75) * 21;
    ctx.strokeStyle = FIXED_COLORS.buttonBase;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(cx, base);
    ctx.lineTo(tipX, tipY);
    ctx.stroke();
    ctx.fillStyle = lean > 0 ? FIXED_COLORS.buttonCapPressed : FIXED_COLORS.buttonCap;
    ctx.beginPath();
    ctx.arc(tipX, tipY, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = FIXED_COLORS.buttonBase;
    ctx.beginPath();
    ctx.arc(cx, base + 5, 9, Math.PI, 0);
    ctx.fill();
  }

  private drawKey(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    ctx.strokeStyle = FIXED_COLORS.keyDark;
    ctx.fillStyle = FIXED_COLORS.key;
    for (const outline of [true, false]) {
      ctx.lineWidth = outline ? 7 : 3.5;
      ctx.strokeStyle = outline ? FIXED_COLORS.keyDark : FIXED_COLORS.key;
      ctx.beginPath();
      ctx.arc(x - 6, y, 4.5, 0, Math.PI * 2);
      ctx.moveTo(x - 1.5, y);
      ctx.lineTo(x + 10, y);
      ctx.moveTo(x + 9, y);
      ctx.lineTo(x + 9, y + 5);
      ctx.moveTo(x + 4.5, y);
      ctx.lineTo(x + 4.5, y + 4);
      ctx.stroke();
    }
  }

  private drawLock(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
    ctx.fillStyle = FIXED_COLORS.keyDark;
    ctx.fillRect(cx - 11, cy - 11, 22, 22);
    ctx.fillStyle = FIXED_COLORS.key;
    ctx.fillRect(cx - 9, cy - 9, 18, 18);
    ctx.fillStyle = FIXED_COLORS.keyDark;
    ctx.beginPath();
    ctx.arc(cx, cy - 2, 3.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(cx - 1.6, cy - 1, 3.2, 7);
  }

  private drawWindLines(ctx: CanvasRenderingContext2D, windVx: number, timeS: number): void {
    ctx.save();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.28)';
    ctx.lineWidth = 2;
    const dir = windVx > 0 ? 1 : -1;
    for (let i = 0; i < 12; i++) {
      const y = 60 + i * 38;
      const offset = ((timeS * (180 + Math.abs(windVx) * 1.4) + i * 97) % WORLD_WIDTH);
      const x = dir === 1 ? offset : WORLD_WIDTH - offset;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + dir * 42, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawSolidTile(ctx: CanvasRenderingContext2D, x: number, y: number, pal: ThemePalette): void {
    ctx.fillStyle = pal.solid;
    ctx.fillRect(x, y, TILE_SIZE, TILE_SIZE);
    ctx.fillStyle = pal.solidEdge;
    ctx.fillRect(x + 2, y + 2, TILE_SIZE - 4, 3);
  }

  private drawIceTile(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(x, y, TILE_SIZE, TILE_SIZE);
    ctx.fillStyle = '#bae6fd';
    ctx.fillRect(x + 2, y + 2, TILE_SIZE - 4, 6);
    ctx.strokeStyle = '#0369a1';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 0.75, y + 0.75, TILE_SIZE - 1.5, TILE_SIZE - 1.5);
  }

  private drawBounceTile(ctx: CanvasRenderingContext2D, x: number, y: number, pal: ThemePalette): void {
    ctx.fillStyle = pal.solid;
    ctx.fillRect(x, y + 8, TILE_SIZE, TILE_SIZE - 8);
    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.roundRect(x + 2, y + 2, TILE_SIZE - 4, 9, 3);
    ctx.fill();
    ctx.fillStyle = '#bbf7d0';
    ctx.fillRect(x + 6, y + 4, TILE_SIZE - 12, 3);
  }

  private drawMovingPlatform(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    pal: ThemePalette
  ): void {
    ctx.fillStyle = pal.solid;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 4);
    ctx.fill();
    ctx.fillStyle = pal.accent;
    ctx.fillRect(x + 4, y + 3, w - 8, 4);
  }

  /** Bloque que aplasta: parece un trozo más de pared hasta que se mueve. */
  private drawCrusher(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, pal: ThemePalette): void {
    for (let dy = 0; dy < h; dy += TILE_SIZE) for (let dx = 0; dx < w; dx += TILE_SIZE) this.drawSolidTile(ctx, x + dx, y + dy, pal);
  }

  private drawSaw(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number,
    timeS: number,
    pal: ThemePalette
  ): void {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(timeS * 8);
    const teeth = 10;
    ctx.fillStyle = pal.spikeDark;
    ctx.beginPath();
    for (let i = 0; i < teeth * 2; i++) {
      const ang = (Math.PI * i) / teeth;
      const rad = i % 2 === 0 ? r + 3 : r * 0.68;
      const px = Math.cos(ang) * rad;
      const py = Math.sin(ang) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = pal.spike;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.56, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fef2f2';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawLaser(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    orientation: 'h' | 'v',
    phase: 'off' | 'charging' | 'on',
    timeS: number
  ): void {
    // Emisores en ambos extremos
    ctx.fillStyle = '#1f1b24';
    if (orientation === 'h') {
      ctx.fillRect(x - 3, y - 3, 6, h + 6);
      ctx.fillRect(x + w - 3, y - 3, 6, h + 6);
    } else {
      ctx.fillRect(x - 3, y - 3, w + 6, 6);
      ctx.fillRect(x - 3, y + h - 3, w + 6, 6);
    }

    if (phase === 'charging') {
      const blink = Math.sin(timeS * 34) > 0;
      if (blink) {
        ctx.save();
        ctx.strokeStyle = 'rgba(236, 72, 153, 0.72)';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 6]);
        ctx.beginPath();
        if (orientation === 'h') {
          ctx.moveTo(x, y + h * 0.5);
          ctx.lineTo(x + w, y + h * 0.5);
        } else {
          ctx.moveTo(x + w * 0.5, y);
          ctx.lineTo(x + w * 0.5, y + h);
        }
        ctx.stroke();
        ctx.restore();
      }
      return;
    }

    if (phase === 'on') {
      ctx.save();
      ctx.fillStyle = 'rgba(236, 72, 153, 0.35)';
      ctx.fillRect(x - (orientation === 'v' ? 3 : 0), y - (orientation === 'h' ? 3 : 0), w + (orientation === 'v' ? 6 : 0), h + (orientation === 'h' ? 6 : 0));
      ctx.fillStyle = '#ec4899';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#fdf2f8';
      if (orientation === 'h') ctx.fillRect(x, y + 3, w, h - 6);
      else ctx.fillRect(x + 3, y, w - 6, h);
      ctx.restore();
    }
  }

  private drawFakeFloor(ctx: CanvasRenderingContext2D, x: number, y: number, pal: ThemePalette): void {
    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.strokeStyle = pal.solid;
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(x + 2, y + 2, TILE_SIZE - 4, TILE_SIZE - 4);
    ctx.restore();
  }

  /** `cols` × `rows` casillas de pinchos en solo dos trazados: una marea entera cuesta lo mismo que uno suelto. */
  private drawSpikes(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    dir: TileChar,
    pal: ThemePalette,
    cols = 1,
    rows = 1
  ): void {
    const upright = dir === '^' || dir === 'v';
    // La base se apoya en el lado contrario al que apuntan
    const inwards = dir === '^' || dir === '<' ? -1 : 1;
    const layer = (color: string, inset: number, length: number) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          for (let k = 0; k < 2; k++) {
            const side = (upright ? x + c * TILE_SIZE : y + r * TILE_SIZE) + k * TILE_SIZE * 0.5;
            const base = (upright ? y + r * TILE_SIZE : x + c * TILE_SIZE) + (inwards < 0 ? TILE_SIZE : 0);
            const points = [
              [side + inset, base],
              [side + TILE_SIZE * 0.25, base + inwards * length],
              [side + TILE_SIZE * 0.5 - inset, base],
            ];
            points.forEach(([a, b], i) => {
              const [px, py] = upright ? [a, b] : [b, a];
              if (i === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            });
            ctx.closePath();
          }
        }
      }
      ctx.fill();
    };
    layer(pal.spikeDark, 0, TILE_SIZE - 4);
    layer(pal.spike, 3, TILE_SIZE - 10);
  }

  private drawButton(ctx: CanvasRenderingContext2D, x: number, y: number, pressed: boolean): void {
    const capH = pressed ? 4 : 9;
    ctx.fillStyle = pressed ? FIXED_COLORS.buttonCapPressed : FIXED_COLORS.buttonCap;
    ctx.fillRect(x + 4, y + TILE_SIZE - 5 - capH, TILE_SIZE - 8, capH);
    ctx.fillStyle = FIXED_COLORS.buttonBase;
    ctx.fillRect(x + 1, y + TILE_SIZE - 5, TILE_SIZE - 2, 5);
  }

  private drawGoal(
    ctx: CanvasRenderingContext2D,
    col: number,
    row: number,
    insideCount: number,
    timeS: number,
    pal: ThemePalette
  ): void {
    const x = col * TILE_SIZE;
    const w = TILE_SIZE;
    const h = 44;
    const y = (row + 1) * TILE_SIZE - h;

    ctx.fillStyle = pal.doorFrame;
    ctx.beginPath();
    ctx.roundRect(x - 2, y - 4, w + 4, h + 4, [10, 10, 0, 0]);
    ctx.fill();

    ctx.fillStyle =
      insideCount === 2 ? FIXED_COLORS.doorWin : insideCount === 1 ? FIXED_COLORS.doorReady : pal.doorInside;
    ctx.beginPath();
    ctx.roundRect(x + 2, y + 1, w - 4, h - 1, [7, 7, 0, 0]);
    ctx.fill();

    ctx.fillStyle = '#fef3c7';
    ctx.beginPath();
    ctx.arc(x + w - 8, y + h * 0.55, 2.5, 0, Math.PI * 2);
    ctx.fill();

    const bob = Math.sin(timeS * 4) * 2.5;
    ctx.fillStyle = insideCount === 2 ? FIXED_COLORS.doorWin : pal.solid;
    ctx.font = '800 11px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${insideCount}/2`, x + w * 0.5, y - 10 + bob);
  }

  private drawPlayer(ctx: CanvasRenderingContext2D, p: RenderPlayer, gravityInverted: boolean): void {
    const cx = p.x + p.w * 0.5;
    const by = gravityInverted ? p.y : p.y + p.h;
    const dw = p.w * p.squashX;
    const dh = p.h * p.squashY;
    const x = cx - dw * 0.5;
    const y = gravityInverted ? by : by - dh;

    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
    ctx.beginPath();
    ctx.ellipse(cx, gravityInverted ? by - 1 : by + 1, dw * 0.45, 2.5, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = p.id === 0 ? FIXED_COLORS.p1 : FIXED_COLORS.p2;
    ctx.strokeStyle = '#181412';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x, y, dw, dh, 6);
    ctx.fill();
    ctx.stroke();

    const lookX = Math.max(-1, Math.min(1, p.vx !== 0 ? p.vx / 140 : p.facing * 0.65));
    const lookY = Math.max(-1, Math.min(1, p.vy / 360));
    const eyeY = gravityInverted ? y + dh * 0.66 : y + dh * 0.34;
    const eyeSep = dw * 0.22;
    const eyeR = 3.6;

    for (const side of [-1, 1]) {
      const ex = cx + side * eyeSep + lookX * 1.4;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(ex, eyeY + lookY * 1.1, eyeR, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#14110f';
      ctx.beginPath();
      ctx.arc(ex + lookX * 1.5, eyeY + lookY * 1.5, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }

    if (p.inGoal) {
      ctx.fillStyle = '#10b981';
      ctx.font = '800 10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('OK', cx, gravityInverted ? y + dh + 11 : y - 5);
    }

    ctx.restore();
  }

  private drawPingBubble(
    ctx: CanvasRenderingContext2D,
    p: RenderPlayer,
    ping: ActivePing,
    timeS: number,
    gravityInverted: boolean
  ): void {
    const label = ping.kind === 1 ? '📍 ¡Ven!' : ping.kind === 2 ? '⬆ ¡Súbete!' : '⚡ ¡Salta!';
    const cx = p.x + p.w * 0.5;
    const bob = Math.sin(timeS * 12) * 3;
    const cy = gravityInverted ? p.y + p.h + 26 + bob : p.y - 24 + bob;
    const alpha = Math.max(0, Math.min(1, ping.remainingS / 0.45));

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = '800 11px system-ui, sans-serif';
    const tw = ctx.measureText(label).width;
    const bw = tw + 14;
    const bh = 22;
    ctx.fillStyle = p.id === 0 ? FIXED_COLORS.p1 : FIXED_COLORS.p2;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(cx - bw * 0.5, cy - bh * 0.5, bw, bh, 11);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, cx, cy + 0.5);
    ctx.restore();
  }

  private drawTouchControls(
    ctx: CanvasRenderingContext2D,
    touchControls: TouchControls,
    input?: InputState
  ): void {
    const buttons = touchControls.getButtons();
    for (const btn of buttons) {
      const pressed =
        (btn.action === 'left' && Boolean(input?.left)) ||
        (btn.action === 'right' && Boolean(input?.right)) ||
        (btn.action === 'jump' && Boolean(input?.jump));

      ctx.save();
      ctx.fillStyle = pressed ? 'rgba(245, 158, 11, 0.55)' : 'rgba(24, 20, 18, 0.42)';
      ctx.strokeStyle = pressed ? 'rgba(255, 255, 255, 0.92)' : 'rgba(244, 234, 213, 0.45)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(btn.x, btn.y, btn.w, btn.h, 18);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = pressed ? '#14110f' : 'rgba(248, 242, 231, 0.9)';
      ctx.font = `900 ${Math.round(btn.h * 0.38)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(btn.label, btn.x + btn.w * 0.5, btn.y + btn.h * 0.5 + 1);
      ctx.restore();
    }
  }
}
