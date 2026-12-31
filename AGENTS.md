# AGENTS.md — Invariantes de Arquitectura de Level Devil Coop

Este archivo define las reglas persistentes del proyecto. Cualquier agente o desarrollador que añada niveles, mecánicas, plugins nativos o workflows debe respetar estas invariantes.

## 0. Identidad y configuración
- **Nombre de la app:** `Level Devil Coop`
- **App ID de Android:** `com.ramon.leveldevilcoop`
- **Repositorio GitHub para auto-actualización:** `RaAG252/level-devil-coop` (definido únicamente en `src/config.ts`).
- **Fuente única de versión:** `package.json` (`version`).
  - En Web se inyecta en tiempo de build mediante Vite como `__APP_VERSION__`.
  - En Android (`android/app/build.gradle`) `versionName` coincide con `version` y `versionCode` se calcula como `MAJOR * 10000 + MINOR * 100 + PATCH`.

## 1. Stack y estética
- **Frontend/Juego:** TypeScript estricto (`strict: true`, `noUnusedLocals`, `noUnusedParameters`, `noImplicitReturns`), Vite y HTML5 Canvas 2D puro.
- **Sin motores pesados ni assets externos:** prohibido añadir Phaser, Pixi, sprites externos o archivos MP3/OGG. Todo el arte es procedural minimalista de alto contraste y todo el audio se sintetiza con Web Audio API (`src/audio/SoundFX.ts`).
- **Lienzo lógico fijo:** `960 × 540` px (rejilla `32 × 18` celdas de `30 × 30` px) escalado con *letterbox* 16:9 nítido en cualquier pantalla.
- **Identidad visual:** Jugador 1 rojo (`#e63946`), Jugador 2 azul (`#2563eb`), ambos con ojos expresivos que miran en la dirección de su movimiento, partículas cuadradas al morir y *screen shake* sutil.

## 2. Motor físico e invariantes (`src/engine/`)
- **Fixed timestep determinista:** `FIXED_DT = 1 / 60` (60 Hz), con clamp de frame `maxFrameDt = 0.1 s` para evitar espiral de la muerte.
- **Se dibuja entre ticks (`src/game/FrameBlend.ts`):** la pantalla puede ir a 90 o 120 Hz. Jugadores, plataformas y trampas se dibujan en un punto intermedio entre los dos últimos ticks, nunca en el último tal cual, o irían a tirones en los dos móviles. `simTick` puede llegar con decimales al `Renderer`.
- **A 120 Hz hay 8,3 ms por imagen:** todo lo que se mueve (también cajas y llaves) se dibuja interpolado, y lo que se repite en una zona grande se dibuja en un solo trazado (`drawSpikes`). `MainActivity` pide la frecuencia más alta de la pantalla; el menú `☰` enseña los fps y los ms por imagen. `npm run verify` comprueba 90 y 120 Hz.
- **Capas fijas en `Renderer`:** fondo, rejilla, título y bloques se dibujan una vez y se reutilizan hasta que cambia el nivel, `derived` o el tamaño. Lo que se mueva o parpadee no puede ir en ellas.
- **Host-authoritative:** solo el Host decide trampas, muertes y victoria. El Invitado ejecuta el mismo `PhysicsSim` **únicamente para predecir** (`src/game/GuestPredictor.ts`): parte de cada snapshot y repite encima los inputs que el Host aún no ha confirmado. Nunca comparar la posición actual del Invitado con la de un snapshot sin repetir esos inputs: el snapshot es más antiguo y el jugador iría a tirones.
- **Cómo ve el Invitado al Host (`src/game/PartnerView.ts`):** se dibuja lo que P1 hizo de verdad, con el retraso mínimo que absorbe la irregularidad de la red. No dibujar su posición prevista: cada giro o frenada se vería pasarse de largo y volver. La prevista solo se usa en la física y cuando uno está sobre el otro, y entonces las correcciones mueven a los dos juntos.
- **Estado nuevo en `PhysicsSim`:** si influye en ticks futuros, debe viajar en `exportNetState`/`importNetState`, o el Invitado dejará de predecir igual que el Host.
- **Game feel táctil:** *coyote time* de `100 ms` y *jump buffering* de `100 ms` obligatorios.
- **Mecánica cooperativa clave:** colisión sólida *one-way* superior entre jugadores (`P1` y `P2`) para poder subirse a la cabeza del compañero, transportando horizontalmente (y verticalmente al subir) al jugador superior con resolución contra paredes.
- **Objetos (`PhysicsSim`):** cajas que se empujan (`boxes`, `size: 2` pide a los dos), palancas (`levers`, cambian de lado al pasar) y llaves (`keys`, las lleva quien las toca y pasan al compañero al tocarse; abren su `lock`). Solo hay izquierda, derecha y salto: nada puede pedir otro botón. Su estado viaja en el snapshot (`parts[10]`).
- **Muerte y reinicio:** si cualquiera de los dos muere (pinchos o caída), incrementa el contador de muertes compartido y ambos reaparecen exactamente tras `300 ms` (`18` ticks), reseteando `trapBitmask = 0` y contadores de trampas.
- **Victoria:** exige que **ambos jugadores** estén vivos y dentro de la puerta (`goal`) simultáneamente.

