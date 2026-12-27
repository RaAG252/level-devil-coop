export const APP_CONFIG = {
  appName: 'Level Devil Coop',
  appId: 'com.ramon.leveldevilcoop',
  githubRepo: 'RaAG252/level-devil-coop',
  peerPrefix: 'ldcoop-',
  appVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '1.0.0',
} as const;
