import './style.css';
import { Capacitor } from '@capacitor/core';
import { Haptics } from './audio/Haptics.ts';
import { SoundFX } from './audio/SoundFX.ts';
import { APP_CONFIG } from './config.ts';
import {
  applyEditorTool,
  createBlankEditorState,
  editorStateToLevel,
  type EditorState,
  type EditorTool,
} from './editor/LevelEditor.ts';
import { Renderer } from './engine/Renderer.ts';
import { GameSession, type SessionMode } from './game/GameSession.ts';
import { KeyboardControls } from './input/KeyboardControls.ts';
import { TouchControls } from './input/TouchControls.ts';
import { LEVELS, TOTAL_LEVELS, getLevelsByTheme, getParSeconds } from './levels/index.ts';
import { GRID_COLS, GRID_ROWS } from './levels/LevelSchema.ts';
import { THEMES, getThemeMeta, type ThemeId } from './levels/Themes.ts';
import type { GameTransport, LinkRoute, PingKind } from './net/GameTransport.ts';
import { NearbyTransport, isNearbyNativeAvailable, type NearbyEndpoint } from './net/NearbyTransport.ts';
import { PeerJSTransport, type PeerRoom } from './net/PeerJSTransport.ts';
import { Reconnector } from './net/Reconnector.ts';
import { ProgressStore, type PlayerProfile } from './storage/ProgressStore.ts';
import { GitHubUpdater, type ReleaseInfo } from './updater/GitHubUpdater.ts';
import { compareSemVer } from './updater/SemVer.ts';

type MenuScreen = 'name' | 'splash' | 'options';

type ActiveModal =
  | null
  | { type: 'hamburger' }
  | { type: 'levels-themes'; from: 'options' | 'playing' }
  | { type: 'levels-grid'; themeId: ThemeId; from: 'options' | 'playing' }
  | { type: 'profile' }
  | { type: 'new-profile' }
  | { type: 'backup'; json: string; status?: string; isError?: boolean }
  | { type: 'editor' }
  | { type: 'reconnecting'; secondsLeft: number; detail: string }
  | { type: 'version'; remote: string | null }
  | { type: 'stats'; from: 'options' | 'playing' }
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
      connecting?: boolean;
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
const haptics = new Haptics();
const renderer = new Renderer(canvas);
const keyboard = new KeyboardControls(() => sfx.unlock());
const touch = new TouchControls(canvas, () => sfx.unlock());
const updater = new GitHubUpdater();
const progress = new ProgressStore(TOTAL_LEVELS);

const isNativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
const isTouchDevice =
  Capacitor.isNativePlatform() ||
  window.matchMedia?.('(pointer: coarse)').matches ||
  navigator.maxTouchPoints > 0;
touch.setEnabled(isTouchDevice);

let menuScreen: MenuScreen = progress.needsName() ? 'name' : 'splash';
/** Lo escrito en el campo de nombre: la interfaz se redibuja entera y se perdería. */
let nameDraft = '';
let nameError: string | null = null;
let activeModal: ActiveModal = null;
let peerTransport: PeerJSTransport | null = null;
let nearbyTransport: NearbyTransport | null = null;
let remotePlayerName = 'Compañero';
let remoteUnlockedLevel = TOTAL_LEVELS;
let initialProgressSynced = false;
let versionChecked = false;
type NetMeta =
  | { kind: 'peerjs'; role: 'host' | 'guest'; room: PeerRoom }
  | { kind: 'nearby'; role: 'host' | 'guest'; hostName: string };
let lastNetMeta: NetMeta | null = null;
let lastWin: { levelId: number; timeS?: number } | null = null;

let editorState: EditorState = createBlankEditorState();
let toastText: string | null = null;
let toastTimer: number | null = null;
let checkingUpdate = false;
/** Versión nueva por ofrecer: espera a que el jugador esté en el menú sin nada abierto. */
let pendingUpdate: ReleaseInfo | null = null;
let keyboardSeen = false;

let hudState = {
  mode: 'menu' as SessionMode,
  levelId: 1,
  levelName: LEVELS[0].name,
  deaths: 0,
  won: false,
  hasNextLevel: true,
  remotePaused: false,
  waitingLink: false,
  customLevel: false,
};

function getEffectiveUnlocked(): number {
  if (hudState.mode === 'host' || hudState.mode === 'guest') {
    return Math.min(progress.getActiveP1().unlockedLevel, remoteUnlockedLevel);
  }
  return progress.getActiveP1().unlockedLevel;
}