## 3. Niveles 100 % declarativos (`src/levels/`)
- **PROHIBIDO** hardcodear trampas, posiciones o reglas de un nivel concreto dentro de `PhysicsSim.ts`, `TriggerEngine.ts` o `Renderer.ts`.
- **Volumen y temáticas:** `200` niveles (`theme1_dungeon.json` .. `theme5_inferno.json`), **5 temáticas × 40 niveles** (`dungeon` 1–40, `factory` 41–80, `ice` 81–120, `gravity` 121–160, `inferno` 161–200).
- **Temática sin niveles:** una entrada de `THEMES` sin niveles sale en el menú como «Próximamente» y no se puede abrir. Ahora es `jungle` (201–240). Para estrenarla: crear `theme6_jungle.json`, importarlo en `src/levels/index.ts`, añadir sus tiempos a `par-times.json`, y ampliar el generador, `verify` y los textos que dicen 200 niveles y 5 temáticas. El menú, los totales y el desbloqueo se ajustan solos.
- Cada nivel es un JSON tipado validado contra `LevelSchema.ts` con:
  - `id` (`1..200`), `themeId`, `name`, `grid` (18×32).
  - Caracteres permitidos en `grid`: `.` (aire), `#` (sólido), `I` (hielo resbaladizo), `J` (trampolín), `^` `v` `<` `>` (pinchos), `B` (botón), `G` (puerta inicial), `R` y `A` (barreras de color: las atraviesa el jugador de ese color y son macizas para el otro y para las cajas; `isSolidFor`).
  - `movingEntities`: plataformas (`platform`), sierras (`saw`), pinchos (`spikes`) y techos (`crusher`) deterministas por `tick`. Con `motion` (`once`, `strike`) esperan a su trigger, y `hidden` las esconde hasta entonces; el tick en que saltó cada una va en `trapTicks`.
  - `decoys`: puertas falsas, idénticas a la buena hasta que se descubren.
  - `lasers`: rayos horizontales/verticales cíclicos con aviso `charging`.
  - `triggers`: máximo **30** reglas por nivel (cada regla ocupa 1 bit en `trapBitmask` de 32 bits), con `delayTicks` opcional.
