import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { APP_CONFIG } from '../config.ts';
import { isNewerVersion } from './SemVer.ts';

export interface ReleaseInfo {
  version: string;
  tagName: string;
  body: string;
  apkUrl: string | null;
  htmlUrl: string;
}

export interface UpdateCheckResult {
  status: 'up-to-date' | 'update-available' | 'error' | 'offline' | 'unconfigured';
  currentVersion: string;
  release?: ReleaseInfo;
  message?: string;
}

interface GitHubAsset {
  name?: string;
  browser_download_url?: string;
}

interface GitHubReleaseResponse {
  tag_name?: string;
  body?: string;
  html_url?: string;
  assets?: GitHubAsset[];
}

interface AppUpdaterPluginInterface {
  canInstallPackages(): Promise<{ allowed: boolean }>;
  openInstallPermissionSettings(): Promise<void>;
  openBrowserUrl(options: { url: string }): Promise<void>;
  downloadAndInstall(options: { url: string; fileName?: string }): Promise<{ started: boolean }>;
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (data: { progress: number; downloadedBytes: number; totalBytes: number }) => void
  ): Promise<PluginListenerHandle>;
}

const AppUpdater = registerPlugin<AppUpdaterPluginInterface>('AppUpdater');

export class GitHubUpdater {
  public readonly currentVersion = APP_CONFIG.appVersion;
  private readonly repo = APP_CONFIG.githubRepo;

  public async checkForUpdates(options?: { silent?: boolean; timeoutMs?: number }): Promise<UpdateCheckResult> {
    if (this.repo.includes('TU_USUARIO_GITHUB') || !this.repo.includes('/')) {
      return {
        status: 'unconfigured',
        currentVersion: this.currentVersion,
        message: 'Configura tu repositorio GitHub real en src/config.ts para habilitar auto-actualizaciones.',
      };
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return {
        status: 'offline',
        currentVersion: this.currentVersion,
        message: 'Sin conexión a Internet.',
      };
    }

    const timeoutMs = options?.timeoutMs ?? 4000;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);

    try {
      const url = `https://api.github.com/repos/${this.repo}/releases/latest`;
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          Accept: 'application/vnd.github+json',
        },
        signal: controller.signal,
      });

      if (!response.ok) {
        return {
          status: 'error',
          currentVersion: this.currentVersion,
          message:
            response.status === 404
              ? 'Todavía no hay releases publicadas en GitHub.'
              : `Error HTTP ${response.status} al consultar GitHub Releases.`,
        };
      }

      const data = (await response.json()) as GitHubReleaseResponse;
      const tagName = (data.tag_name ?? '').trim();
      const version = tagName.replace(/^v/i, '');
      const apkAsset = (data.assets ?? []).find(
        (asset) => typeof asset.name === 'string' && asset.name.toLowerCase().endsWith('.apk')
      );

      const release: ReleaseInfo = {
        version,
        tagName,
        body: (data.body ?? 'Sin notas de cambios.').trim(),
        apkUrl: apkAsset?.browser_download_url ?? null,
        htmlUrl: data.html_url ?? `https://github.com/${this.repo}/releases`,
      };

      if (tagName && isNewerVersion(version, this.currentVersion)) {
        return {
          status: 'update-available',
          currentVersion: this.currentVersion,
          release,
        };
      }

      return {
        status: 'up-to-date',
        currentVersion: this.currentVersion,
        release,
        message: `Ya tienes la última versión (v${this.currentVersion}).`,
      };
    } catch (err) {
      if (options?.silent) {
        return { status: 'offline', currentVersion: this.currentVersion };
      }
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      return {
        status: 'error',
        currentVersion: this.currentVersion,
        message: isAbort
          ? 'Tiempo de espera agotado al comprobar actualizaciones.'
          : 'No se pudo conectar con GitHub Releases.',
      };
    } finally {
      window.clearTimeout(timer);
    }
  }

  public isNativeAndroid(): boolean {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  }

  public async downloadAndInstall(
    apkUrl: string,
    fileName: string,
    onProgress: (progress: number) => void
  ): Promise<{ ok: boolean; errorCode?: 'UNKNOWN_SOURCES_REQUIRED' | 'DOWNLOAD_FAILED'; message?: string }> {
    if (!this.isNativeAndroid()) {
      window.open(apkUrl, '_blank', 'noopener,noreferrer');
      return { ok: true };
    }

    let handle: PluginListenerHandle | null = null;
    try {
      handle = await AppUpdater.addListener('downloadProgress', (evt) => {
        onProgress(Math.max(0, Math.min(100, Math.round(evt.progress))));
      });
      await AppUpdater.downloadAndInstall({ url: apkUrl, fileName });
      onProgress(100);
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('UNKNOWN_SOURCES_REQUIRED')) {
        return {
          ok: false,
          errorCode: 'UNKNOWN_SOURCES_REQUIRED',
          message: 'Activa "Instalar aplicaciones desconocidas" para Level Devil Coop y pulsa Actualizar otra vez.',
        };
      }
      return {
        ok: false,
        errorCode: 'DOWNLOAD_FAILED',
        message: `Fallo la descarga directa (${msg}). Puedes abrir la APK en el navegador.`,
      };
    } finally {
      await handle?.remove();
    }
  }

  public async openInstallPermissionSettings(): Promise<void> {
    if (!this.isNativeAndroid()) return;
    await AppUpdater.openInstallPermissionSettings();
  }

  public async openFallbackUrl(url: string): Promise<void> {
    if (this.isNativeAndroid()) {
      try {
        await AppUpdater.openBrowserUrl({ url });
        return;
      } catch {
        // Fallback a window.open
      }
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}
