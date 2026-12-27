import './style.css';
import { Capacitor } from '@capacitor/core';
import { SoundFX } from './audio/SoundFX.ts';
import { APP_CONFIG } from './config.ts';
import { Renderer } from './engine/Renderer.ts';
import { GameSession, type SessionMode } from './game/GameSession.ts';
import { KeyboardControls } from './input/KeyboardControls.ts';
import { TouchControls } from './input/TouchControls.ts';
import { LEVELS, TOTAL_LEVELS, getLevelsByTheme } from './levels/index.ts';
import { THEMES, getThemeMeta, type ThemeId } from './levels/Themes.ts';
import { NearbyTransport, isNearbyNativeAvailable, type NearbyEndpoint } from './net/NearbyTransport.ts';
import { PeerJSTransport } from './net/PeerJSTransport.ts';
import { ProgressStore } from './storage/ProgressStore.ts';
import { GitHubUpdater, type ReleaseInfo } from './updater/GitHubUpdater.ts';

type MenuScreen = 'splash' | 'options';

type ActiveModal =
  | null
  | { type: 'hamburger' }
  | { type: 'levels-themes'; from: 'options' | 'playing' }
  | { type: 'levels-grid'; themeId: ThemeId; from: 'options' | 'playing' }
  | { type: 'new-profile' }
  | { type: 'online-menu' }
  | { type: 'online-host'; code: string; status: string; isError?: boolean }
  | { type: 'online-join'; codeInput: string; status: string; isError?: boolean }
  | {
      type: 'nearby';
      sub: 'choice' | 'host' | 'discover';
      hostName: string;
      status: string;
      isError?: boolean;
      endpoints: NearbyEndpoint[];
    }
  | {
      type: 'update';
      release: ReleaseInfo;
      downloading: boolean;
      progress: number;
      error?: string;
      needsPermission?: boolean;
    };

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui-root') as HTMLDivElement;

const sfx = new SoundFX();
const renderer = new Renderer(canvas);
const keyboard = new KeyboardControls(() => sfx.unlock());
const touch = new TouchControls(canvas, () => sfx.unlock());
const updater = new GitHubUpdater();
const progress = new ProgressStore(TOTAL_LEVELS);

const isTouchDevice =
  Capacitor.isNativePlatform() ||
  window.matchMedia?.('(pointer: coarse)').matches ||
  navigator.maxTouchPoints > 0;
touch.setEnabled(isTouchDevice);

let menuScreen: MenuScreen = 'splash';
let activeModal: ActiveModal = null;
let peerTransport: PeerJSTransport | null = null;
let nearbyTransport: NearbyTransport | null = null;
let remotePlayerName = 'Invitado';
let remoteUnlockedLevel = TOTAL_LEVELS;
let toastText: string | null = null;
let toastTimer: number | null = null;
let checkingUpdate = false;

let hudState = {
  mode: 'menu' as SessionMode,
  levelId: 1,
  levelName: LEVELS[0].name,
  deaths: 0,
  won: false,
  hasNextLevel: true,
};

function getEffectiveUnlocked(): number {
  if (hudState.mode === 'local') {
    return Math.min(progress.getActiveP1().unlockedLevel, progress.getActiveP2().unlockedLevel);
  }
  if (hudState.mode === 'host' || hudState.mode === 'guest') {
    return Math.min(progress.getActiveP1().unlockedLevel, remoteUnlockedLevel);
  }
  return Math.min(progress.getActiveP1().unlockedLevel, progress.getActiveP2().unlockedLevel);
}

const session = new GameSession(renderer, keyboard, touch, sfx, {
  onHudUpdate: (info) => {
    hudState = info;
    renderUI();
  },
  onLevelWin: (levelId, deaths, mode) => {
    const p1 = progress.getActiveP1();
    progress.recordLevelCompletion(p1.id, levelId, deaths);
    if (mode === 'local') {
      const p2 = progress.getActiveP2();
      if (p2.id !== p1.id) {
        progress.recordLevelCompletion(p2.id, levelId, deaths);
      }
    } else if (mode === 'host' || mode === 'guest') {
      session.sendProgress(progress.getActiveP1().unlockedLevel, progress.getActiveP1().name);
    }
    renderUI();
  },
  onRemoteProgress: (unlockedLevel, playerName) => {
    remoteUnlockedLevel = Math.max(1, unlockedLevel);
    remotePlayerName = playerName || 'Compañero';
    if (session.getMode() === 'host') {
      const allowedMax = getEffectiveUnlocked();
      if (session.getLevelId() > allowedMax) {
        session.selectLevel(allowedMax);
      }
      showToast(`${remotePlayerName} conectado (máx. común: Nivel ${allowedMax})`);
    }
    renderUI();
  },
});