- **Condiciones soportadas:** `onZoneEnter`, `onButtonPress`, `onButtonRelease`, `onBothNearGoal`, `onJumpCount`, `onPlayersStacked`, `onPlayerSeparated` (se dibuja como una cuerda; solo la decide el Host), `onTimer`, `onLever`, `onKeyUsed`. `onZoneEnter` acepta `who: 'box'`. `onJumpCount` y `onPlayersStacked` aceptan `rect`: los dos deben estar en esa placa.
- **Acciones soportadas:** `removeTiles`, `spawnTiles`, `spawnSpikes`, `moveGoal`, `invertControls`, `fakeFloor`, `gravityFlip`, `swapPlayers`, `setWind`, `setTiles` (varios cambios de celdas a la vez), `sendTo` (traslada jugadores), `setRules` (salto, velocidad, salto en el aire, salto automático), `killBoth`.
- **Progreso secuencial por jugador (`src/storage/ProgressStore.ts`):** los perfiles se persisten en `localStorage` con backup/restauración JSON; ningún nivel `N` es accesible sin haber completado `N - 1`. Al conectar 2 teléfonos, ambos arrancan en el avance más retrasado `Math.min(hostUnlocked, guestUnlocked)` y ambos guardan localmente cada nivel completado.
- **Un jugador por dispositivo:** el primer arranque pide el nombre (`ProgressStore.needsName`) antes de la Portada y no vuelve a pedirlo; se cambia en Opciones → Perfil. Es el nombre que se envía en `E|PRG`. En Local 2J todo se guarda en ese perfil: no hay perfil de J2. Quien actualiza con el nombre genérico `Jugador N` también lo elige una vez, sin perder progreso.
- **Estrellas:** superar el nivel, superarlo sin morir y hacerlo dentro del tiempo objetivo (`src/levels/par-times.json`, generado a partir de las soluciones por `scripts/levelgen/par.ts`). Se calculan de los récords guardados y pueden ganarse en intentos distintos.
- **Estadísticas por nivel:** muertes, tiempo jugado y veces superado, sumando los intentos abandonados. Solo se guardan en el dispositivo; no se envían a ningún servicio.
- **Cero spoilers tras el tutorial:** solo los niveles `1–3` tienen `subtitle` breve; del nivel `4` al `200` está **prohibido** poner pistas o carteles de aviso (`CONTROLES INVERTIDOS`, `VIENTO`, `GRAVEDAD`, etc.) en el lienzo.
- **Flujo de pantallas obligatorio:** Portada (`Jugar`) → Opciones de juego → Partida con HUD limpio (botón `☰`, pings cooperativos `1/2/3`, sin selector directo de nivel) → `Niveles` → Temáticas (5) → Cajitas (40 por temática).
- **Niveles generados, no editados a mano:** `npm run generate-levels` escribe los cinco JSON y `scripts/level-solutions.json`. Para cambiar niveles se toca `scripts/levelgen/` (`doors.ts` las 40 series, `gags.ts` y `obstacles.ts` engaños y obstáculos, `teamwork.ts` piezas para dos, `layouts.ts` recorridos y finales, `rooms.ts` salas que no son un pasillo, `select.ts` selección y curva de dificultad, `tutorial.ts` niveles 1–3) y se regenera; el resultado es siempre el mismo.
- **Estilo Level Devil:** la sala parece fácil y traiciona. Los niveles van en series de 5 salas con una idea: la primera la presenta y las siguientes la retuercen o usan en contra lo aprendido. Los mapas son propios, nunca copias de los de Level Devil.
- **Variedad obligatoria:** cada serie tiene su propia idea. `npm run verify` falla si una pieza sale en más de `14` salas, si más de `120` de las 197 son pasillos, si menos de `110` necesitan a los dos jugadores o si tres salas especiales seguidas repiten recorrido.
- **Una sala es una línea de `doors.ts`:** `recorrido: piezas en orden > final`; `+cuerda` ata a los jugadores. Si no cabe o no engaña, el generador lo dice con el número de nivel.
- **Ningún nivel se pasa sin pensar:** `npm run verify` prueba 36 formas de correr y saltar hacia la puerta (`naive.ts`) y falla si alguna termina un nivel tras el tutorial, o si más del 5 % de 300 jugadores que saltan a ritmos al azar lo consiguen (`luckyRate`). El generador exige además que un jugador que solo ve lo visible muera al menos una vez.
- **Todo nivel debe poder terminarse:** cada uno guarda partidas ganadoras (inputs por tick) que `npm run verify` reproduce con `PhysicsSim`, también con los papeles de P1 y P2 cambiados (salvo en los recorridos de `APART`, donde cada uno sale de un sitio). Si se tocan la física, los triggers o un nivel, hay que regenerar.
- **Todo nivel debe ser distinto:** `npm run verify` rechaza mapas con menos de `50` celdas de diferencia (`40` dentro de una serie, contando espejos) o con la misma serie de trampas, y exige que la dificultad media suba.
- **Más largo = más plantas, no más ancho:** la pantalla es fija, sin cámara. Nada jugable por encima de la fila 2 ni suelo por debajo de la 14 en las esquinas, porque ahí están el HUD y los botones táctiles.
- **Determinismo compartido:** `deriveLevelState(level, trapBitmask)` debe ser una función pura reutilizada por Host e Invitado para reconstruir exactamente el mismo mapa de bloques, pinchos, `fakeFloor`, posición de puerta e inversión de controles.
- **Alturas de salto de referencia (al diseñar nuevos niveles):**
  - Jugador `22 × 26` px, `MOVE_SPEED = 195 px/s`, `GRAVITY = 1350 px/s²`, `JUMP_VELOCITY = -470 px/s`.
  - Salto individual máximo: `~81.8 px` (`2.72` bloques). Alcanza desniveles de 2 bloques con holgura; un muro de 3 bloques (`90 px`) **requiere** subirse a la cabeza del compañero (`26 + 81.8 = 107.8 px`).

