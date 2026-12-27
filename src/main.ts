import './style.css';
import { Capacitor } from '@capacitor/core';
import { SoundFX } from './audio/SoundFX.ts';
import { APP_CONFIG } from './config.ts';
import { Renderer } from './engine/Renderer.ts';
import { GameSession, type SessionMode } from './game/GameSession.ts';
import { KeyboardControls } from './input/KeyboardControls.ts';
import { TouchControls } from './input/TouchControls.ts';
import { LEVELS } from './levels/index.ts';
import { NearbyTransport, isNearbyNativeAvailable, type NearbyEndpoint } from './net/NearbyTransport.ts';
import { PeerJSTransport } from './net/PeerJSTransport.ts';
import { GitHubUpdater, type ReleaseInfo } from './updater/GitHubUpdater.ts';

type ActiveModal =
  | null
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

// Activar controles táctiles automáticamente en móvil/tablet/Android nativo
const isTouchDevice =
  Capacitor.isNativePlatform() ||
  window.matchMedia?.('(pointer: coarse)').matches ||
  navigator.maxTouchPoints > 0;
touch.setEnabled(isTouchDevice);

let activeModal: ActiveModal = null;
let peerTransport: PeerJSTransport | null = null;
let nearbyTransport: NearbyTransport | null = null;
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

const session = new GameSession(renderer, keyboard, touch, sfx, {
  onHudUpdate: (info) => {
    hudState = info;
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
      session.startHost(pt, hudState.levelId);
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
      session.returnToMenu();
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
      session.startGuest(pt);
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
      session.returnToMenu();
      stopActiveTransports();
      renderUI();
    }
  });

  pt.join(rawCode);
}

