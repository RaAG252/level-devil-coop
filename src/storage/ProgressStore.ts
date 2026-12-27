export interface PlayerProfile {
  id: string;
  name: string;
  /** Nivel máximo accesible secuencialmente (1..totalLevels). */
  unlockedLevel: number;
  /** IDs de niveles completados (clave string para JSON). */
  completed: Record<string, true>;
  /** Récord de menos muertes por nivel. */
  bestDeaths: Record<string, number>;
}

interface StoredProgressData {
  version: 2;
  activeP1Id: string;
  /** '__same__' significa que en modo Local ambos comparten el perfil principal del dispositivo. */
  activeP2Id: string;
  profiles: PlayerProfile[];
}

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const STORAGE_KEY = 'ldcoop_profiles_v1';
export const SAME_PROFILE_ID = '__same__';

function createMemoryStorage(): KeyValueStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

function getDefaultStorage(): KeyValueStorage {
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return createMemoryStorage();
}

function createDefaultData(): StoredProgressData {
  return {
    version: 2,
    activeP1Id: 'p1',
    activeP2Id: SAME_PROFILE_ID,
    profiles: [
      { id: 'p1', name: 'Jugador 1', unlockedLevel: 1, completed: {}, bestDeaths: {} },
    ],
  };
}

function recomputeUnlocked(profile: PlayerProfile, totalLevels: number): number {
  let u = 1;
  while (u < totalLevels && profile.completed[String(u)] === true) {
    u++;
  }
  return u;
}

export class ProgressStore {
  private readonly storage: KeyValueStorage;
  private readonly totalLevels: number;
  private data: StoredProgressData;

  constructor(totalLevels = 200, storage?: KeyValueStorage) {
    this.storage = storage ?? getDefaultStorage();
    this.totalLevels = totalLevels;
    this.data = this.load();
  }

  private normalize(raw: unknown): StoredProgressData | null {
    if (!raw || typeof raw !== 'object') return null;
    const parsed = raw as Partial<StoredProgressData>;
    if (!Array.isArray(parsed.profiles) || parsed.profiles.length === 0) {
      return null;
    }
    const profiles: PlayerProfile[] = parsed.profiles.map((p, idx) => {
      const clean: PlayerProfile = {
        id: String(p?.id || `p_${idx + 1}`).slice(0, 40),
        name: String(p?.name || `Jugador ${idx + 1}`).slice(0, 20),
        unlockedLevel: 1,
        completed: {},
        bestDeaths: {},
      };
      if (p?.completed && typeof p.completed === 'object') {
        for (const [k, v] of Object.entries(p.completed)) {
          const n = Number.parseInt(k, 10);
          if (v === true && Number.isFinite(n) && n >= 1 && n <= this.totalLevels) {
            clean.completed[String(n)] = true;
          }
        }
      }
      if (p?.bestDeaths && typeof p.bestDeaths === 'object') {
        for (const [k, v] of Object.entries(p.bestDeaths)) {
          const n = Number.parseInt(k, 10);
          if (Number.isFinite(n) && typeof v === 'number' && Number.isFinite(v) && v >= 0) {
            clean.bestDeaths[String(n)] = Math.floor(v);
          }
        }
      }
      clean.unlockedLevel = recomputeUnlocked(clean, this.totalLevels);
      return clean;
    });
    const activeP1Id = profiles.some((p) => p.id === parsed.activeP1Id)
      ? String(parsed.activeP1Id)
      : profiles[0].id;
    const rawP2 = parsed.activeP2Id;
    const activeP2Id =
      rawP2 === SAME_PROFILE_ID || (typeof rawP2 === 'string' && profiles.some((p) => p.id === rawP2))
        ? rawP2
        : SAME_PROFILE_ID;
    return { version: 2, activeP1Id, activeP2Id, profiles };
  }