## 4. Interfaz y controles
- **Interfaz (`renderUI` en `main.ts`):** tres capas (pantalla, ventana y aviso) que solo tocan el DOM si su contenido cambia. Lo que se escribe en un campo se guarda en el estado en el evento `input`; si no, se pierde al redibujar.
- **Volver atrás:** el botón atrás de Android (`MainActivity` → `window.ldcoopBack`) y Escape pulsan el botón marcado con `data-back` de la ventana abierta. Toda pantalla nueva debe marcar el suyo.
- **Segundo plano:** al ocultarse la app se pausa la partida y se abre el menú. El aviso de versión nueva espera a estar en el menú principal: nunca tapa una partida ni una conexión en curso.
- **Teclado del móvil:** en horizontal tapa media pantalla, así que las ventanas con campos llevan `name-screen` (arriba). No activar `captureInput` de Capacitor: con él se pierden tildes y eñes.
- **Táctil multitouch real (`src/input/TouchControls.ts`):** `PointerEvent` con seguimiento independiente por `pointerId`. Esquina inferior izquierda: Izquierda / Derecha. Esquina inferior derecha: Salto. Mantener `touch-action: none` y `user-select: none`.
- **Teclado PC (`src/input/KeyboardControls.ts`):** en modo Local 2J, `WASD` (+ `Space`) controla a P1 y las Flechas controlan a P2. En modo Online/Nearby desde PC, ambos esquemas mueven al jugador propio.

## 5. Capa multijugador desacoplada (`src/net/`)
- Todo transporte implementa `GameTransport.ts`.
- **Protocolo compacto en texto plano terminado en `\n`:**
  - Invitado → Host (cada tick, o cada dos si `everyTick` es falso): `I|<left>|<right>|<jump>|<primerTick>|<inputs sin confirmar, un dígito por tick>\n`. El Host aplica uno por tick (`InputQueue.ts`).
  - Host → Invitado (misma frecuencia): `S|<p1x>,<p1y>,<p2x>,<p2y>|<trapBitmask>|<tick>|...\n` seguido del resto del estado de la simulación (`encodeSnapshot`). Los campos nuevos se añaden al final: la v1.3.0 y anteriores ignoran lo que no conocen, y con ellas el Invitado solo interpola.
  - Ambos van por `sendFast` (pueden perderse o desordenarse); los eventos, por `send` (garantizado). Con la red atascada, lo que va por `sendFast` se descarta o se sustituye por lo más reciente: nunca debe hacer cola.
  - Eventos fiables: `E|LVL|<id>\n`, `E|DIE|<deaths>|<jugador>|<x>|<y>\n`, `E|WIN|<ticks>\n`, `E|VER|<version>\n`, `E|RST\n`, `E|BYE\n` (salida a propósito: el otro vuelve al menú sin esperar reconexión), `E|PRG|<unlockedLevel>|<name>\n`.
