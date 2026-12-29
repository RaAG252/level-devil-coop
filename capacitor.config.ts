import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.ramon.leveldevilcoop',
  appName: 'Level Devil Coop',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  android: {
    backgroundColor: '#161311',
    allowMixedContent: false,
    // `captureInput` debe seguir desactivado: con él, el teclado del móvil pierde tildes y eñes
    webContentsDebuggingEnabled: false,
  },
};

export default config;