function showToast(message: string, durationMs = 3000): void {
  toastText = message;
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastText = null;
    toastTimer = null;
    renderUI();
  }, durationMs);
  renderUI();
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stopActiveTransports(): void {
  if (peerTransport) {
    peerTransport.disconnect();
    peerTransport = null;
  }
  if (nearbyTransport) {
    nearbyTransport.disconnect();
    nearbyTransport = null;
  }
  remoteUnlockedLevel = TOTAL_LEVELS;
}

function openOnlineHost(): void {
  stopActiveTransports();
  const pt = new PeerJSTransport();
  peerTransport = pt;
  activeModal = { type: 'online-host', code: '----', status: 'Generando sala...', isError: false };
  renderUI();

  pt.onStateChange((state, detail) => {
    if (state === 'hosting') {
      activeModal = {
        type: 'online-host',
        code: pt.getRoomCode() || detail || '----',
        status: 'Dicta este código al Jugador 2. Esperando conexión...',
      };
      renderUI();
    } else if (state === 'connected') {
      activeModal = null;
      const p1 = progress.getActiveP1();
      remoteUnlockedLevel = 1;
      session.startHost(pt, 1, { unlockedLevel: p1.unlockedLevel, playerName: p1.name });
      showToast(`Jugador 2 conectado (sala ${pt.getRoomCode()})`);
    } else if (state === 'error') {
      activeModal = {
        type: 'online-host',
        code: pt.getRoomCode() || '----',
        status: detail || 'Error de conexión.',
        isError: true,
      };
      renderUI();
    } else if (state === 'disconnected' && session.getMode() !== 'menu') {
      showToast(detail || 'Se desconectó el Jugador 2.', 4000);
      session.returnToMenu(progress.getActiveP1().unlockedLevel);
      menuScreen = 'options';
      stopActiveTransports();
      renderUI();
    }
  });

  pt.host();
}

function openOnlineJoin(): void {
  stopActiveTransports();
  activeModal = {
    type: 'online-join',
    codeInput: '',
    status: 'Introduce el código de 4 letras del Anfitrión.',
  };
  renderUI();
}

function connectOnlineJoin(rawCode: string): void {
  stopActiveTransports();
  const pt = new PeerJSTransport();
  peerTransport = pt;
  activeModal = {
    type: 'online-join',
    codeInput: rawCode.toUpperCase().slice(0, 4),
    status: 'Conectando...',
  };
  renderUI();

  pt.onStateChange((state, detail) => {
    if (state === 'connecting') {
      if (activeModal?.type === 'online-join') {
        activeModal = { ...activeModal, status: detail || 'Conectando...', isError: false };
        renderUI();
      }
    } else if (state === 'connected') {
      activeModal = null;
      const me = progress.getActiveP1();
      session.startGuest(pt, { unlockedLevel: me.unlockedLevel, playerName: me.name });
      showToast(`Conectado a sala ${pt.getRoomCode()}`);
    } else if (state === 'error') {
      activeModal = {
        type: 'online-join',
        codeInput: rawCode.toUpperCase().slice(0, 4),
        status: detail || 'No se pudo conectar.',
        isError: true,
      };
      renderUI();
    } else if (state === 'disconnected' && session.getMode() !== 'menu') {
      showToast(detail || 'El Anfitrión cerró la sala.', 4000);
      session.returnToMenu(progress.getActiveP1().unlockedLevel);
      menuScreen = 'options';
      stopActiveTransports();
      renderUI();
    }
  });

  pt.join(rawCode);
}

function openNearbyModal(): void {
  stopActiveTransports();
  const defaultName = progress.getActiveP1().name || 'Anfitrión';
  if (!isNearbyNativeAvailable()) {
    activeModal = {
      type: 'nearby',
      sub: 'choice',
      hostName: defaultName,
      status:
        'Google Nearby Connections (Offline sin cobertura) funciona en la APK instalada en Android. En el navegador usa Modo Online o Local (2J Teclado).',
      isError: false,
      endpoints: [],
    };
    renderUI();
    return;
  }

  activeModal = {
    type: 'nearby',
    sub: 'choice',
    hostName: defaultName,
    status: 'Activa Bluetooth y Wi-Fi en ambos móviles (sin Internet necesario).',
    endpoints: [],
  };
  renderUI();
}

