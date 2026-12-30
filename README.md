# Level Devil Coop

Plataformas cooperativo para 2 jugadores inspirado en *Level Devil* (TypeScript + Vite + Canvas 2D + Web Audio + Capacitor Android), con:

- **Física determinista 60 Hz** exclusiva del Host (*coyote time* y *jump buffering* de 100 ms, colisión superior para subirse a la cabeza del compañero).
- **200 niveles 100 % declarativos (dificultad adolescente / *Level Devil*)** en `src/levels/theme1_dungeon.json`–`theme5_inferno.json` (**5 temáticas × 40**). Solo niveles `1–3` tienen subtítulo tutorial; `4–200` son sorpresa pura sin spoilers.
- **Pensado para dos:** más de la mitad de las salas no se pueden pasar sin el otro: botones que hay que sujetar, puentes de un solo color, cajas, palancas, llaves que se pasan, cuerdas y torres de relevos.
- **Fluido a 120 Hz:** pide a Android la frecuencia más alta de la pantalla y dibuja entre los pasos de la física. El menú `☰` enseña los fps.
- **Progreso en 2 teléfonos (`localStorage` + Backup JSON + `E|PRG|`):** al conectar, ambos empiezan en el nivel más retrasado (`Math.min(host, guest)`) y cada nivel completado se guarda localmente en los dos dispositivos.
- **Pack móvil y red `v1.2.0`:** predicción local en P2 (Invitado), pausa sincronizada (`E|PAU|`), reconexión automática `120 s`, pings cooperativos (`📍`/`⬆`/`⚡`), tamaño táctil ajustable, vibración háptica nativa (`CoopHapticsPlugin.java`), icono adaptativo propio, R8 (`minifyEnabled` + `shrinkResources`) y editor visual PC (`?editor=1`).
- **Nombre del jugador:** se pide solo en el primer arranque y se cambia en Opciones → Perfil. Es el que ve el compañero al conectar.
- **Compañero fluido para el Invitado (`v1.4.1`):** ve los movimientos reales del Host con el retraso justo para absorber la irregularidad de la red.
- **Estrellas y estadísticas por nivel** (muertes, tiempo y récords), guardadas solo en el dispositivo.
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
npm run verify   # Valida niveles (superables, distintos, dificultad creciente), física, protocolo y SemVer
npm run generate-levels   # Regenera los 200 niveles y sus soluciones (tarda unos 3 minutos)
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

1. Actualiza la versión y, si cambias niveles, edita `scripts/levelgen/` y ejecuta `npm run generate-levels`.
2. Crea y sube un tag SemVer:
```bash
git add -A
git commit -m "feat: nuevos niveles"
git tag v1.1.0
git push origin main --tags
```

GitHub Actions actualizará `package.json`, `versionName` y `versionCode` (`MAJOR*10000 + MINOR*100 + PATCH`), compilará `level-devil-coop-v1.1.0.apk` y publicará la GitHub Release. Al abrir la app en los móviles aparecerá automáticamente el modal para actualizar.