- **Online (`PeerJSTransport.ts`):** WebRTC DataChannel vía PeerJS con código corto de 4 letras (`ldcoop-` como prefijo interno), más un segundo canal sin reenvíos para `sendFast`.
- **Versiones:** cada móvil envía `E|VER` siempre antes de `E|PRG`. Si llega `PRG` sin `VER`, el otro lleva la v1.3.1 o anterior. Si no coinciden, se pausa y se avisa, pero se puede jugar.
- **Reconexión (`Reconnector.ts`, `startReconnectWindow` en `main.ts`):** 120 s con un plazo único que ningún fallo alarga. El corte se detecta por el cierre del canal o por 6,5 s sin recibir nada (`onLinkSilent`), porque WebRTC puede tardar medio minuto en avisar.
  - La sala se reabre con el mismo código **y el mismo token** (`PeerRoom`): tras un corte el servidor sigue dando el código por ocupado y sin el token lo rechaza.
  - Todo intento tiene plazo, también en Nearby (`rejoin`): la radio o el servidor pueden no contestar nunca. Al recuperar una partida los plazos son más cortos que al entrar por primera vez.
  - Cada intento usa un transporte nuevo; los avisos de un transporte ya cerrado no deben llegar a la partida.
  - Al volver, el Host repite `E|WIN` si el nivel estaba ganado, por si el corte se lo llevó.
- **Cortes breves (`GameSession.update`):** sin inputs del Invitado durante 0,4 s, el Host para el mundo para que P2 no muera sin control; a los 0,75 s los dos avisan con «Esperando señal». Cuentan los inputs y snapshots, no los latidos. El Invitado parado debe seguir enviando inputs, o ninguno arrancaría.
- **Segundo plano:** una conexión que empieza o vuelve con la app oculta deja la partida en pausa. Al volver a la app se pregunta al otro móvil y se le dan 2 s para contestar.
- **Offline sin cobertura (`NearbyTransport.ts` + `CoopNearbyPlugin.java`):** Google Nearby Connections con `Strategy.P2P_POINT_TO_POINT`, gestión de permisos Android 10–15+ y `acceptConnection` automático. En navegador web (`!Capacitor.isNativePlatform()`), mostrar aviso limpio sin romper la UI. Se envía cada tick solo cuando Nearby ya ha pasado de Bluetooth a Wi-Fi.
- **Wi-Fi en baja latencia:** mientras hay partida, `setWifiLowLatency` mantiene despierta la radio (`WifiLock`); hay que soltarlo siempre al desconectar.
- **Diagnóstico:** el menú `☰` muestra el camino de los datos (`route()`) y la ida y vuelta medida con los latidos.
- **Pruebas de red:** `npm run verify` juega los 200 niveles con retraso simulado (`scripts/verify-net.ts`) y prueba cortes, segundo plano y reconexión con las clases reales y una red falsa (`scripts/netplay/`). Probar con dos pestañas en el mismo ordenador no sirve: no hay retraso.

## 6. Android y auto-actualización
- **Capacitor:** v6 (compatible con JDK 17 y Android SDK 34).
- **Orientación y pantalla:** `sensorLandscape` estricto y modo pantalla completa inmersiva (`WindowInsetsControllerCompat`).
- **Plugins Java locales:** `CoopNearbyPlugin.java` y `AppUpdaterPlugin.java` registrados en `MainActivity.java` **antes** de `super.onCreate(savedInstanceState)`.
- **FileProvider:** reutilizar el `androidx.core.content.FileProvider` generado por Capacitor (`${applicationId}.fileprovider`) ampliando `res/xml/file_paths.xml`; no duplicar `<provider>` en `AndroidManifest.xml`.
- **Auto-actualización (`src/updater/GitHubUpdater.ts`):**
  - Comprobación silenciosa al arrancar (solo si `navigator.onLine`, timeout `4 s`, sin bloquear el menú) y manual mediante botón `"Buscar actualizaciones"`.
  - Comparación SemVer real contra `releases/latest` de GitHub.
  - Descarga con eventos `downloadProgress` (`0–100 %`), permiso `REQUEST_INSTALL_PACKAGES` y fallback automático a `ACTION_MANAGE_UNKNOWN_APP_SOURCES` o navegador.
- **CI/CD:** `.github/workflows/release-apk.yml` publica `level-devil-coop-v<VERSION>.apk` en cada tag `v*.*.*` o `workflow_dispatch`, firmando con release keystore si los 4 secretos existen o compilando `assembleDebug` como respaldo. Antes ejecuta `npm run verify`: si falla, no se publica nada. `check.yml` hace esas pruebas y compila el código Android en cada pull request, sin publicar.