const session = new GameSession(renderer, keyboard, touch, sfx, haptics, {
  onHudUpdate: (info) => {
    hudState = info;
    renderUI();
  },
  onLevelWin: (levelId, deaths, mode, timeS) => {
    lastWin = { levelId, timeS };
    progress.recordLevelCompletion(progress.getActiveP1().id, levelId, deaths, timeS);
    if (mode === 'host' || mode === 'guest') {
      session.sendProgress(progress.getActiveP1().unlockedLevel, progress.getActiveP1().name);
    }
    renderUI();
  },
  onPlayed: (levelId, timeS, deaths) => {
    progress.recordPlayed(progress.getActiveP1().id, levelId, timeS, deaths);
  },
  onRemoteLeft: () => leaveGame(`${remotePlayerName} ha salido de la partida.`),
  onLinkSilent: () => startReconnectWindow('No llega señal del otro móvil.'),
  onRemoteVersion: (remote) => {
    if (versionChecked) return;
    versionChecked = true;
    if (remote === APP_CONFIG.appVersion) return;
    session.setPaused(true);
    activeModal = { type: 'version', remote };
    renderUI();
  },
  onRemoteProgress: (unlockedLevel, playerName) => {
    remoteUnlockedLevel = Math.max(1, unlockedLevel);
    remotePlayerName = playerName || 'Compañero';
    if (session.getMode() === 'host') {
      const commonLevel = getEffectiveUnlocked();
      if (!initialProgressSynced) {
        initialProgressSynced = true;
        session.selectLevel(commonLevel);
        showToast(`${remotePlayerName} unido · Empezando en Nivel común ${commonLevel}`);
      } else if (session.getLevelId() > commonLevel) {
        session.selectLevel(commonLevel);
      }
      // Cambiar de nivel reanuda la partida, y aquí no lo ha pedido el jugador
      if (activeModal?.type === 'hamburger') session.setPaused(true);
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

/** Los avisos de Google Nearby y PeerJS llegan en inglés y con códigos. */
function friendlyNetError(detail: string | undefined, fallback: string): string {
  if (!detail) return fallback;
  if (/LOCATION/i.test(detail)) return 'Activa la ubicación del móvil: Android la exige para buscar móviles cercanos.';
  if (/BLUETOOTH|RADIO/i.test(detail)) return 'Activa Bluetooth y Wi-Fi en los dos móviles y vuelve a intentarlo.';
  if (/ENDPOINT|código \d+|\b80\d\d\b/i.test(detail)) return 'No se pudo conectar con el otro móvil. Acercadlos y vuelve a intentarlo.';
  if (/server|network|socket|servidor/i.test(detail)) return 'No hay conexión con el servidor de salas. Comprueba Internet y vuelve a intentarlo.';
  return detail;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const RECONNECT_WINDOW_S = 120;

const reconnector = new Reconnector({
  windowMs: RECONNECT_WINDOW_S * 1000,
  retryMs: 1500,
  attempt: attemptReconnect,
  onTick: (secondsLeft) => {
    if (activeModal?.type !== 'reconnecting') return;
    activeModal = { ...activeModal, secondsLeft };
    renderUI();
  },
  onGiveUp: () => leaveGame('No se ha podido recuperar la conexión.'),
});

function stopActiveTransports(): void {
  reconnector.stop();
  lastNetMeta = null;
  initialProgressSynced = false;
  versionChecked = false;
  const farewell = session.farewell();
  peerTransport?.disconnect(farewell);
  peerTransport = null;
  nearbyTransport?.disconnect(farewell);
  nearbyTransport = null;
  remoteUnlockedLevel = TOTAL_LEVELS;
}

function leaveGame(message: string): void {
  stopActiveTransports();
  activeModal = null;
  menuScreen = 'options';
  session.returnToMenu(progress.getActiveP1().unlockedLevel);
  showToast(message, 4000);
}

function isPlayingOnline(): boolean {
  return session.getMode() === 'host' || session.getMode() === 'guest';
}

/** Con el canal abierto: empieza la partida o, si ya había una, la retoma donde estaba. */
function enterNetGame(transport: GameTransport, meta: NetMeta, greeting: string): void {
  const resuming = isPlayingOnline();
  reconnector.stop();
  activeModal = null;
  lastNetMeta = meta;
  const p1 = progress.getActiveP1();
  const me = { unlockedLevel: p1.unlockedLevel, playerName: p1.name };
  if (resuming) {
    if (meta.role === 'host') session.reattachHost(transport, me);
    else session.reattachGuest(transport, me);
  } else if (meta.role === 'host') {
    remoteUnlockedLevel = p1.unlockedLevel;
    session.startHost(transport, p1.unlockedLevel, me);
  } else {
    session.startGuest(transport, me);
  }
  // La conexión puede volver con la app en segundo plano: el otro no debe jugar contra nadie
  if (document.hidden) pauseInBackground();
  showToast(resuming ? '¡Compañero reconectado!' : greeting);
}

function pauseInBackground(): void {
  if (activeModal || session.getMode() === 'menu') return;
  // Con el nivel ganado no pasa nada hasta que alguien sigue, y al Invitado le hace seguir el Anfitrión
  if (hudState.won && hudState.mode !== 'guest') return;
  session.setPaused(true);
  activeModal = { type: 'hamburger' };
  renderUI();
}

function startReconnectWindow(detail: string): void {
  if (reconnector.active || !lastNetMeta || !isPlayingOnline()) return;
  session.detach();
  activeModal = { type: 'reconnecting', secondsLeft: RECONNECT_WINDOW_S, detail };
  renderUI();
  reconnector.start();
}

function attemptReconnect(): void {
  const meta = lastNetMeta;
  if (!meta) return;

  if (meta.kind === 'peerjs') {
    peerTransport?.disconnect();
    const pt = new PeerJSTransport();
    peerTransport = pt;
    pt.onStateChange((state, detail) => {
      if (state === 'connected') enterNetGame(pt, meta, '');
      else if (state === 'error') reconnector.attemptFailed();
      else if (state === 'disconnected') startReconnectWindow(detail || 'Se perdió la conexión.');
    });
    if (meta.role === 'host') pt.host(meta.room);
    else pt.join(meta.room.code, true);
    return;
  }

  nearbyTransport?.disconnect();
  const nt = new NearbyTransport();
  nearbyTransport = nt;
  nt.onStateChange((state, detail) => {
    if (state === 'connected') enterNetGame(nt, meta, '');
    else if (state === 'error') reconnector.attemptFailed();
    else if (state === 'disconnected') startReconnectWindow(detail || 'Se perdió la conexión cercana.');
  });
  if (meta.role === 'host') void nt.host(meta.hostName);
  else void nt.rejoin(meta.hostName, progress.getActiveP1().name);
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
      enterNetGame(pt, { kind: 'peerjs', role: 'host', room: pt.getRoom() }, `Jugador 2 conectado (sala ${pt.getRoomCode()})`);
    } else if (state === 'error') {
      activeModal = {
        type: 'online-host',
        code: pt.getRoomCode() || '----',
        status: friendlyNetError(detail, 'Error de conexión.'),
        isError: true,
      };
      renderUI();
    } else if (state === 'disconnected') {
      startReconnectWindow(detail || 'Se desconectó el Jugador 2.');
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
      enterNetGame(pt, { kind: 'peerjs', role: 'guest', room: pt.getRoom() }, `Conectado a sala ${pt.getRoomCode()}`);
    } else if (state === 'error') {
      activeModal = {
        type: 'online-join',
        codeInput: rawCode.toUpperCase().slice(0, 4),
        status: friendlyNetError(detail, 'No se pudo conectar.'),
        isError: true,
      };
      renderUI();
    } else if (state === 'disconnected') {
      startReconnectWindow(detail || 'El Anfitrión cerró la sala.');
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
        'Este modo solo funciona en la app instalada en Android. En el navegador usa Online o Local.',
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
    if (state === 'error' && isPlayingOnline()) return; // Un corte real llega como 'disconnected'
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
      enterNetGame(nt, { kind: 'nearby', role: 'host', hostName: cleanName }, `Conectado sin cobertura con ${detail || 'Jugador 2'}`);
    } else if (state === 'error') {
      activeModal = {
        type: 'nearby',
        sub: 'host',
        hostName: cleanName,
        status: friendlyNetError(detail, 'Error al crear la partida cercana.'),
        isError: true,
        endpoints: [],
      };
      renderUI();
    } else if (state === 'disconnected') {
      startReconnectWindow(detail || 'Conexión cercana perdida.');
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
      if (activeModal.connecting) return;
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
      enterNetGame(nt, { kind: 'nearby', role: 'guest', hostName: detail || '' }, `Conectado sin cobertura con ${detail || 'Anfitrión'}`);
    } else if (state === 'error') {
      if (activeModal?.type === 'nearby') {
        activeModal = {
          ...activeModal,
          status: friendlyNetError(detail, 'Error buscando dispositivos.'),
          isError: true,
          connecting: false,
        };
        renderUI();
      }
    } else if (state === 'disconnected') {
      startReconnectWindow(detail || 'Conexión cercana perdida.');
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
    pendingUpdate = res.release;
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
          <p class="splash-sub">200 niveles cooperativos · 5 temáticas</p>
        </div>
        <button class="btn btn-primary splash-play-btn" data-action="enter-options">Jugar</button>
        <span class="version-badge">v${escapeHtml(updater.currentVersion)}</span>
      </div>
    </div>
  `;
}

const NAME_INPUT_ID = 'player-name-input';

function renderNameField(placeholder: string): string {
  return `
    <input id="${NAME_INPUT_ID}" class="text-input" type="text" maxlength="20" autocomplete="off" enterkeyhint="done" aria-label="Nombre del jugador" placeholder="${placeholder}" value="${escapeHtml(nameDraft)}" />
    ${nameError ? `<div class="status-banner error">${escapeHtml(nameError)}</div>` : ''}
  `;
}

function renderNameScreen(): string {
  const { unlockedLevel } = progress.getActiveP1();
  return `
    <div class="overlay-backdrop name-screen">
      <div class="modal-card">
        <h2>¿Cómo te llamas?</h2>
        <p class="modal-text">Es el nombre que verá tu compañero. Podrás cambiarlo en Opciones → Perfil.${
          unlockedLevel > 1 ? ` Tu progreso se conserva (nivel ${unlockedLevel}).` : ''
        }</p>
        ${renderNameField('Tu nombre')}
        <div class="row-actions">
          <button class="btn btn-primary" data-action="submit-name">Empezar</button>
        </div>
      </div>
    </div>
  `;
}

function renderProfileModal(): string {
  const p1 = progress.getActiveP1();
  const profiles = progress.getProfiles();
  const switcher = `
    <label class="profile-slot">
      <span class="profile-label">Cambiar a otro perfil de este dispositivo</span>
      <select class="profile-select" id="select-profile">
        ${profiles
          .map(
            (pr) =>
              `<option value="${escapeHtml(pr.id)}" ${pr.id === p1.id ? 'selected' : ''}>${escapeHtml(pr.name)} (Nv. ${pr.unlockedLevel}/${TOTAL_LEVELS})</option>`
          )
          .join('')}
      </select>
    </label>
  `;
  return `
    <div class="overlay-backdrop name-screen">
      <div class="modal-card">
        <h2>Perfil</h2>
        <p class="modal-text">Tu nombre, el que ve tu compañero al jugar juntos:</p>
        ${renderNameField('Tu nombre')}
        <div class="row-actions">
          <button class="btn btn-secondary" data-back data-action="close-modal">Volver</button>
          <button class="btn btn-primary" data-action="submit-name">Guardar</button>
        </div>
        ${profiles.length > 1 ? switcher : ''}
        <div class="row-actions">
          <button class="btn btn-ghost" data-action="open-new-profile">Nuevo perfil</button>
          <button class="btn btn-ghost" data-action="open-backup">Copia de seguridad</button>
        </div>
      </div>
    </div>
  `;
}

function openProfile(): void {
  nameDraft = progress.getActiveP1().name;
  nameError = null;
  activeModal = { type: 'profile' };
  renderUI();
}

/** Vale para las tres pantallas con campo de nombre: primer arranque, Perfil y Nuevo perfil. */
function submitName(): void {
  nameDraft = (document.getElementById(NAME_INPUT_ID) as HTMLInputElement | null)?.value ?? nameDraft;
  if (!nameDraft.trim()) {
    nameError = 'Escribe un nombre para continuar.';
    renderUI();
    return;
  }
  nameError = null;
  if (activeModal?.type === 'new-profile') {
    progress.setActiveP1(progress.createProfile(nameDraft).id);
    activeModal = null;
    showToast(`Perfil creado: ${progress.getActiveP1().name}`);
    return;
  }
  progress.setPlayerName(nameDraft);
  const firstTime = menuScreen === 'name';
  if (firstTime) menuScreen = 'splash';
  activeModal = null;
  showToast(firstTime ? `¡Hola, ${progress.getActiveP1().name}!` : 'Nombre guardado');
  if (firstTime) void runUpdateCheck(true);
}

function renderOptionsScreen(): string {
  const p1 = progress.getActiveP1();
  // En un móvil, el segundo jugador del modo local necesita un teclado: lo normal es conectar dos
  const playLocal = `
    <button class="btn ${isTouchDevice ? 'btn-secondary' : 'btn-primary'} btn-full" data-action="play-local">
      ${isTouchDevice ? 'Local, J2 con teclado' : 'Jugar Local'} (Nivel ${p1.unlockedLevel})
    </button>`;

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
              <p class="game-subtitle">${escapeHtml(p1.name)} · <strong>Nivel ${p1.unlockedLevel} / ${TOTAL_LEVELS}</strong></p>
            </div>
          </div>
          <span class="version-badge">v${escapeHtml(updater.currentVersion)}</span>
        </div>

        <div class="menu-grid">
          ${isTouchDevice ? '' : playLocal}
          <button class="btn btn-online" data-action="open-online">
            Online (con código)
          </button>
          <button class="btn btn-nearby" data-action="open-nearby">
            Sin Internet (cerca)
          </button>
          ${isTouchDevice ? playLocal : ''}
          <button class="btn btn-levels" data-action="open-levels-from-options">
            Niveles (${TOTAL_LEVELS})
          </button>
          <button class="btn btn-secondary" data-action="open-profile">Perfil</button>
          <button class="btn btn-secondary btn-full" data-action="check-updates" ${checkingUpdate ? 'disabled' : ''}>
            ${checkingUpdate ? 'Buscando...' : 'Buscar actualizaciones'}
          </button>
        </div>

        <div class="menu-footer">
          <div class="controls-hint">
            <span><strong style="color:#ff8a92;">P1:</strong> <span class="key-chip">W A D</span> / <span class="key-chip">Espacio</span></span>
            <span><strong style="color:#7da7ff;">P2:</strong> <span class="key-chip">← ↑ →</span></span>
            <span>Pings: <span class="key-chip">1</span> <span class="key-chip">2</span> <span class="key-chip">3</span></span>
          </div>
          <div style="display:flex;gap:6px;">
            ${!isNativeAndroid ? `<button class="btn btn-ghost" data-action="open-editor">Editor PC</button>` : ''}
            <button class="btn btn-ghost" data-action="toggle-sound">${sfx.isEnabled() ? 'Sonido: ON' : 'Sonido: OFF'}</button>
            <button class="btn btn-ghost" data-back data-action="back-splash">← Portada</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderStars(profile: PlayerProfile, levelId: number): string {
  const st = progress.getStars(profile, levelId, getParSeconds(levelId));
  const star = (on: boolean, label: string) => `<span class="star ${on ? 'on' : ''}" title="${label}">★</span>`;
  return `<span class="stars">${star(st.completed, 'Superado')}${star(st.noDeaths, 'Sin morir')}${star(st.fast, 'Rápido')}</span>`;
}

function countStars(profile: PlayerProfile, fromLevel: number, toLevel: number): number {
  let n = 0;
  for (let id = fromLevel; id <= toLevel; id++) {
    const st = progress.getStars(profile, id, getParSeconds(id));
    n += Number(st.completed) + Number(st.noDeaths) + Number(st.fast);
  }
  return n;
}

function formatSeconds(s: number): string {
  return `${s.toFixed(1).replace('.', ',')} s`;
}

function formatDuration(s: number): string {
  const total = Math.round(s);
  return total < 60 ? `${total} s` : `${Math.floor(total / 60)} min ${total % 60} s`;
}

/** Las tres estrellas del nivel, con lo que falta por conseguir a la vista. */
function renderWinStars(): string {
  const levelId = hudState.levelId;
  const par = getParSeconds(levelId);
  const st = progress.getStars(progress.getActiveP1(), levelId, par);
  const time = lastWin?.levelId === levelId && lastWin.timeS !== undefined ? formatSeconds(lastWin.timeS) : null;
  const goal = (on: boolean, label: string) =>
    `<span class="star-goal ${on ? 'on' : ''}"><span class="star ${on ? 'on' : ''}">★</span>${label}</span>`;
  return `
    <div class="star-goals">
      ${goal(st.completed, 'Superado')}
      ${goal(st.noDeaths, 'Sin morir')}
      ${goal(st.fast, `En ${par} s${time ? ` (ahora ${time})` : ''}`)}
    </div>
  `;
}

function getStatsRows(profile: PlayerProfile): Array<{ id: number; deaths: number; timeS: number; wins: number }> {
  return Object.entries(profile.stats)
    .map(([id, st]) => ({ id: Number(id), ...st }))
    .sort((a, b) => a.id - b.id);
}

function statsAsText(profile: PlayerProfile): string {
  const lines = getStatsRows(profile).map((r) => {
    const best = profile.bestTimeS[String(r.id)];
    const record = best === undefined ? '' : `, mejor tiempo ${formatSeconds(best)} (objetivo ${getParSeconds(r.id)} s)`;
    return `Nivel ${r.id}: ${r.deaths} muertes, ${formatDuration(r.timeS)}, superado ${r.wins} veces${record}`;
  });
  return [`Level Devil Coop v${APP_CONFIG.appVersion} · ${profile.name}`, ...lines].join('\n');
}

function renderStatsModal(from: 'options' | 'playing'): string {
  const p1 = progress.getActiveP1();
  const rows = getStatsRows(p1);
  const deaths = rows.reduce((n, r) => n + r.deaths, 0);
  const timeS = rows.reduce((n, r) => n + r.timeS, 0);
  const table = rows
    .map((r) => {
      const best = p1.bestTimeS[String(r.id)];
      return `
        <tr>
          <td>${r.id}</td>
          <td>${renderStars(p1, r.id)}</td>
          <td>${r.deaths}</td>
          <td>${formatDuration(r.timeS)}</td>
          <td>${r.wins}</td>
          <td>${best === undefined ? '—' : formatSeconds(best)} / ${getParSeconds(r.id)} s</td>
        </tr>
      `;
    })
    .join('');
  return `
    <div class="overlay-backdrop">
      <div class="modal-card wide">
        <div class="title-row">
          <div>
            <h2>Estadísticas de ${escapeHtml(p1.name)}</h2>
            <p class="modal-text">Muertes: ${deaths} · Tiempo de juego: ${formatDuration(timeS)}. Se guardan solo en este móvil.</p>
          </div>
          <div style="display:flex;gap:6px;">
            ${rows.length > 0 ? `<button class="btn btn-primary" data-action="stats-copy">Copiar</button>` : ''}
            <button class="btn btn-secondary" data-back data-action="back-themes" data-from="${from}">Volver</button>
          </div>
        </div>
        ${
          rows.length > 0
            ? `<div class="stats-scroll"><table class="stats-table">
                <thead><tr><th>Nivel</th><th>Estrellas</th><th>Muertes</th><th>Tiempo total</th><th>Superado</th><th>Mejor / objetivo</th></tr></thead>
                <tbody>${table}</tbody>
              </table></div>`
            : '<p class="modal-text">Todavía no hay datos: se apuntan solos al jugar.</p>'
        }
      </div>
    </div>
  `;
}

function renderVersionModal(remote: string | null): string {
  const mine = APP_CONFIG.appVersion;
  const mineIsOlder = remote !== null && compareSemVer(mine, remote) < 0;
  return `
    <div class="overlay-backdrop">
      <div class="modal-card">
        <h2>Lleváis versiones distintas</h2>
        <p class="modal-text">Este móvil: <strong>v${escapeHtml(mine)}</strong> · ${escapeHtml(remotePlayerName)}: <strong>${remote === null ? 'v1.3.1 o anterior' : `v${escapeHtml(remote)}`}</strong></p>
        <div class="status-banner warn">Podríais ver niveles diferentes o jugar con tirones. Hay que actualizar ${mineIsOlder ? 'este móvil' : 'el otro móvil'}: Opciones de juego → Buscar actualizaciones.</div>
        <div class="row-actions">
          <button class="btn btn-secondary" data-action="go-options">Salir para actualizar</button>
          <button class="btn btn-primary" data-back data-action="close-modal-resume">Jugar igualmente</button>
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
        : hudState.customLevel
          ? 'EDITOR'
          : 'LOCAL 2J';
  const roleClass = hudState.mode === 'guest' ? 'role-p2' : 'role-p1';
  const canAdvance = hudState.mode !== 'guest';

  return `
    <div class="hud-bar">
      <div class="hud-group">
        <button class="hamburger-btn" id="btn-hamburger" data-back data-action="open-hamburger" title="Menú">☰</button>
        <span class="hud-pill ${roleClass}">${modeLabel}</span>
        <span class="hud-pill">${escapeHtml(hudState.levelName)}</span>
      </div>
      <div class="hud-group">
        <div class="ping-bar">
          <button class="ping-btn" data-action="send-ping" data-ping="1" title="¡Ven! (tecla 1)">📍</button>
          <button class="ping-btn" data-action="send-ping" data-ping="2" title="¡Súbete! (tecla 2)">⬆</button>
          <button class="ping-btn" data-action="send-ping" data-ping="3" title="¡Salta! (tecla 3)">⚡</button>
        </div>
        <span class="hud-pill death">☠ ${hudState.deaths}</span>
        ${canAdvance ? `<button class="hud-btn" data-action="restart-level" title="Reiniciar">↺</button>` : ''}
      </div>
    </div>
    ${hudState.remotePaused && !activeModal ? `<div class="remote-pause-pill">⏸ Compañero en pausa</div>` : ''}
    ${hudState.waitingLink && !hudState.won && !activeModal ? `<div class="remote-pause-pill">Esperando señal del otro móvil…</div>` : ''}
    ${
      hudState.won
        ? `
      <div class="win-banner">
        <h2>¡NIVEL COMPLETADO!</h2>
        <p>${escapeHtml(hudState.levelName)} · Muertes: <strong>${hudState.deaths}</strong></p>
        ${hudState.customLevel ? '' : renderWinStars()}
        <div class="row-actions" style="justify-content:center;">
          ${
            hudState.customLevel
              ? `<button class="btn btn-primary" data-action="open-editor">Volver al Editor</button>`
              : canAdvance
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

const ROUTE_NAMES: Record<LinkRoute, string> = {
  lan: 'directa por el mismo Wi‑Fi',
  direct: 'directa por internet',
  relay: 'a través de un servidor intermedio',
  'nearby-wifi': 'de móvil a móvil por Wi‑Fi',
  'nearby-bluetooth': 'de móvil a móvil por Bluetooth',
  unknown: 'comprobando…',
};

let linkText = '';
let frameText = '';

/** Solo cambia su línea: repintar todo el menú cada segundo estorbaría al pulsar los botones. */
async function refreshLinkInfo(): Promise<void> {
  if (activeModal?.type !== 'hamburger') return;
  const info = await session.linkInfo().catch(() => null);
  linkText = info
    ? `Conexión ${ROUTE_NAMES[info.route]}${info.pingMs === null ? '' : ` · ${Math.round(info.pingMs)} ms de ida y vuelta`}`
    : '';
  const line = document.getElementById('link-info');
  if (line) line.textContent = linkText;
  const frames = session.frameInfo();
  frameText = frames ? `Pantalla a ${Math.round(frames.fps)} fps · ${frames.workMs.toFixed(1)} ms por imagen` : '';
  const screen = document.getElementById('frame-info');
  if (screen) screen.textContent = frameText;
}
window.setInterval(() => void refreshLinkInfo(), 1000);

function renderHamburgerModal(): string {
  const isGuest = hudState.mode === 'guest';
  const sc = touch.getScale();
  const isScale = (target: number) => Math.abs(sc - target) < 0.08;
  return `
    <div class="overlay-backdrop">
      <div class="modal-card">
        <h2>Menú de partida</h2>
        <p class="modal-text">${escapeHtml(hudState.levelName)} · Nivel común desbloqueado: <strong>${getEffectiveUnlocked()}</strong></p>
        <p class="modal-text" id="link-info">${escapeHtml(linkText)}</p>
        <p class="modal-text" id="frame-info">${escapeHtml(frameText)}</p>
        <div class="hamburger-list">
          <button class="btn btn-primary" data-back data-action="close-modal-resume">Reanudar</button>
          <button class="btn btn-levels" data-action="open-levels-from-playing">Niveles</button>
          <button class="btn btn-secondary" data-action="restart-level-resume" ${isGuest ? 'disabled' : ''}>Reiniciar nivel</button>
          <button class="btn btn-secondary" data-action="toggle-touch">Táctil: ${touch.isEnabled() ? 'ON' : 'OFF'}</button>
          <button class="btn btn-secondary" data-action="toggle-sound">Sonido: ${sfx.isEnabled() ? 'ON' : 'OFF'}</button>
          <button class="btn btn-secondary" data-action="toggle-haptics">Vibración: ${haptics.isEnabled() ? 'ON' : 'OFF'}</button>
          <div class="scale-row">
            <span>Tamaño táctil</span>
            <div class="scale-chips">
              <button class="scale-chip ${isScale(0.85) ? 'active' : ''}" data-action="set-touch-scale" data-scale="0.85">Compacto</button>
              <button class="scale-chip ${isScale(1.0) ? 'active' : ''}" data-action="set-touch-scale" data-scale="1">Normal</button>
              <button class="scale-chip ${isScale(1.22) ? 'active' : ''}" data-action="set-touch-scale" data-scale="1.22">Grande</button>
            </div>
          </div>
          <button class="btn btn-secondary btn-full" data-action="go-options">Opciones de juego</button>
        </div>
      </div>
    </div>
  `;
}

function renderThemesModal(from: 'options' | 'playing'): string {
  const p1 = progress.getActiveP1();
  const maxUnlocked = from === 'playing' ? getEffectiveUnlocked() : p1.unlockedLevel;
  const totalDone = progress.getTotalCompleted(p1);

  const cards = THEMES.map((theme) => {
    if (getLevelsByTheme(theme.id).length === 0) {
      return `
        <button class="theme-card soon" style="--theme-accent:${theme.palette.accent};--theme-soft:${theme.palette.accentSoft};" disabled>
          <div class="theme-card-top">
            <span class="theme-card-title">${theme.icon} ${escapeHtml(theme.name)}</span>
          </div>
          <div class="theme-card-desc">${escapeHtml(theme.shortDesc)}</div>
          <div class="theme-card-meta"><span class="theme-card-soon">PRÓXIMAMENTE</span></div>
        </button>
      `;
    }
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
          <span>${doneCount} / 40 · <span class="star on">★</span> ${countStars(p1, theme.startLevel, theme.endLevel)} / 120</span>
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
              ${escapeHtml(p1.name)}: ${totalDone}/${TOTAL_LEVELS} completados · Común hasta <strong>Nivel ${maxUnlocked}</strong>
              ${hudState.mode === 'host' || hudState.mode === 'guest' ? ` (con ${escapeHtml(remotePlayerName)})` : ''}
            </p>
          </div>
          <div style="display:flex;gap:6px;">
            <button class="btn btn-secondary" data-action="open-stats" data-from="${from}">Estadísticas</button>
            <button class="btn btn-secondary" data-back data-action="${from === 'playing' ? 'back-hamburger' : 'close-modal'}">Volver</button>
          </div>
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
  const maxUnlocked = from === 'playing' ? getEffectiveUnlocked() : p1.unlockedLevel;
  const isGuest = hudState.mode === 'guest';

  const boxes = themeLevels
    .map((lvl) => {
      const unlocked = progress.isLevelUnlocked(lvl.id, maxUnlocked);
      const completed = p1.completed[String(lvl.id)] === true;
      const isFrontier = unlocked && !completed && lvl.id === maxUnlocked;
      const cls = !unlocked ? 'locked' : completed ? 'done' : isFrontier ? 'current' : '';
      const sub = !unlocked ? '🔒' : completed ? renderStars(p1, lvl.id) : isFrontier ? 'ACTUAL' : '';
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
            <p class="modal-text">${isGuest ? 'Solo el Anfitrión selecciona nivel.' : '★ superarlo · ★ sin morir · ★ dentro del tiempo objetivo'}</p>
          </div>
          <button class="btn btn-secondary" data-back data-action="back-themes" data-from="${from}">← Temáticas</button>
        </div>
        <div class="levels-grid">${boxes}</div>
      </div>
    </div>
  `;
}

function renderEditorModal(): string {
  const tools: Array<{ id: EditorTool; label: string }> = [
    { id: '#', label: 'Bloque #' },
    { id: '.', label: 'Borrar .' },
    { id: 'I', label: 'Hielo I' },
    { id: 'J', label: 'Rebote J' },
    { id: '^', label: 'Pincho ^' },
    { id: 'v', label: 'Pincho v' },
    { id: 'B', label: 'Botón B' },
    { id: 'G', label: 'Meta G' },
    { id: 'P1', label: 'Spawn P1' },
    { id: 'P2', label: 'Spawn P2' },
  ];
  const cells: string[] = [];
  for (let r = 0; r < GRID_ROWS; r++) {
    for (let c = 0; c < GRID_COLS; c++) {
      const isP1 = editorState.p1.col === c && editorState.p1.row === r;
      const isP2 = editorState.p2.col === c && editorState.p2.row === r;
      const ch = editorState.grid[r][c];
      let cls = '';
      let txt = '';
      if (isP1) { cls = 'p1'; txt = '1'; }
      else if (isP2) { cls = 'p2'; txt = '2'; }
      else if (ch === '#') cls = 'solid';
      else if (ch === 'I') { cls = 'ice'; txt = 'I'; }
      else if (ch === 'J') { cls = 'bounce'; txt = 'J'; }
      else if (ch === '^' || ch === 'v') { cls = 'spike'; txt = ch; }
      else if (ch === 'B') { cls = 'btn'; txt = 'B'; }
      else if (ch === 'G') { cls = 'goal'; txt = 'G'; }
      cells.push(`<button class="editor-cell ${cls}" data-action="editor-paint" data-col="${c}" data-row="${r}">${txt}</button>`);
    }
  }
  return `
    <div class="overlay-backdrop">
      <div class="editor-card">
        <div class="title-row">
          <h2>Editor visual de niveles (PC)</h2>
          <div style="display:flex;gap:6px;">
            <button class="btn btn-primary" data-action="editor-play">Probar nivel</button>
            <button class="btn btn-online" data-action="editor-copy-json">Copiar JSON</button>
            <button class="btn btn-secondary" data-back data-action="close-modal">Cerrar</button>
          </div>
        </div>
        <div class="editor-tools">
          ${tools
            .map(
              (t) =>
                `<button class="scale-chip ${editorState.tool === t.id ? 'active' : ''}" data-action="editor-tool" data-tool="${t.id}">${t.label}</button>`
            )
            .join('')}
        </div>
        <div class="editor-grid">${cells.join('')}</div>
      </div>
    </div>
  `;
}

function renderModal(): string {
  if (!activeModal) return '';

  if (activeModal.type === 'hamburger') return renderHamburgerModal();
  if (activeModal.type === 'levels-themes') return renderThemesModal(activeModal.from);
  if (activeModal.type === 'levels-grid') return renderLevelsGridModal(activeModal.themeId, activeModal.from);
  if (activeModal.type === 'editor') return renderEditorModal();

  if (activeModal.type === 'version') return renderVersionModal(activeModal.remote);
  if (activeModal.type === 'stats') return renderStatsModal(activeModal.from);
  if (activeModal.type === 'profile') return renderProfileModal();

  if (activeModal.type === 'reconnecting') {
    return `
      <div class="overlay-backdrop">
        <div class="modal-card">
          <h2>Reconectando con compañero... (${activeModal.secondsLeft} s)</h2>
          <div class="status-banner warn">${escapeHtml(activeModal.detail)}</div>
          <p class="modal-text">Se conserva el nivel actual (${hudState.levelId}) y las muertes (${hudState.deaths}).</p>
          <div class="row-actions">
            <button class="btn btn-secondary" data-action="go-options">Salir al menú</button>
          </div>
        </div>
      </div>
    `;
  }

  if (activeModal.type === 'backup') {
    return `
      <div class="overlay-backdrop">
        <div class="modal-card">
          <h2>Copia de seguridad</h2>
          <p class="modal-text">Copia este texto y guárdalo. Para recuperar tu progreso, pega aquí uno guardado y pulsa Restaurar.</p>
          <textarea id="backup-json-area" class="backup-textarea">${escapeHtml(activeModal.json)}</textarea>
          ${activeModal.status ? `<div class="status-banner ${activeModal.isError ? 'error' : 'ok'}">${escapeHtml(activeModal.status)}</div>` : ''}
          <div class="row-actions">
            <button class="btn btn-secondary" data-action="backup-copy">Copiar</button>
            <button class="btn btn-primary" data-action="backup-import">Restaurar</button>
            <button class="btn btn-secondary" data-back data-action="close-modal">Cerrar</button>
          </div>
        </div>
      </div>
    `;
  }

  if (activeModal.type === 'new-profile') {
    return `
      <div class="overlay-backdrop name-screen">
        <div class="modal-card">
          <h2>Nuevo perfil de jugador</h2>
          <p class="modal-text">El progreso se guarda de forma independiente para cada perfil.</p>
          ${renderNameField('Ej. Mateo')}
          <div class="row-actions">
            <button class="btn btn-secondary" data-back data-action="close-modal">Cancelar</button>
            <button class="btn btn-primary" data-action="submit-name">Crear</button>
          </div>
        </div>
      </div>
    `;
  }

  if (activeModal.type === 'online-menu') {
    return `
      <div class="overlay-backdrop">
        <div class="modal-card">
          <h2>Jugar online</h2>
          <p class="modal-text">Al conectar, ambos teléfonos continúan desde el nivel más retrasado y guardan juntos el progreso.</p>
          <div class="row-split">
            <button class="btn btn-primary" data-action="online-host">Crear sala</button>
            <button class="btn btn-online" data-action="online-join">Unirse con código</button>
          </div>
          <div class="row-actions">
            <button class="btn btn-secondary" data-back data-action="close-modal">Volver</button>
          </div>
        </div>
      </div>
    `;
  }

  if (activeModal.type === 'online-host') {
    return `
      <div class="overlay-backdrop">
        <div class="modal-card">
          <h2>${activeModal.isError ? 'No se pudo crear la sala' : 'Tu sala'}</h2>
          ${activeModal.isError ? '' : `<div class="code-display">${escapeHtml(activeModal.code)}</div>`}
          <div class="status-banner ${activeModal.isError ? 'error' : ''}">${escapeHtml(activeModal.status)}</div>
          <div class="row-actions">
            <button class="btn btn-secondary" data-back data-action="close-modal-disconnect">Cancelar</button>
          </div>
        </div>
      </div>
    `;
  }

  if (activeModal.type === 'online-join') {
    return `
      <div class="overlay-backdrop name-screen">
        <div class="modal-card">
          <h2>Unirse a una sala</h2>
          <input
            id="online-code-input"
            class="text-input code-input"
            type="text"
            maxlength="4"
            autocomplete="off"
            autocapitalize="characters"
            spellcheck="false"
            enterkeyhint="go"
            aria-label="Código de la sala"
            placeholder="ABCD"
            value="${escapeHtml(activeModal.codeInput)}"
          />
          <div class="status-banner ${activeModal.isError ? 'error' : ''}">${escapeHtml(activeModal.status)}</div>
          <div class="row-actions">
            <button class="btn btn-secondary" data-back data-action="close-modal-disconnect">Cancelar</button>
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
            <h2>Jugar cerca, sin Internet</h2>
            <div class="status-banner warn">${escapeHtml(activeModal.status)}</div>
            <div class="row-actions">
              <button class="btn btn-secondary" data-back data-action="close-modal">Entendido</button>
            </div>
          </div>
        </div>
      `;
    }

    if (activeModal.sub === 'choice') {
      return `
        <div class="overlay-backdrop name-screen">
          <div class="modal-card">
            <h2>Jugar cerca, sin Internet</h2>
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
              <button class="btn btn-secondary" data-back data-action="close-modal">Volver</button>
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
              <button class="btn btn-secondary" data-back data-action="close-modal-disconnect">Cancelar</button>
            </div>
          </div>
        </div>
      `;
    }

    const { connecting } = activeModal;
    const listHtml =
      activeModal.endpoints.length > 0
        ? activeModal.endpoints
            .map(
              (ep) =>
                `<button class="device-item" ${connecting ? 'disabled' : ''} data-action="nearby-connect" data-ep-id="${escapeHtml(ep.endpointId)}">🎮 ${escapeHtml(ep.endpointName)}</button>`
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
            <button class="btn btn-secondary" data-back data-action="close-modal-disconnect">Cancelar</button>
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
            <button class="btn btn-secondary" data-back data-action="close-modal" ${activeModal.downloading ? 'disabled' : ''}>Más tarde</button>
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

type UiLayer = 'base' | 'modal' | 'toast';

function createLayer(): { el: HTMLElement; html: string } {
  return { el: uiRoot.appendChild(document.createElement('div')), html: '' };
}

const layers: Record<UiLayer, { el: HTMLElement; html: string }> = {
  base: createLayer(),
  modal: createLayer(),
  toast: createLayer(),
};
let shownModal = '';

/**
 * Solo toca el DOM si el contenido cambia: rehacerlo entre que el dedo baja y sube se come la
 * pulsación, y cierra el teclado del móvil si se está escribiendo.
 */
function paintLayer(layer: UiLayer, html: string): boolean {
  const target = layers[layer];
  if (target.html === html) return false;
  const focused = document.activeElement;
  const typing = focused instanceof HTMLInputElement && focused.type === 'text' && target.el.contains(focused) ? focused : null;
  const caret = typing?.selectionStart ?? null;
  target.html = html;
  target.el.innerHTML = html;
  const input = typing && document.getElementById(typing.id);
  if (input instanceof HTMLInputElement) {
    input.focus();
    input.setSelectionRange(caret, caret);
  }
  return true;
}

function renderBase(): string {
  if (hudState.mode !== 'menu') return renderHud();
  return menuScreen === 'name' ? renderNameScreen() : menuScreen === 'splash' ? renderSplashScreen() : renderOptionsScreen();
}

const SCROLLERS = '.modal-card, .stats-scroll, .changelog-box, .device-list, .editor-card';

function renderUI(): void {
  if (pendingUpdate && !activeModal && hudState.mode === 'menu' && menuScreen !== 'name') {
    activeModal = { type: 'update', release: pendingUpdate, downloading: false, progress: 0 };
    pendingUpdate = null;
  }
  paintLayer('base', renderBase());

  const modalKey = activeModal ? `${activeModal.type}/${'themeId' in activeModal ? activeModal.themeId : ''}` : '';
  const scrolls = Array.from(layers.modal.el.querySelectorAll(SCROLLERS), (el) => el.scrollTop);
  if (paintLayer('modal', renderModal())) {
    if (modalKey === shownModal) {
      layers.modal.el.querySelectorAll(SCROLLERS).forEach((el, i) => (el.scrollTop = scrolls[i] ?? 0));
    } else {
      layers.modal.el.querySelector('.level-box.current')?.scrollIntoView({ block: 'center' });
    }
  }
  // Un aviso de la partida taparía los botones del menú que se acaba de abrir
  if (modalKey && !shownModal && hudState.mode !== 'menu') toastText = null;
  shownModal = modalKey;

  const inGame = hudState.mode !== 'menu' && !activeModal;
  paintLayer('toast', toastText ? `<div class="toast ${inGame ? 'in-game' : ''}">${escapeHtml(toastText)}</div>` : '');
}

/** Botón atrás de Android y tecla Escape. Devuelve false si ya no hay a dónde volver dentro de la app. */
function goBack(): boolean {
  if (activeModal) {
    layers.modal.el.querySelector<HTMLElement>('[data-back]')?.click();
    return true;
  }
  const back = layers.base.el.querySelector<HTMLElement>('[data-back]');
  back?.click();
  return back !== null;
}
(window as unknown as { ldcoopBack: () => boolean }).ldcoopBack = goBack;

function startLocal(levelId: number): void {
  stopActiveTransports();
  activeModal = null;
  session.startLocal(levelId);
  if (isTouchDevice && !keyboardSeen) {
    showToast('El jugador azul se mueve con las flechas de un teclado. Con dos móviles, usad Online o Sin Internet.', 5000);
  }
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
    case 'open-profile':
      openProfile();
      break;
    case 'submit-name':
      submitName();
      break;
    case 'open-new-profile':
      nameDraft = '';
      nameError = null;
      activeModal = { type: 'new-profile' };
      renderUI();
      break;
    case 'open-backup':
      activeModal = { type: 'backup', json: progress.exportBackupJson() };
      renderUI();
      break;
    case 'backup-copy': {
      const area = document.getElementById('backup-json-area') as HTMLTextAreaElement | null;
      const txt = area?.value ?? progress.exportBackupJson();
      void navigator.clipboard?.writeText(txt).then(
        () => showToast('Copia de seguridad copiada'),
        () => showToast('Selecciona y copia el texto manualmente')
      );
      break;
    }
    case 'backup-import': {
      const area = document.getElementById('backup-json-area') as HTMLTextAreaElement | null;
      const res = progress.importBackupJson(area?.value ?? '');
      activeModal = {
        type: 'backup',
        json: progress.exportBackupJson(),
        status: res.message,
        isError: !res.ok,
      };
      renderUI();
      break;
    }
    case 'open-stats':
      activeModal = { type: 'stats', from: (target.dataset.from as 'options' | 'playing') || 'options' };
      renderUI();
      break;
    case 'stats-copy':
      void navigator.clipboard?.writeText(statsAsText(progress.getActiveP1())).then(
        () => showToast('Estadísticas copiadas'),
        () => showToast('No se pudo acceder al portapapeles')
      );
      break;
    case 'open-editor':
      session.setPaused(true, false);
      activeModal = { type: 'editor' };
      renderUI();
      break;
    case 'editor-tool': {
      editorState.tool = (target.dataset.tool as EditorTool) || '#';
      renderUI();
      break;
    }
    case 'editor-paint': {
      const col = Number.parseInt(target.dataset.col ?? '0', 10);
      const row = Number.parseInt(target.dataset.row ?? '0', 10);
      applyEditorTool(editorState, col, row);
      renderUI();
      break;
    }
    case 'editor-play':
      activeModal = null;
      session.startCustomLevel(editorStateToLevel(editorState));
      break;
    case 'editor-copy-json': {
      const json = JSON.stringify(editorStateToLevel(editorState), null, 2);
      void navigator.clipboard?.writeText(json).then(
        () => showToast('Nivel JSON copiado al portapapeles'),
        () => showToast('No se pudo acceder al portapapeles')
      );
      break;
    }
    case 'send-ping': {
      const pNum = Number.parseInt(target.dataset.ping ?? '1', 10);
      const kind: PingKind = pNum === 2 ? 2 : pNum === 3 ? 3 : 1;
      session.sendPing(kind);
      break;
    }
    case 'play-local':
      startLocal(progress.getActiveP1().unlockedLevel);
      break;
    case 'open-hamburger':
      session.setPaused(true);
      activeModal = { type: 'hamburger' };
      renderUI();
      void refreshLinkInfo();
      break;
    case 'back-hamburger':
      session.setPaused(true);
      activeModal = { type: 'hamburger' };
      renderUI();
      void refreshLinkInfo();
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
      const maxUnlocked = getEffectiveUnlocked();
      if (!progress.isLevelUnlocked(levelId, maxUnlocked)) {
        showToast('Completa el nivel anterior para desbloquear este.');
        return;
      }
      activeModal = null;
      if (hudState.mode === 'menu') {
        startLocal(levelId);
      } else {
        session.selectLevel(levelId);
      }
      break;
    }
    case 'set-touch-scale': {
      const val = Number.parseFloat(target.dataset.scale ?? '1');
      if (Number.isFinite(val)) {
        touch.setScale(val);
        haptics.light();
        renderUI();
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
      if (epId && nearbyTransport && activeModal?.type === 'nearby') {
        activeModal = { ...activeModal, status: 'Conectando con el otro móvil...', isError: false, connecting: true };
        renderUI();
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
      if (session.getMode() !== 'menu') session.setPaused(false);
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
    case 'toggle-haptics':
      haptics.setEnabled(!haptics.isEnabled());
      if (haptics.isEnabled()) haptics.light();
      renderUI();
      break;
  }
});

uiRoot.addEventListener('change', (e) => {
  const target = e.target as HTMLSelectElement | null;
  if (!target) return;
  if (target.id === 'select-profile') {
    progress.setActiveP1(target.value);
    openProfile();
  }
});

uiRoot.addEventListener('input', (e) => {
  const target = e.target as HTMLInputElement | null;
  if (!target) return;
  // Lo escrito se guarda en el estado: así, si la pantalla se redibuja, no se pierde
  if (target.id === NAME_INPUT_ID) nameDraft = target.value;
  else if (target.id === 'online-code-input' && activeModal?.type === 'online-join') activeModal.codeInput = target.value;
  else if (target.id === 'nearby-host-name' && activeModal?.type === 'nearby') activeModal.hostName = target.value;
  else if (target.id === 'backup-json-area' && activeModal?.type === 'backup') activeModal.json = target.value;
  else return;
  // El campo ya muestra ese texto: no hace falta redibujarlo
  layers.base.html = renderBase();
  layers.modal.html = renderModal();
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !e.repeat) {
    goBack();
    return;
  }
  if (e.code === 'ArrowLeft' || e.code === 'ArrowRight' || e.code === 'ArrowUp') keyboardSeen = true;
  const target = e.target as HTMLElement | null;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
    if (e.key === 'Enter' && target.id === 'online-code-input') {
      connectOnlineJoin((target as HTMLInputElement).value);
    } else if (e.key === 'Enter' && target.id === NAME_INPUT_ID) {
      submitName();
    }
    return;
  }
  if (hudState.mode !== 'menu' && !activeModal) {
    if (e.key === '1') session.sendPing(1);
    else if (e.key === '2') session.sendPing(2);
    else if (e.key === '3') session.sendPing(3);
  }
});

function handleResize(): void {
  const { width, height } = renderer.resize();
  touch.setViewport(width, height);
}

// Al salir de la app: guardar lo jugado, porque el sistema puede cerrarla sin más aviso, y pausar,
// para no volver con la partida en marcha ni con un botón pulsado
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    sfx.resume();
    return;
  }
  touch.releaseAll();
  if (session.getMode() === 'menu') return;
  session.reportPlayed();
  pauseInBackground();
});
window.addEventListener('resize', handleResize);
handleResize();
keyboard.attach();
touch.attach();
session.returnToMenu(progress.getActiveP1().unlockedLevel);
if (new URLSearchParams(window.location.search).get('editor') === '1') {
  menuScreen = 'options';
  activeModal = { type: 'editor' };
}
renderUI();
session.startLoop();

// Comprobación silenciosa de actualización al arrancar (timeout 4s, no bloquea el botón Jugar).
// En el primer arranque espera a que el jugador ponga su nombre, para no taparle el campo.
if (menuScreen !== 'name') void runUpdateCheck(true);
