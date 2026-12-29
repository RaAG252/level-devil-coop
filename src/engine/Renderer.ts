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
import type { DerivedLevelState } from './TriggerEngine.ts';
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
};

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
        const ch = spikeCharForDir(ent.dir);
        for (let i = 0; i < ent.h; i++)
          for (let k = 0; k < ent.w; k++) this.drawSpikeTile(ctx, b.x + k * TILE_SIZE, b.y + i * TILE_SIZE, ch, pal);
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

    // Jugadores
    for (const p of snap.players) {
      if (p.alive) {
        this.drawPlayer(ctx, p, snap.derived.gravityInverted);
      }
    }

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
    canvas.width = this.canvas.width; // Asignar el tamaño también lo borra
    canvas.height = this.canvas.height;
    const ctx = canvas.getContext('2d');
    if (ctx) draw(ctx);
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
          this.drawSpikeTile(ctx, x, y, ch, pal);
        }
      }
    }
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

  private drawSpikeTile(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    dir: TileChar,
    pal: ThemePalette
  ): void {
    ctx.save();
    ctx.fillStyle = pal.spikeDark;
    const drawTri = (x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) => {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.lineTo(x3, y3);
      ctx.closePath();
      ctx.fill();
    };
    const half = TILE_SIZE * 0.5;
    if (dir === '^') {
      drawTri(x, y + TILE_SIZE, x + half * 0.5, y + 4, x + half, y + TILE_SIZE);
      drawTri(x + half, y + TILE_SIZE, x + half * 1.5, y + 4, x + TILE_SIZE, y + TILE_SIZE);
      ctx.fillStyle = pal.spike;
      drawTri(x + 3, y + TILE_SIZE, x + half * 0.5, y + 10, x + half - 3, y + TILE_SIZE);
      drawTri(x + half + 3, y + TILE_SIZE, x + half * 1.5, y + 10, x + TILE_SIZE - 3, y + TILE_SIZE);
    } else if (dir === 'v') {
      drawTri(x, y, x + half * 0.5, y + TILE_SIZE - 4, x + half, y);
      drawTri(x + half, y, x + half * 1.5, y + TILE_SIZE - 4, x + TILE_SIZE, y);
      ctx.fillStyle = pal.spike;
      drawTri(x + 3, y, x + half * 0.5, y + TILE_SIZE - 10, x + half - 3, y);
      drawTri(x + half + 3, y, x + half * 1.5, y + TILE_SIZE - 10, x + TILE_SIZE - 3, y);
    } else if (dir === '<') {
      drawTri(x + TILE_SIZE, y, x + 4, y + half * 0.5, x + TILE_SIZE, y + half);
      drawTri(x + TILE_SIZE, y + half, x + 4, y + half * 1.5, x + TILE_SIZE, y + TILE_SIZE);
      ctx.fillStyle = pal.spike;
      drawTri(x + TILE_SIZE, y + 3, x + 10, y + half * 0.5, x + TILE_SIZE, y + half - 3);
      drawTri(x + TILE_SIZE, y + half + 3, x + 10, y + half * 1.5, x + TILE_SIZE, y + TILE_SIZE - 3);
    } else {
      drawTri(x, y, x + TILE_SIZE - 4, y + half * 0.5, x, y + half);
      drawTri(x, y + half, x + TILE_SIZE - 4, y + half * 1.5, x, y + TILE_SIZE);
      ctx.fillStyle = pal.spike;
      drawTri(x, y + 3, x + TILE_SIZE - 10, y + half * 0.5, x, y + half - 3);
      drawTri(x, y + half + 3, x + TILE_SIZE - 10, y + half * 1.5, x, y + TILE_SIZE - 3);
    }
    ctx.restore();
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