function startNearbyHost(hostName: string): void {
  stopActiveTransports();
  const nt = new NearbyTransport();
  nearbyTransport = nt;
  const cleanName = hostName.trim() || progress.getActiveP1().name || 'Anfitrión';
  activeModal = {
    type: 'nearby',
    sub: 'host',
    hostName: cleanName,
    status: 'Preparando partida cercana...',
    endpoints: [],
  };
  renderUI();

  nt.onStateChange((state, detail) => {
    if (state === 'hosting') {
      activeModal = {
        type: 'nearby',
        sub: 'host',
        hostName: cleanName,
        status: `Visible como "${cleanName}". Esperando que el otro móvil te toque...`,
        endpoints: [],
      };
      renderUI();
    } else if (state === 'connected') {
      activeModal = null;
      const p1 = progress.getActiveP1();
      remoteUnlockedLevel = 1;
      session.startHost(nt, 1, { unlockedLevel: p1.unlockedLevel, playerName: p1.name });
      showToast(`Conectado sin cobertura con ${detail || 'Jugador 2'}`);
    } else if (state === 'error') {
      activeModal = {
        type: 'nearby',
        sub: 'host',
        hostName: cleanName,
        status: detail || 'Error en Nearby.',
        isError: true,
        endpoints: [],
      };
      renderUI();
    } else if (state === 'disconnected' && session.getMode() !== 'menu') {
      showToast(detail || 'Conexión cercana perdida.', 4000);
      session.returnToMenu(progress.getActiveP1().unlockedLevel);
      menuScreen = 'options';
      stopActiveTransports();
      renderUI();
    }
  });

  void nt.host(cleanName);
}

function startNearbyDiscover(): void {
  stopActiveTransports();
  const nt = new NearbyTransport();
  nearbyTransport = nt;
  activeModal = {
    type: 'nearby',
    sub: 'discover',
    hostName: progress.getActiveP1().name,
    status: 'Buscando anfitriones cercanos...',
    endpoints: [],
  };
  renderUI();

  nt.onEndpointsChange((endpoints) => {
    if (activeModal?.type === 'nearby' && activeModal.sub === 'discover') {
      activeModal = {
        ...activeModal,
        endpoints,
        status:
          endpoints.length > 0
            ? 'Toca el nombre del Anfitrión para conectar automáticamente.'
            : 'Buscando anfitriones cercanos...',
      };
      renderUI();
    }
  });

  nt.onStateChange((state, detail) => {
    if (state === 'connected') {
      activeModal = null;
      const me = progress.getActiveP1();
      session.startGuest(nt, { unlockedLevel: me.unlockedLevel, playerName: me.name });
      showToast(`Conectado sin cobertura con ${detail || 'Anfitrión'}`);
    } else if (state === 'error') {
      if (activeModal?.type === 'nearby') {
        activeModal = {
          ...activeModal,
          status: detail || 'Error buscando dispositivos.',
          isError: true,
        };
        renderUI();
      }
    } else if (state === 'disconnected' && session.getMode() !== 'menu') {
      showToast(detail || 'Conexión cercana perdida.', 4000);
      session.returnToMenu(progress.getActiveP1().unlockedLevel);
      menuScreen = 'options';
      stopActiveTransports();
      renderUI();
    }
  });

  void nt.discover();
}

async function runUpdateCheck(silent: boolean): Promise<void> {
  if (checkingUpdate) return;
  checkingUpdate = true;
  if (!silent) renderUI();

  const res = await updater.checkForUpdates({ silent, timeoutMs: 4000 });
  checkingUpdate = false;

  if (res.status === 'update-available' && res.release) {
    activeModal = {
      type: 'update',
      release: res.release,
      downloading: false,
      progress: 0,
    };
    renderUI();
    return;
  }

  if (!silent) {
    showToast(res.message || 'No hay actualizaciones disponibles.', 3500);
  }
  renderUI();
}

async function triggerUpdateDownload(release: ReleaseInfo): Promise<void> {
  if (!release.apkUrl) {
    await updater.openFallbackUrl(release.htmlUrl);
    return;
  }
  activeModal = {
    type: 'update',
    release,
    downloading: true,
    progress: 0,
  };
  renderUI();

  const result = await updater.downloadAndInstall(
    release.apkUrl,
    `level-devil-coop-v${release.version}.apk`,
    (pct) => {
      if (activeModal?.type === 'update') {
        activeModal = { ...activeModal, progress: pct };
        renderUI();
      }
    }
  );

  if (!result.ok) {
    activeModal = {
      type: 'update',
      release,
      downloading: false,
      progress: 0,
      error: result.message,
      needsPermission: result.errorCode === 'UNKNOWN_SOURCES_REQUIRED',
    };
    renderUI();
  } else {
    activeModal = null;
    renderUI();
  }
}

function renderSplashScreen(): string {
  return `
    <div class="overlay-backdrop">
      <div class="splash-card">
        <div class="brand-dots" aria-hidden="true">
          <span class="brand-dot p1"></span>
          <span class="brand-dot p2"></span>
        </div>
        <div>
          <h1 class="splash-title">${escapeHtml(APP_CONFIG.appName)}</h1>
          <p class="splash-sub">200 niveles cooperativos · 5 temáticas llenas de trampas</p>
        </div>
        <button class="btn btn-primary splash-play-btn" data-action="enter-options">Jugar</button>
        <span class="version-badge">v${escapeHtml(updater.currentVersion)}</span>
      </div>
    </div>
  `;
}