function openNearbyModal(): void {
  stopActiveTransports();
  if (!isNearbyNativeAvailable()) {
    activeModal = {
      type: 'nearby',
      sub: 'choice',
      hostName: 'Anfitrión',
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
    hostName: 'Anfitrión',
    status: 'Activa Bluetooth y Wi-Fi en ambos móviles (sin Internet necesario).',
    endpoints: [],
  };
  renderUI();
}

function startNearbyHost(hostName: string): void {
  stopActiveTransports();
  const nt = new NearbyTransport();
  nearbyTransport = nt;
  const cleanName = hostName.trim() || 'Anfitrión';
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
      session.startHost(nt, hudState.levelId);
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
      session.returnToMenu();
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
    hostName: 'Jugador 2',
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
      session.startGuest(nt);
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
      session.returnToMenu();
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
    (progress) => {
      if (activeModal?.type === 'update') {
        activeModal = { ...activeModal, progress };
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

function renderHud(): string {
  const modeLabel =
    hudState.mode === 'host'
      ? 'P1 HOST'
      : hudState.mode === 'guest'
        ? 'P2 INVITADO'
        : 'LOCAL 2J';
  const roleClass = hudState.mode === 'guest' ? 'role-p2' : 'role-p1';
  const canControlLevel = hudState.mode !== 'guest';

  const levelOptions = LEVELS.map(
    (l) => `<option value="${l.id}" ${l.id === hudState.levelId ? 'selected' : ''}>${escapeHtml(l.name)}</option>`
  ).join('');

  return `
    <div class="hud-bar">
      <div class="hud-group">
        <button class="hud-btn" data-action="go-menu" title="Menú principal">Menú</button>
        <span class="hud-pill ${roleClass}">${modeLabel}</span>
        ${
          canControlLevel
            ? `<select class="hud-select" id="hud-level-select" aria-label="Nivel">${levelOptions}</select>`
            : `<span class="hud-pill">${escapeHtml(hudState.levelName)}</span>`
        }
      </div>
      <div class="hud-group">
        <span class="hud-pill death">☠ ${hudState.deaths}</span>
        ${canControlLevel ? `<button class="hud-btn" data-action="restart-level">↺</button>` : ''}
        <button class="hud-btn ${touch.isEnabled() ? 'active' : ''}" data-action="toggle-touch">Táctil</button>
        <button class="hud-btn ${sfx.isEnabled() ? 'active' : ''}" data-action="toggle-sound">${sfx.isEnabled() ? '🔊' : '🔇'}</button>
      </div>
    </div>
    ${
      hudState.won
        ? `
      <div class="win-banner">
        <h2>¡NIVEL COMPLETADO!</h2>
        <p>${escapeHtml(hudState.levelName)} · Muertes compartidas: <strong>${hudState.deaths}</strong></p>
        <div class="row-actions" style="justify-content:center;">
          ${
            canControlLevel
              ? `<button class="btn btn-primary" data-action="next-level">${hudState.hasNextLevel ? 'Siguiente nivel →' : 'Volver al Nivel 1'}</button>`
              : `<span class="status-banner ok">Esperando al Anfitrión...</span>`
          }
          <button class="btn btn-secondary" data-action="go-menu">Menú</button>
        </div>
      </div>
    `
        : ''
    }
  `;
}

function renderMainMenu(): string {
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
              <h1 class="game-title">${escapeHtml(APP_CONFIG.appName)}</h1>
              <p class="game-subtitle">Cooperativo 2 jugadores · trampas, cabeza y reflejos</p>
            </div>
          </div>
          <span class="version-badge">v${escapeHtml(updater.currentVersion)}</span>
        </div>

        <div class="menu-grid">
          <button class="btn btn-primary btn-full" data-action="play-local">
            Jugar Local (2J Teclado)
          </button>
          <button class="btn btn-online" data-action="open-online">
            Online (Código 4 letras)
          </button>
          <button class="btn btn-nearby" data-action="open-nearby">
            Offline cercano (Nearby)
          </button>
          <button class="btn btn-secondary btn-full" data-action="check-updates" ${checkingUpdate ? 'disabled' : ''}>
            ${checkingUpdate ? 'Buscando actualizaciones...' : 'Buscar actualizaciones'}
          </button>
        </div>

        <div class="menu-footer">
          <div class="controls-hint">
            <span><strong style="color:#ff8a92;">P1:</strong> <span class="key-chip">W A D</span> / <span class="key-chip">Espacio</span></span>
            <span><strong style="color:#7da7ff;">P2:</strong> <span class="key-chip">← ↑ →</span></span>
          </div>
          <button class="btn btn-ghost" data-action="toggle-sound">${sfx.isEnabled() ? 'Sonido: ON' : 'Sonido: OFF'}</button>
        </div>
      </div>
    </div>
  `;
}

function renderModal(): string {
  if (!activeModal) return '';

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
          ${
            activeModal.error
              ? `<div class="status-banner error">${escapeHtml(activeModal.error)}</div>`
              : ''
          }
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
    parts.push(renderMainMenu());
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
    case 'play-local':
      stopActiveTransports();
      activeModal = null;
      session.startLocal(1);
      break;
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
      startNearbyHost(nameInput?.value ?? 'Anfitrión');
      break;
    }
    case 'nearby-discover':
      startNearbyDiscover();
      break;
    case 'nearby-connect': {
      const epId = target.dataset.epId;
      if (epId && nearbyTransport) {
        void nearbyTransport.connectTo(epId, 'Jugador 2');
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
    case 'go-menu':
      stopActiveTransports();
      activeModal = null;
      session.returnToMenu();
      break;
    case 'restart-level':
      session.restartLevel();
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
  if (target && target.id === 'hud-level-select') {
    const levelId = Number.parseInt(target.value, 10);
    if (Number.isFinite(levelId)) {
      session.selectLevel(levelId);
    }
  }
});

uiRoot.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.target as HTMLElement | null)?.id === 'online-code-input') {
    const input = e.target as HTMLInputElement;
    connectOnlineJoin(input.value);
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
renderUI();
session.startLoop();

// Comprobación silenciosa de actualización al arrancar (timeout 4s, no bloquea el menú)
void runUpdateCheck(true);
