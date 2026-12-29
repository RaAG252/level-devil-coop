export type ThemeId = 'dungeon' | 'factory' | 'ice' | 'gravity' | 'inferno' | 'jungle';

export interface ThemePalette {
  outerBg: string;
  worldBg: string;
  worldBgInverted: string;
  worldGrid: string;
  solid: string;
  solidEdge: string;
  spike: string;
  spikeDark: string;
  accent: string;
  accentSoft: string;
  titleColor: string;
  subtitleColor: string;
  doorInside: string;
  doorFrame: string;
}

export interface ThemeMeta {
  id: ThemeId;
  order: number;
  name: string;
  icon: string;
  startLevel: number;
  endLevel: number;
  shortDesc: string;
  trapsLabel: string;
  palette: ThemePalette;
}

export const THEMES: readonly ThemeMeta[] = [
  {
    id: 'dungeon',
    order: 1,
    name: 'Mazmorra Engañosa',
    icon: '🏰',
    startLevel: 1,
    endLevel: 40,
    shortDesc: 'Trampas clásicas, suelo falso y puertas con humor',
    trapsLabel: 'Suelo falso · Puerta huidiza · Techo sorpresa · Botones',
    palette: {
      outerBg: '#161311',
      worldBg: '#f4ead5',
      worldBgInverted: '#e9dfee',
      worldGrid: 'rgba(35, 31, 30, 0.05)',
      solid: '#231f1e',
      solidEdge: '#3b3432',
      spike: '#d62828',
      spikeDark: '#1b1716',
      accent: '#f59e0b',
      accentSoft: 'rgba(245, 158, 11, 0.16)',
      titleColor: 'rgba(35, 31, 30, 0.24)',
      subtitleColor: 'rgba(35, 31, 30, 0.36)',
      doorInside: '#4b4039',
      doorFrame: '#1f1b19',
    },
  },
  {
    id: 'factory',
    order: 2,
    name: 'Fábrica Mecánica',
    icon: '⚙️',
    startLevel: 41,
    endLevel: 80,
    shortDesc: 'Elevadores móviles, sierras y trampas retardadas',
    trapsLabel: 'Plataformas móviles · Sierras · Trampas con retardo',
    palette: {
      outerBg: '#14171a',
      worldBg: '#e4e8ec',
      worldBgInverted: '#e2dcec',
      worldGrid: 'rgba(30, 41, 59, 0.06)',
      solid: '#2c353f',
      solidEdge: '#4b5968',
      spike: '#ea580c',
      spikeDark: '#181e24',
      accent: '#f97316',
      accentSoft: 'rgba(249, 115, 22, 0.16)',
      titleColor: 'rgba(30, 41, 59, 0.24)',
      subtitleColor: 'rgba(30, 41, 59, 0.38)',
      doorInside: '#475569',
      doorFrame: '#1e293b',
    },
  },
  {
    id: 'ice',
    order: 3,
    name: 'Caverna Helada',
    icon: '❄️',
    startLevel: 81,
    endLevel: 120,
    shortDesc: 'Hielo resbaladizo, rachas de viento y estalactitas',
    trapsLabel: 'Hielo resbaladizo · Viento lateral · Estalactitas',
    palette: {
      outerBg: '#0f1722',
      worldBg: '#dff1fb',
      worldBgInverted: '#e1e2f7',
      worldGrid: 'rgba(15, 58, 92, 0.06)',
      solid: '#1e425e',
      solidEdge: '#3b739c',
      spike: '#0284c7',
      spikeDark: '#0c2336',
      accent: '#38bdf8',
      accentSoft: 'rgba(56, 189, 248, 0.18)',
      titleColor: 'rgba(15, 58, 92, 0.25)',
      subtitleColor: 'rgba(15, 58, 92, 0.38)',
      doorInside: '#336185',
      doorFrame: '#0f293d',
    },
  },
  {
    id: 'gravity',
    order: 4,
    name: 'Laboratorio Cuántico',
    icon: '🔬',
    startLevel: 121,
    endLevel: 160,
    shortDesc: 'Trampolines, gravedad invertida, swaps y láseres',
    trapsLabel: 'Trampolines · Gravedad · Intercambio P1↔P2 · Láseres',
    palette: {
      outerBg: '#121020',
      worldBg: '#ebe7fa',
      worldBgInverted: '#d8cef5',
      worldGrid: 'rgba(76, 29, 149, 0.06)',
      solid: '#2e2356',
      solidEdge: '#5b46a6',
      spike: '#db2777',
      spikeDark: '#1c1536',
      accent: '#a855f7',
      accentSoft: 'rgba(168, 85, 247, 0.18)',
      titleColor: 'rgba(46, 35, 86, 0.24)',
      subtitleColor: 'rgba(46, 35, 86, 0.38)',
      doorInside: '#4f3c8a',
      doorFrame: '#1f163b',
    },
  },
  {
    id: 'inferno',
    order: 5,
    name: 'Infierno Espejo',
    icon: '🔥',
    startLevel: 161,
    endLevel: 200,
    shortDesc: 'Controles invertidos, cuerda invisible y caos total',
    trapsLabel: 'Controles espejo · Distancia máx. · Mix de todas',
    palette: {
      outerBg: '#1b0f0f',
      worldBg: '#f6dfd6',
      worldBgInverted: '#edd1e0',
      worldGrid: 'rgba(127, 29, 29, 0.06)',
      solid: '#3b1c1c',
      solidEdge: '#6e2d2d',
      spike: '#dc2626',
      spikeDark: '#200d0d',
      accent: '#ef4444',
      accentSoft: 'rgba(239, 68, 68, 0.18)',
      titleColor: 'rgba(90, 24, 24, 0.25)',
      subtitleColor: 'rgba(90, 24, 24, 0.4)',
      doorInside: '#662b2b',
      doorFrame: '#2a1111',
    },
  },
  {
    // Sin niveles todavía: el menú la muestra como «Próximamente» hasta que los tenga.
    id: 'jungle',
    order: 6,
    name: 'La Jungla Carnívora',
    icon: '🌴',
    startLevel: 201,
    endLevel: 240,
    shortDesc: 'Una selva viva y con hambre',
    trapsLabel: 'Plantas que muerden · Lianas · Cocodrilos · Flores falsas',
    palette: {
      outerBg: '#0d1714',
      worldBg: '#e3f3ea',
      worldBgInverted: '#efe0ee',
      worldGrid: 'rgba(6, 78, 59, 0.06)',
      solid: '#17382f',
      solidEdge: '#2f6b5a',
      spike: '#c026d3',
      spikeDark: '#0b1f19',
      accent: '#4ade80',
      accentSoft: 'rgba(74, 222, 128, 0.18)',
      titleColor: 'rgba(6, 78, 59, 0.25)',
      subtitleColor: 'rgba(6, 78, 59, 0.38)',
      doorInside: '#2c5f50',
      doorFrame: '#0f2a22',
    },
  },
];

export function getThemeMeta(themeId: ThemeId): ThemeMeta {
  return THEMES.find((t) => t.id === themeId) ?? THEMES[0];
}