function renderOptionsScreen(): string {
  const p1 = progress.getActiveP1();
  const p2 = progress.getActiveP2();
  const profiles = progress.getProfiles();
  const effectiveMax = Math.min(p1.unlockedLevel, p2.unlockedLevel);

  const optsFor = (selectedId: string) =>
    profiles
      .map(
        (pr) =>
          `<option value="${escapeHtml(pr.id)}" ${pr.id === selectedId ? 'selected' : ''}>${escapeHtml(pr.name)} (Nv. ${pr.unlockedLevel}/${TOTAL_LEVELS})</option>`
      )
      .join('');

  return `
    <div class="overlay-backdrop">
      <div class="menu-card">
        <div class="title-row">
          <div class="brand">
            <div class="brand-dots" aria-hidden="true">
              <span class="brand-dot p1"></span>
              <span class="brand-dot p2"></span>
            </div>
            <div>
              <h1 class="game-title">Opciones de juego</h1>
              <p class="game-subtitle">Nivel máximo compartido: <strong>${effectiveMax} / ${TOTAL_LEVELS}</strong></p>
            </div>
          </div>
          <span class="version-badge">v${escapeHtml(updater.currentVersion)}</span>
        </div>

        <div class="profiles-bar">
          <label class="profile-slot">
            <span class="profile-label p1">JUGADOR 1 (ROJO)</span>
            <select class="profile-select" id="select-profile-p1">${optsFor(p1.id)}</select>
          </label>
          <label class="profile-slot">
            <span class="profile-label p2">JUGADOR 2 (AZUL)</span>
            <select class="profile-select" id="select-profile-p2">${optsFor(p2.id)}</select>
          </label>
          <button class="btn btn-secondary" data-action="open-new-profile" style="padding:7px 10px;font-size:12px;">+ Perfil</button>
        </div>

        <div class="menu-grid">
          <button class="btn btn-primary btn-full" data-action="play-local">
            Jugar Local (Nivel ${effectiveMax})
          </button>
          <button class="btn btn-online" data-action="open-online">
            Online (Código 4 letras)
          </button>
          <button class="btn btn-nearby" data-action="open-nearby">
            Offline cercano (Nearby)
          </button>
          <button class="btn btn-levels" data-action="open-levels-from-options">
            Niveles (${TOTAL_LEVELS})
          </button>
          <button class="btn btn-secondary" data-action="check-updates" ${checkingUpdate ? 'disabled' : ''}>
            ${checkingUpdate ? 'Buscando...' : 'Buscar actualizaciones'}
          </button>
        </div>

        <div class="menu-footer">
          <div class="controls-hint">
            <span><strong style="color:#ff8a92;">P1:</strong> <span class="key-chip">W A D</span> / <span class="key-chip">Espacio</span></span>
            <span><strong style="color:#7da7ff;">P2:</strong> <span class="key-chip">← ↑ →</span></span>
          </div>
          <div style="display:flex;gap:6px;">
            <button class="btn btn-ghost" data-action="toggle-sound">${sfx.isEnabled() ? 'Sonido: ON' : 'Sonido: OFF'}</button>
            <button class="btn btn-ghost" data-action="back-splash">← Portada</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderHud(): string {
  const modeLabel =
    hudState.mode === 'host'
      ? 'P1 HOST'
      : hudState.mode === 'guest'
        ? 'P2 INVITADO'
        : 'LOCAL 2J';
  const roleClass = hudState.mode === 'guest' ? 'role-p2' : 'role-p1';
  const canAdvance = hudState.mode !== 'guest';

  return `
    <div class="hud-bar">
      <div class="hud-group">
        <button class="hamburger-btn" id="btn-hamburger" data-action="open-hamburger" title="Menú">☰</button>
        <span class="hud-pill ${roleClass}">${modeLabel}</span>
        <span class="hud-pill">${escapeHtml(hudState.levelName)}</span>
      </div>
      <div class="hud-group">
        <span class="hud-pill death">☠ ${hudState.deaths}</span>
        ${canAdvance ? `<button class="hud-btn" data-action="restart-level" title="Reiniciar">↺</button>` : ''}
      </div>
    </div>
    ${
      hudState.won
        ? `
      <div class="win-banner">
        <h2>¡NIVEL COMPLETADO!</h2>
        <p>${escapeHtml(hudState.levelName)} · Muertes: <strong>${hudState.deaths}</strong></p>
        <div class="row-actions" style="justify-content:center;">
          ${
            canAdvance
              ? `<button class="btn btn-primary" data-action="next-level">${hudState.hasNextLevel ? 'Siguiente nivel →' : 'Volver al Nivel 1'}</button>`
              : `<span class="status-banner ok">Esperando al Anfitrión...</span>`
          }
          <button class="btn btn-levels" data-action="open-levels-from-playing">Niveles</button>
        </div>
      </div>
    `
        : ''
    }
  `;
}

function renderHamburgerModal(): string {
  const isGuest = hudState.mode === 'guest';
  return `
    <div class="overlay-backdrop">
      <div class="modal-card">
        <h2>Menú de partida</h2>
        <p class="modal-text">${escapeHtml(hudState.levelName)} · Progreso común desbloqueado hasta <strong>Nivel ${getEffectiveUnlocked()}</strong></p>
        <div class="hamburger-list">
          <button class="btn btn-primary" data-action="close-modal-resume">Reanudar</button>
          <button class="btn btn-levels" data-action="open-levels-from-playing">Niveles</button>
          <button class="btn btn-secondary" data-action="restart-level-resume" ${isGuest ? 'disabled' : ''}>Reiniciar nivel</button>
          <button class="btn btn-secondary" data-action="toggle-touch">Táctil: ${touch.isEnabled() ? 'ON' : 'OFF'}</button>
          <button class="btn btn-secondary" data-action="toggle-sound">Sonido: ${sfx.isEnabled() ? 'ON' : 'OFF'}</button>
          <button class="btn btn-secondary" data-action="go-options">Opciones de juego</button>
        </div>
      </div>
    </div>
  `;
}

function renderThemesModal(from: 'options' | 'playing'): string {
  const p1 = progress.getActiveP1();
  const maxUnlocked = from === 'playing' ? getEffectiveUnlocked() : Math.min(p1.unlockedLevel, progress.getActiveP2().unlockedLevel);
  const totalDone = progress.getTotalCompleted(p1);

  const cards = THEMES.map((theme) => {
    const unlocked = maxUnlocked >= theme.startLevel;
    const doneCount = progress.getCompletedCountInRange(p1, theme.startLevel, theme.endLevel);
    return `
      <button
        class="theme-card ${unlocked ? '' : 'locked'}"
        style="--theme-accent:${theme.palette.accent};--theme-soft:${theme.palette.accentSoft};"
        data-action="select-theme"
        data-theme-id="${theme.id}"
        data-from="${from}"
      >
        <div class="theme-card-top">
          <span class="theme-card-title">${theme.icon} ${escapeHtml(theme.name)}</span>
          <span class="theme-card-range">Nv. ${theme.startLevel}–${theme.endLevel}</span>
        </div>
        <div class="theme-card-desc">${escapeHtml(theme.trapsLabel)}</div>
        <div class="theme-card-meta">
          <span>${doneCount} / 40 completados</span>
          <span>${unlocked ? 'Entrar →' : `🔒 Requiere Nv. ${theme.startLevel}`}</span>
        </div>
      </button>
    `;
  }).join('');

  return `
    <div class="overlay-backdrop">
      <div class="modal-card wide">
        <div class="title-row">
          <div>
            <h2>Niveles — Elige una temática</h2>
            <p class="modal-text">
              ${escapeHtml(p1.name)}: ${totalDone}/${TOTAL_LEVELS} completados · Desbloqueado hasta <strong>Nivel ${maxUnlocked}</strong>
              ${hudState.mode === 'host' || hudState.mode === 'guest' ? ` (con ${escapeHtml(remotePlayerName)})` : ''}
            </p>
          </div>
          <button class="btn btn-secondary" data-action="${from === 'playing' ? 'back-hamburger' : 'close-modal'}">Volver</button>
        </div>
        <div class="themes-grid">${cards}</div>
      </div>
    </div>
  `;
}

function renderLevelsGridModal(themeId: ThemeId, from: 'options' | 'playing'): string {
  const theme = getThemeMeta(themeId);
  const themeLevels = getLevelsByTheme(themeId);
  const p1 = progress.getActiveP1();
  const maxUnlocked =
    from === 'playing' ? getEffectiveUnlocked() : Math.min(p1.unlockedLevel, progress.getActiveP2().unlockedLevel);
  const isGuest = hudState.mode === 'guest';

  const boxes = themeLevels
    .map((lvl) => {
      const unlocked = progress.isLevelUnlocked(lvl.id, maxUnlocked);
      const completed = p1.completed[String(lvl.id)] === true;
      const isFrontier = unlocked && !completed && lvl.id === maxUnlocked;
      const best = p1.bestDeaths[String(lvl.id)];
      const cls = !unlocked ? 'locked' : completed ? 'done' : isFrontier ? 'current' : '';
      const sub = !unlocked ? '🔒' : completed ? `✓ ${best ?? 0}☠` : isFrontier ? 'SIGUIENTE' : '';
      return `
        <button
          class="level-box ${cls}"
          data-action="select-level-box"
          data-level-id="${lvl.id}"
          title="${escapeHtml(lvl.name)}"
          ${!unlocked || isGuest ? 'disabled' : ''}
        >
          <span>${lvl.id}</span>
          <span class="level-box-sub">${sub}</span>
        </button>
      `;
    })
    .join('');

  return `
    <div class="overlay-backdrop">
      <div class="modal-card wide">
        <div class="title-row">
          <div>
            <h2>${theme.icon} ${escapeHtml(theme.name)} (${theme.startLevel}–${theme.endLevel})</h2>
            <p class="modal-text">${escapeHtml(theme.shortDesc)}${isGuest ? ' · Solo el Anfitrión elige nivel.' : ''}</p>
          </div>
          <button class="btn btn-secondary" data-action="back-themes" data-from="${from}">← Temáticas</button>
        </div>
        <div class="levels-grid">${boxes}</div>
      </div>
    </div>
  `;
}

function renderModal(): string {
  if (!activeModal) return '';

  if (activeModal.type === 'hamburger') return renderHamburgerModal();
  if (activeModal.type === 'levels-themes') return renderThemesModal(activeModal.from);
  if (activeModal.type === 'levels-grid') return renderLevelsGridModal(activeModal.themeId, activeModal.from);

  if (activeModal.type === 'new-profile') {
    return `
      <div class="overlay-backdrop">
        <div class="modal-card">
          <h2>Nuevo perfil de jugador</h2>
          <p class="modal-text">El progreso se guarda de forma independiente para cada perfil.</p>
          <input id="new-profile-input" class="text-input" type="text" maxlength="20" placeholder="Ej. Mateo" />
          <div class="row-actions">
            <button class="btn btn-secondary" data-action="close-modal">Cancelar</button>
            <button class="btn btn-primary" data-action="submit-new-profile">Crear</button>
          </div>
        </div>
      </div>
    `;
  }

  if (activeModal.type === 'online-menu') {
    return `
      <div class="overlay-backdrop">
        <div class="modal-card">
          <h2>Multijugador Online (PeerJS)</h2>
          <p class="modal-text">Crea una sala para obtener un código corto de 4 letras o únete a la sala de tu compañero.</p>
          <div class="row-split">
            <button class="btn btn-primary" data-action="online-host">Crear sala (Host)</button>
            <button class="btn btn-online" data-action="online-join">Unirse con código</button>
          </div>
          <div class="row-actions">
            <button class="btn btn-secondary" data-action="close-modal">Volver</button>
          </div>
        </div>
      </div>
    `;
  }

  if (activeModal.type === 'online-host') {
    return `
      <div class="overlay-backdrop">
        <div class="modal-card">
          <h2>Sala Online creada</h2>
          <div class="code-display">${escapeHtml(activeModal.code)}</div>
          <div class="status-banner ${activeModal.isError ? 'error' : ''}">${escapeHtml(activeModal.status)}</div>
          <div class="row-actions">
            <button class="btn btn-secondary" data-action="close-modal-disconnect">Cancelar</button>
          </div>
        </div>
      </div>
    `;
  }

  if (activeModal.type === 'online-join') {
    return `
      <div class="overlay-backdrop">
        <div class="modal-card">
          <h2>Unirse a sala Online</h2>
          <input
            id="online-code-input"
            class="text-input code-input"
            type="text"
            maxlength="4"
            autocomplete="off"
            placeholder="ABCD"
            value="${escapeHtml(activeModal.codeInput)}"
          />
          <div class="status-banner ${activeModal.isError ? 'error' : ''}">${escapeHtml(activeModal.status)}</div>
          <div class="row-actions">
            <button class="btn btn-secondary" data-action="close-modal-disconnect">Cancelar</button>
            <button class="btn btn-online" data-action="submit-join">Entrar</button>
          </div>
        </div>
      </div>
    `;
  }

  if (activeModal.type === 'nearby') {
    const native = isNearbyNativeAvailable();
    if (!native) {
      return `
        <div class="overlay-backdrop">
          <div class="modal-card">
            <h2>Offline sin cobertura (Nearby)</h2>
            <div class="status-banner warn">${escapeHtml(activeModal.status)}</div>
            <div class="row-actions">
              <button class="btn btn-secondary" data-action="close-modal">Entendido</button>
            </div>
          </div>
        </div>
      `;
    }

    if (activeModal.sub === 'choice') {
      return `
        <div class="overlay-backdrop">
          <div class="modal-card">
            <h2>Offline sin cobertura (Nearby)</h2>
            <p class="modal-text">Conexión directa Bluetooth/Wi-Fi entre dos móviles, sin datos ni router.</p>
            <input
              id="nearby-host-name"
              class="text-input"
              type="text"
              maxlength="18"
              placeholder="Nombre visible"
              value="${escapeHtml(activeModal.hostName)}"
            />
            <div class="row-split">
              <button class="btn btn-nearby" data-action="nearby-host">Crear partida cercana</button>
              <button class="btn btn-online" data-action="nearby-discover">Unirse cercana</button>
            </div>
            <div class="status-banner">${escapeHtml(activeModal.status)}</div>
            <div class="row-actions">
              <button class="btn btn-secondary" data-action="close-modal">Volver</button>
            </div>
          </div>
        </div>
      `;
    }

    if (activeModal.sub === 'host') {
      return `
        <div class="overlay-backdrop">
          <div class="modal-card">
            <h2>Esperando jugador cercano</h2>
            <div class="status-banner ${activeModal.isError ? 'error' : 'ok'}">${escapeHtml(activeModal.status)}</div>
            <div class="row-actions">
              <button class="btn btn-secondary" data-action="close-modal-disconnect">Cancelar</button>
            </div>
          </div>
        </div>
      `;
    }

    const listHtml =
      activeModal.endpoints.length > 0
        ? activeModal.endpoints
            .map(
              (ep) =>
                `<button class="device-item" data-action="nearby-connect" data-ep-id="${escapeHtml(ep.endpointId)}">🎮 ${escapeHtml(ep.endpointName)}</button>`
            )
            .join('')
        : '<div class="modal-text">Buscando móviles ejecutando Level Devil Coop...</div>';

    return `
      <div class="overlay-backdrop">
        <div class="modal-card">
          <h2>Partidas cercanas</h2>
          <div class="device-list">${listHtml}</div>
          <div class="status-banner ${activeModal.isError ? 'error' : ''}">${escapeHtml(activeModal.status)}</div>
          <div class="row-actions">
            <button class="btn btn-secondary" data-action="close-modal-disconnect">Cancelar</button>
          </div>
        </div>
      </div>
    `;
  }

  if (activeModal.type === 'update') {
    const r = activeModal.release;
    return `
      <div class="overlay-backdrop">
        <div class="modal-card">
          <h2>Nueva versión disponible: ${escapeHtml(r.tagName)}</h2>
          <p class="modal-text">Versión instalada: <strong>v${escapeHtml(updater.currentVersion)}</strong></p>
          <div class="changelog-box">${escapeHtml(r.body)}</div>
          ${
            activeModal.downloading
              ? `
                <div class="progress-track">
                  <div class="progress-fill" style="width:${activeModal.progress}%;"></div>
                </div>
                <div class="status-banner ok">Descargando actualización: ${activeModal.progress}%</div>
              `
              : ''
          }
          ${activeModal.error ? `<div class="status-banner error">${escapeHtml(activeModal.error)}</div>` : ''}
          <div class="row-actions">
            ${
              activeModal.needsPermission
                ? `<button class="btn btn-secondary" data-action="open-install-settings">Ajustes de permisos</button>`
                : ''
            }
            ${
              activeModal.error && r.apkUrl
                ? `<button class="btn btn-secondary" data-action="open-update-browser">Abrir en navegador</button>`
                : ''
            }
            <button class="btn btn-secondary" data-action="close-modal" ${activeModal.downloading ? 'disabled' : ''}>Más tarde</button>
            <button class="btn btn-primary" data-action="download-update" ${activeModal.downloading ? 'disabled' : ''}>
              ${activeModal.downloading ? 'Descargando...' : 'Actualizar ahora'}
            </button>
          </div>
        </div>
      </div>
    `;
  }

  return '';
}

function renderUI(): void {
  const parts: string[] = [];
  if (hudState.mode === 'menu') {
    parts.push(menuScreen === 'splash' ? renderSplashScreen() : renderOptionsScreen());
  } else {
    parts.push(renderHud());
  }
  if (activeModal) {
    parts.push(renderModal());
  }
  if (toastText) {
    parts.push(`<div class="toast">${escapeHtml(toastText)}</div>`);
  }
  uiRoot.innerHTML = parts.join('');
}

uiRoot.addEventListener('click', (e) => {
  const target = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-action]');
  if (!target) return;
  sfx.unlock();
  const action = target.dataset.action;

  switch (action) {
    case 'enter-options':
      menuScreen = 'options';
      renderUI();
      break;
    case 'back-splash':
      menuScreen = 'splash';
      renderUI();
      break;
    case 'open-new-profile':
      activeModal = { type: 'new-profile' };
      renderUI();
      break;
    case 'submit-new-profile': {
      const inp = document.getElementById('new-profile-input') as HTMLInputElement | null;
      const created = progress.createProfile(inp?.value ?? '');
      progress.setActiveP1(created.id);
      activeModal = null;
      showToast(`Perfil creado: ${created.name}`);
      break;
    }
    case 'play-local': {
      stopActiveTransports();
      activeModal = null;
      const startLvl = Math.min(progress.getActiveP1().unlockedLevel, progress.getActiveP2().unlockedLevel);
      session.startLocal(startLvl);
      break;
    }
    case 'open-hamburger':
      session.setPaused(true);
      activeModal = { type: 'hamburger' };
      renderUI();
      break;
    case 'back-hamburger':
      session.setPaused(true);
      activeModal = { type: 'hamburger' };
      renderUI();
      break;
    case 'close-modal-resume':
      activeModal = null;
      session.setPaused(false);
      renderUI();
      break;
    case 'open-levels-from-options':
      activeModal = { type: 'levels-themes', from: 'options' };
      renderUI();
      break;
    case 'open-levels-from-playing':
      session.setPaused(true);
      activeModal = { type: 'levels-themes', from: 'playing' };
      renderUI();
      break;
    case 'back-themes': {
      const from = (target.dataset.from as 'options' | 'playing') || 'options';
      activeModal = { type: 'levels-themes', from };
      renderUI();
      break;
    }
    case 'select-theme': {
      const themeId = target.dataset.themeId as ThemeId;
      const from = (target.dataset.from as 'options' | 'playing') || 'options';
      activeModal = { type: 'levels-grid', themeId, from };
      renderUI();
      break;
    }
    case 'select-level-box': {
      const levelId = Number.parseInt(target.dataset.levelId ?? '1', 10);
      const maxUnlocked =
        hudState.mode === 'menu'
          ? Math.min(progress.getActiveP1().unlockedLevel, progress.getActiveP2().unlockedLevel)
          : getEffectiveUnlocked();
      if (!progress.isLevelUnlocked(levelId, maxUnlocked)) {
        showToast('Completa el nivel anterior para desbloquear este.');
        return;
      }
      activeModal = null;
      if (hudState.mode === 'menu') {
        session.startLocal(levelId);
      } else {
        session.selectLevel(levelId);
      }
      break;
    }
    case 'open-online':
      activeModal = { type: 'online-menu' };
      renderUI();
      break;
    case 'online-host':
      openOnlineHost();
      break;
    case 'online-join':
      openOnlineJoin();
      break;
    case 'submit-join': {
      const input = document.getElementById('online-code-input') as HTMLInputElement | null;
      connectOnlineJoin(input?.value ?? '');
      break;
    }
    case 'open-nearby':
      openNearbyModal();
      break;
    case 'nearby-host': {
      const nameInput = document.getElementById('nearby-host-name') as HTMLInputElement | null;
      startNearbyHost(nameInput?.value ?? progress.getActiveP1().name);
      break;
    }
    case 'nearby-discover':
      startNearbyDiscover();
      break;
    case 'nearby-connect': {
      const epId = target.dataset.epId;
      if (epId && nearbyTransport) {
        void nearbyTransport.connectTo(epId, progress.getActiveP1().name);
      }
      break;
    }
    case 'check-updates':
      void runUpdateCheck(false);
      break;
    case 'download-update':
      if (activeModal?.type === 'update') {
        void triggerUpdateDownload(activeModal.release);
      }
      break;
    case 'open-install-settings':
      void updater.openInstallPermissionSettings();
      break;
    case 'open-update-browser':
      if (activeModal?.type === 'update') {
        void updater.openFallbackUrl(activeModal.release.apkUrl ?? activeModal.release.htmlUrl);
      }
      break;
    case 'close-modal':
      activeModal = null;
      renderUI();
      break;
    case 'close-modal-disconnect':
      stopActiveTransports();
      activeModal = null;
      renderUI();
      break;
    case 'go-options':
      stopActiveTransports();
      activeModal = null;
      menuScreen = 'options';
      session.returnToMenu(progress.getActiveP1().unlockedLevel);
      renderUI();
      break;
    case 'restart-level':
      session.restartLevel();
      break;
    case 'restart-level-resume':
      activeModal = null;
      session.restartLevel();
      renderUI();
      break;
    case 'next-level':
      session.nextLevel();
      break;
    case 'toggle-touch':
      touch.setEnabled(!touch.isEnabled());
      renderUI();
      break;
    case 'toggle-sound':
      sfx.setEnabled(!sfx.isEnabled());
      renderUI();
      break;
  }
});

uiRoot.addEventListener('change', (e) => {
  const target = e.target as HTMLSelectElement | null;
  if (!target) return;
  if (target.id === 'select-profile-p1') {
    progress.setActiveP1(target.value);
    renderUI();
  } else if (target.id === 'select-profile-p2') {
    progress.setActiveP2(target.value);
    renderUI();
  }
});

uiRoot.addEventListener('keydown', (e) => {
  const target = e.target as HTMLElement | null;
  if (e.key === 'Enter' && target?.id === 'online-code-input') {
    connectOnlineJoin((target as HTMLInputElement).value);
  } else if (e.key === 'Enter' && target?.id === 'new-profile-input') {
    const created = progress.createProfile((target as HTMLInputElement).value);
    progress.setActiveP1(created.id);
    activeModal = null;
    showToast(`Perfil creado: ${created.name}`);
  }
});

function handleResize(): void {
  const { width, height } = renderer.resize();
  touch.setViewport(width, height);
}

window.addEventListener('resize', handleResize);
handleResize();
keyboard.attach();
touch.attach();
session.returnToMenu(progress.getActiveP1().unlockedLevel);
renderUI();
session.startLoop();

// Comprobación silenciosa de actualización al arrancar (timeout 4s, no bloquea el botón Jugar)
void runUpdateCheck(true);