  private load(): StoredProgressData {
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultData();
      return this.normalize(JSON.parse(raw)) ?? createDefaultData();
    } catch {
      return createDefaultData();
    }
  }

  private save(): void {
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch {
      // Ignorar si almacenamiento lleno o restringido
    }
  }

  public getProfiles(): readonly PlayerProfile[] {
    return this.data.profiles;
  }

  public getProfile(id: string): PlayerProfile {
    return this.data.profiles.find((p) => p.id === id) ?? this.data.profiles[0];
  }

  public getActiveProfile(): PlayerProfile {
    return this.getProfile(this.data.activeP1Id);
  }

  public getActiveP1(): PlayerProfile {
    return this.getProfile(this.data.activeP1Id);
  }

  public getActiveP2Id(): string {
    return this.data.activeP2Id;
  }

  public getActiveP2(): PlayerProfile {
    if (this.data.activeP2Id === SAME_PROFILE_ID) {
      return this.getActiveP1();
    }
    return this.getProfile(this.data.activeP2Id);
  }

  public setActiveP1(id: string): void {
    if (this.data.profiles.some((p) => p.id === id)) {
      this.data.activeP1Id = id;
      this.save();
    }
  }

  public setActiveP2(id: string): void {
    if (id === SAME_PROFILE_ID || this.data.profiles.some((p) => p.id === id)) {
      this.data.activeP2Id = id;
      this.save();
    }
  }

  public createProfile(rawName: string): PlayerProfile {
    const cleanName = rawName.trim().slice(0, 20) || `Jugador ${this.data.profiles.length + 1}`;
    const id = `u_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const profile: PlayerProfile = {
      id,
      name: cleanName,
      unlockedLevel: 1,
      completed: {},
      bestDeaths: {},
    };
    this.data.profiles.push(profile);
    this.save();
    return profile;
  }

  public renameProfile(id: string, rawName: string): void {
    const p = this.data.profiles.find((x) => x.id === id);
    if (!p) return;
    const clean = rawName.trim().slice(0, 20);
    if (!clean) return;
    p.name = clean;
    this.save();
  }

  public recordLevelCompletion(profileId: string, levelId: number, deaths: number): PlayerProfile {
    const p = this.getProfile(profileId);
    if (levelId >= 1 && levelId <= this.totalLevels) {
      const key = String(levelId);
      p.completed[key] = true;
      const prevBest = p.bestDeaths[key];
      if (prevBest === undefined || deaths < prevBest) {
        p.bestDeaths[key] = Math.max(0, deaths);
      }
      p.unlockedLevel = recomputeUnlocked(p, this.totalLevels);
      this.save();
    }
    return p;
  }

  public isLevelUnlocked(levelId: number, maxUnlocked: number): boolean {
    return levelId >= 1 && levelId <= Math.min(this.totalLevels, Math.max(1, maxUnlocked));
  }

  public getCompletedCountInRange(profile: PlayerProfile, startLevel: number, endLevel: number): number {
    let count = 0;
    for (let id = startLevel; id <= endLevel; id++) {
      if (profile.completed[String(id)] === true) count++;
    }
    return count;
  }

  public getTotalCompleted(profile: PlayerProfile): number {
    return Object.keys(profile.completed).length;
  }

  public getEffectiveUnlocked(otherUnlocked: number): number {
    return Math.max(1, Math.min(this.getActiveP1().unlockedLevel, Math.max(1, otherUnlocked)));
  }

  public exportBackupJson(): string {
    return JSON.stringify(this.data, null, 2);
  }

  public importBackupJson(rawJson: string): { ok: boolean; message: string } {
    try {
      const parsed = JSON.parse(rawJson);
      const normalized = this.normalize(parsed);
      if (!normalized) {
        return { ok: false, message: 'JSON inválido: no contiene perfiles de progreso.' };
      }
      this.data = normalized;
      this.save();
      const active = this.getActiveP1();
      return {
        ok: true,
        message: `Backup restaurado (${normalized.profiles.length} perfiles, activo: ${active.name} Nv. ${active.unlockedLevel}).`,
      };
    } catch {
      return { ok: false, message: 'No se pudo leer el JSON de backup.' };
    }
  }
}
