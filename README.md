# Level Devil Coop

Plataformas cooperativo para 2 jugadores inspirado en *Level Devil* (TypeScript + Vite + Canvas 2D + Web Audio + Capacitor Android), con:

- **Física determinista 60 Hz** exclusiva del Host (*coyote time* y *jump buffering* de 100 ms, colisión superior para subirse a la cabeza del compañero).
- **200 niveles 100 % declarativos** en `src/levels/theme1_dungeon.json`–`theme5_inferno.json` (**5 temáticas × 40 niveles**: Mazmorra Engañosa, Fábrica Mecánica, Caverna Helada, Laboratorio Cuántico e Infierno Espejo).
- **Progreso secuencial por jugador** (`localStorage` + `E|PRG|`), portada inicial con botón **Jugar**, HUD limpio con botón **☰** y selector en 2 pasos (**Temáticas → 40 cajitas bloqueadas/desbloqueadas**).
- **Multijugador desacoplado:** Local 2J en teclado (`WASD` / Flechas), Online por código de 4 letras (PeerJS/WebRTC) y Offline sin cobertura en Android (Google Nearby Connections `P2P_POINT_TO_POINT`).
- **Auto-actualización in-app** desde GitHub Releases (`AppUpdaterPlugin.java` + progreso de descarga).
- **CI/CD automático** en `.github/workflows/release-apk.yml`.

## 1. Configuración inicial

El repositorio público de auto-actualización configurado en `src/config.ts` es `RaAG252/level-devil-coop`.

## 2. Desarrollo local

### Web
```bash
npm install
npm run dev
npm run verify   # Valida niveles JSON, física, protocolo y SemVer
npm run build    # Comprueba TypeScript estricto y genera dist/
```

### Android (Capacitor 6 · JDK 17 · SDK 34)
```bash
npm run build
npx cap sync android
cd android
./gradlew assembleDebug   # En Windows: .\gradlew.bat assembleDebug
```

El APK compilado aparece en `android/app/build/outputs/apk/debug/app-debug.apk`.

## 3. Generar el keystore de firma (release)

Ejecuta una sola vez para crear tu clave de firma permanente (guárdala en un lugar seguro y **nunca** la subas al repositorio):

```bash
keytool -genkeypair -v \
  -keystore level-devil-coop-release.jks \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -alias leveldevilcoop
```

Convierte el archivo `.jks` a Base64:

**Windows (PowerShell):**
```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("level-devil-coop-release.jks")) | Set-Clipboard
```

**Linux / macOS:**
```bash
base64 -w 0 level-devil-coop-release.jks
```

En GitHub → **Settings → Secrets and variables → Actions**, añade estos 4 secretos:
- `ANDROID_KEYSTORE_BASE64`: contenido Base64 del `.jks`.
- `ANDROID_KEYSTORE_PASSWORD`: contraseña del keystore.
- `ANDROID_KEY_ALIAS`: `leveldevilcoop` (o el alias elegido).
- `ANDROID_KEY_PASSWORD`: contraseña de la clave.

> Mientras no existan esos 4 secretos, el workflow compilará `assembleDebug` como respaldo con un aviso en el log.

## 4. Publicar una nueva versión (OTA automático)

1. Actualiza la versión y añade nuevos niveles JSON en `src/levels/` (registrándolos en `src/levels/index.ts`).
2. Crea y sube un tag SemVer:
```bash
git add -A
git commit -m "feat: nuevos niveles"
git tag v1.1.0
git push origin main --tags
```

GitHub Actions actualizará `package.json`, `versionName` y `versionCode` (`MAJOR*10000 + MINOR*100 + PATCH`), compilará `level-devil-coop-v1.1.0.apk` y publicará la GitHub Release. Al abrir la app en los móviles aparecerá automáticamente el modal para actualizar.
