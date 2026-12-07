<div align="center">
<img width="1000" alt="Captura del reproductor: chasis con el dial de ganancia y panel de biblioteca" src="public/assets/readme/player.jpg" />
</div>

# Monolith Hi-Fi

Reproductor musical de alta fidelidad con estética cyber-industrial OLED: dial de ganancia táctil,
ecualizador de 10 bandas, medidor LUFS con auto-ganancia y limitador de headroom, análisis espectral
en vivo, crossfade de doble deck, sintetizador de demostración y biblioteca local persistente.

La app es 100 % cliente (sin backend): un mismo bundle de Vite se publica como app de
**Android** e **iOS** a través de Capacitor.

## Requisitos

- Node.js **20.19+** o **22.12+** (lo exige Vite 8), o Bun **1.3+**.
- Un shell POSIX (`sh`): Linux, macOS, WSL o Git Bash en Windows. Los scripts de `package.json`
  pasan por `scripts/run-node.sh`, que resuelve un Node ≥20 del `PATH` y, si no lo encuentra, usa
  Bun; por eso el mismo comando sirve con cualquiera de los dos. En PowerShell/CMD sin Git Bash
  invocá las herramientas directamente (`bunx vite build`, `bunx tsc --noEmit`, …).
- Los scripts que encadenan otros (`verify`, `cap:sync`, `desktop*`) llaman a `npm run …` por
  dentro, así que necesitan `npm` en el `PATH` aunque instales con Bun.
- El lockfile del repo es `bun.lock`: `bun install` lo respeta. `npm install` funciona, pero
  resuelve las versiones por su cuenta porque no hay `package-lock.json`.

## Desarrollo

```bash
git clone https://github.com/earenbaz80/monolith-hi-fi.git
cd monolith-hi-fi
bun install          # o npm install
bun run dev          # http://127.0.0.1:3000
```

## Verificación

```bash
bun run lint         # TypeScript estricto (tsc --noEmit)
bun run test         # Vitest: parsers, LUFS/auto-ganancia, semver, caché de metadatos
bun run build        # build de producción en dist/
bun run preview      # sirve dist/ en http://127.0.0.1:4173
bun run verify       # lint + chequeo de versiones + tests + chequeo de assets remotos
```

## Modo offline y PWA

El build de producción emite `dist/sw.js` desde un plugin de `vite.config.ts`, que recorre `dist/`
terminado y escribe el precache con la lista exacta de archivos. La app lo registra solo en
producción y de forma *best-effort*: si el navegador o el shell nativo lo rechazan (el protocolo
`app://` de Electron, por ejemplo), la app sigue funcionando igual con red.

- **Qué se precachea:** todo `dist/` menos `sw.js`: `index.html`, los chunks JS, el CSS, las 14
  fuentes, las carátulas e imágenes del bundle, `manifest.webmanifest` y `version.json`. En el
  build actual son 53 entradas, ~8,9 MB, y la instalación ocurre en el primer arranque.
- **Qué queda fuera:** el propio `sw.js` (se pide a la red para detectar una versión nueva), el audio
  importado por el usuario y su biblioteca en IndexedDB (nunca pasan por la red), las carátulas y
  letras que llegan de iTunes/MusicBrainz/lyrics.ovh (otro origen: el worker no las intercepta, así
  que sin red esas búsquedas fallan) y cualquier archivo ajeno a `dist/`. Un `fetch` que no sea
  navegación ni esté en la lista (por ejemplo `fetch('/')`) tampoco se sirve del caché: el shell se
  resuelve por navegación contra `/index.html`.
- **Chequeo de actualizaciones sin red:** `version.json` va *network-first*, así que con red siempre
  se pide a la red (el cliente además usa `cache: 'no-store'` y un `_ts`) y una versión nueva nunca
  queda congelada en caché; cuando la respuesta llega bien, el worker actualiza la copia guardada.
  Sin red, ese mismo pedido devuelve la copia cacheada en lugar de fallar, así que la app arranca y
  muestra la última versión que conocía; al volver la red, el siguiente chequeo vuelve a preguntar.
- **Manifest e instalación:** el `manifest.webmanifest` viaja dentro del bundle y declara
  `standalone`, `start_url` y `scope` en `./`, con iconos de 192, 512 y un maskable de 512; en las
  apps de Android e iOS lo consume el WebView de Capacitor. Un service worker solo se registra si el
  bundle se sirve por **HTTPS o `localhost`**, así que al revisar el build en un navegador hay que
  usar `bun run preview` (`http://127.0.0.1:4173`). Cada build nuevo cambia el hash de la caché y
  `activate` borra las anteriores, así que un deploy no deja dos versiones mezcladas.

## Estructura

| Ruta | Contenido |
| --- | --- |
| `src/audio/hifiEngine.ts` | Cadena Web Audio: doble deck, EQ, warmth, auto-ganancia, compresor, analizador, planificador del sintetizador |
| `src/components/` | Chasis (deck), pantalla OLED, biblioteca, ecualizador, espectro, letras, ajustes |
| `src/hooks/` | `usePlaybackQueue` (motor, cola y transporte), `useLocalLibrary` (importación, carpetas, carátulas/letras), `useEqSettings`, Media Session |
| `src/services/` | IndexedDB de la biblioteca, escaneo de carpetas, rehidratación, metadatos online, actualizaciones |
| `src/utils/` | Metadatos ID3/APIC/USLT, parser LRC, medición LUFS (BS.1770), detección de plataforma |
| `src/i18n/` | 12 idiomas en chunks separados (`locales/*.ts`), inglés como default y fallback estático |
| `electron/` | Shell de escritorio (`main.cjs` + `preload.cjs`) con protocolo propio `app://monolith` |
| `android/`, `ios/` | Proyectos nativos generados por Capacitor |
| `docs/push-ssh.md` | Cómo está configurado el push por SSH en la máquina de desarrollo (clave, `core.sshCommand`, verificación) |
| `.github/workflows/verify.yml` | GitHub Actions: `npm run verify` en cada push y pull request |
| `src/services/serviceWorker.ts` | Registro del service worker offline (solo producción, best-effort) |
| `public/manifest.webmanifest` | Manifest del bundle: `standalone`, scope, iconos 192/512/maskable |

## Notas de arquitectura

- **Biblioteca local:** las pistas importadas desde una carpeta vinculada guardan solo la ruta
  relativa; al arrancar se rehidratan desde el *directory handle* (`libraryRehydrator.ts`) y, si el
  permiso caducó, la UI ofrece reconectar en lugar de duplicar audio en IndexedDB. Cada rescan
  marca como faltantes las pistas cuyo archivo ya no está en la carpeta y las revincula solas
  cuando el archivo reaparece (por ruta o por firma, si se movió dentro de la carpeta). La
  identidad de cada archivo es `nombre::tamaño::fecha de modificación`, pero la fecha sola no
  basta para hablar de edición: copiar o mover un archivo la cambia sin tocar sus bytes. Se relee
  solo cuando además cambió el tamaño, y si un rescan encuentra más de 10 archivos así la UI pide
  confirmación antes de releerlos (la operación reemplaza los `objectUrl` y puede cortar la
  reproducción). Las firmas viejas `nombre::tamaño` se actualizan en el lugar sin duplicar la pista.
  Un archivo movido dentro de la carpeta se reconoce por nombre y tamaño, la misma regla que el
  reubicado, porque copiar y borrar cambia el mtime: la pista cambia de ruta en vez de quedar
  faltante mientras el archivo entra como una segunda fila. El pase de presencia corre antes del
  import justamente para que ese archivo no se vuelva a importar (`libraryPresence.ts`).
  Los `.lrc` de la carpeta entran en el mismo diff (`lyricsSidecar.ts`): se adjuntan si aparecen, se
  refrescan si su firma cambia y se limpian si se borran, recordando en la pista la ruta y la firma
  del sidecar que aportó la letra. Import, refresco y borrado usan la misma regla de emparejado
  (nombre idéntico o uno contenido en el otro, sin decidir si hay ambigüedad), así que un `.lrc` con
  nombre aproximado también se actualiza; cada pasada sólo toca las pistas de la carpeta escaneada
  (o las que no tienen carpeta), nunca las de otra. Los `.lrc` se decodifican como UTF-8 y, si los bytes no lo
  son, como Windows-1252 (o UTF-16 cuando el BOM lo indica): las letras descargadas suelen venir en
  esa codificación y con `file.text()` los acentos llegaban rotos. Las pistas marcadas como faltantes se pueden quitar en bloque
  desde el panel (con confirmación): la acción borra su registro y las saca de las listas y de
  recientes en un solo paso (`libraryCleanup.ts`). Si la carpeta vinculada cambia de ruta y se
  vuelve a elegir, las pistas faltantes se reubican emparejándolas por nombre y tamaño
  (`libraryRelocation.ts`) y conservan su id, así que listas e historial siguen apuntando a ellas.
  Quitar una carpeta vinculada pregunta qué hacer con sus pistas: si se elige quitarlas, se borran
  con su registro, sus listas y el historial (`selectFolderTrackIds`), en lugar de quedar sin
  carpeta y fuera de todo escaneo; la otra opción las deja en la biblioteca tal cual.
  La cola de reproducción saltea las pistas faltantes al avanzar, retroceder o barajar
  (`utils/playbackQueue.ts`), en lugar de entregarle al motor un archivo que ya no está, y pedir
  una pista faltante (fila, traspaso desde la biblioteca, play sobre la actual) salta a la siguiente
  disponible de la cola; una pista que sí está se reproduce igual que siempre.
- **Salud de la biblioteca:** el panel suma los fallos que un import no muestra en su lugar:
  escrituras rechazadas por IndexedDB (cuota, modo privado), la cuota usada con sus umbrales de
  aviso (`navigator.storage.estimate()`) y las pistas cuya duración es el relleno de 180 s porque
  el archivo no se pudo leer (`durationEstimated`, que se limpia cuando un refresco sí lee la
  duración real). Umbrales, formato y conteo son lógica pura en `libraryHealth.ts`.
- **Búsqueda y filtros:** el buscador cubre título, artista, álbum, nombre del archivo y ruta
  relativa, sin distinguir mayúsculas ni acentos; los filtros rápidos dejan sólo faltantes, sin
  carátula o sin letra, y se combinan entre sí y con el texto (`librarySearch.ts`). El nombre del
  archivo sale del campo `fileName` del import, del último segmento de la ruta o, en registros
  viejos, del nombre que quedó escrito en la nota.
- **Protocolo de Galaxy Buds (capa pura):** codec de trama `FD | largo(2 LE) | msgId | payload |
  CRC16-XMODEM (2 LE) | DD` con resincronización sobre un stream sin límites de mensaje, parsers
  de estado `0x60`/`0x61`/`0x77` y tabla de capacidades por modelo en `budsProtocol.ts`. Los
  offsets de batería son los publicados y verificados en hardware por terceros; lo que todavía no
  está confirmado (modo de ruido, `coupled`/`primary`, `placement`) se devuelve como número crudo
  junto al payload completo, para que el spike lo confirme en vez de que este módulo lo adivine.
  Los fixtures de `tests/fixtures/budsFrames.ts` dicen de dónde salen: los del layout documentado se
  generan desde el código, y hay dos capturas reales de `0x61` guardadas con su `source` —la del
  gist de timschneeb, con su CRC `0xF30F` y los 21 bytes del cable, y la de un Buds 3 Pro (SM-R630,
  rev 4, EQ custom)— que se verifican por CRC, re-encodeo byte a byte contra la trama y parseo de
  los offsets.
- **Auto-ganancia:** el boost se limita al headroom real que queda hasta −0.8 dBFS (máximo +9 dB),
  así que subir el nivel nunca recorta picos.
- **Sintetizador:** planificador con lookahead (25 ms de tick, 120 ms de ventana) y re-anclaje en
  cada `seek`, en vez de acumular tiempo en el render.
- **Rendimiento:** los paneles pesados (`LibraryPanel`, `EqPanel`, `SpectrumConsole`, `LyricsPanel`,
  `SettingsModal`) y los 12 idiomas se cargan con `import()`; los canvas detienen su bucle RAF en pausa.
  El import de una carpeta corre en lotes acotados (6 a la vez, `services/importBatch.ts`) con progreso
  visible y botón de cancelar, en vez de disparar todas las sondas de metadatos a la vez.
- **Seguridad:** `contextIsolation` activo, sin `nodeIntegration`, CSP estricta en el build y
  protección contra *path traversal* en el protocolo `app://`.

## Release

La versión está escrita en cinco archivos y nada la deriva de otro lugar: `package.json`,
`src/config/appInfo.ts`, `public/version.json`, `versionName`/`versionCode` de
`android/app/build.gradle` y `MARKETING_VERSION`/`CURRENT_PROJECT_VERSION` de
`ios/App/App.xcodeproj/project.pbxproj` (Debug y Release). No hay workflow que la inyecte al
archivar, así que esos valores **son** lo que publica la tienda. `version:bump` los actualiza todos
en un paso y después corre el chequeo, así que un release no depende de acordarse del quinto archivo.

```bash
bun run version:bump -- 1.0.2 --notes "Icono nuevo y arranque sin parpadeo"   # build = actual + 1, fecha = hoy
bun run version:bump -- 1.0.2 --notes-file docs/notas-1.0.2.md                # las notas desde un archivo
bun run version:bump -- 1.0.2 --notes "..." --build 3                         # build explícito
bun run version:bump -- 1.0.2 --notes "..." --date 2026-12-01
```

- **`<versión>`** es semver `MAJOR.MINOR.PATCH` (`1.0.2`, `2.0.0-rc.1`); `banana`, `1.0` o `1.0.1.0`
  se rechazan sin tocar ningún archivo.
- **`--build`** es el número de build, un entero `>= 1`. Por defecto sube el actual + 1, que es lo
  que exigen Play y App Store en cada subida: **tiene que crecer siempre**, aunque la versión visible
  no cambie (un reintento de subida también necesita uno nuevo).
- **`--date`** fija `releaseDate` de `version.json` (`YYYY-MM-DD`); sin flag usa la fecha de hoy.
- **Las notas son obligatorias** (`--notes` o `--notes-file`) y el script las escribe en
  `public/version.json`: sin notas se niega a bumpear, porque dejar el texto de la versión anterior es
  justo lo que ve el usuario en el aviso de actualización. Un archivo se aplana a una línea (los
  saltos y espacios repetidos pasan a un espacio) y una nota vacía también se rechaza.

Al terminar, el propio script corre `npm run check:versions` y falla si el resultado no es coherente
(versión malformada, fuentes desalineadas o build no válido), así que no hace falta confiar en que
se escribió bien. `bun run verify` incluye ese mismo chequeo, y el workflow `Verify` lo corre como
paso propio antes de los tests.

Además imprime el bloque de cierre con la versión recién escrita ya rellenada (commit, `git tag -a
vX.Y.Z`, `version:tag` y los `push`), para no copiar números del README a mano ni que el tag termine
con la versión anterior.

Cierre de un release:

```bash
bun run verify                        # check de versiones + tests + assets
bun run cap:sync                      # build y copia a android/ e ios/
git add package.json public/version.json src/config/appInfo.ts android/app/build.gradle ios/App/App.xcodeproj/project.pbxproj
git commit -m "chore(release): 1.0.2"
bun run version:tag                   # tag anotado v1.0.2 en HEAD, sin empujarlo
git push origin refs/tags/v1.0.2
git push origin main                  # recién después de publicar el release y pasar check:release
```

`version:tag` arma el tag a partir de la versión que ya dicen las fuentes, así que no se puede
escribir un número que no coincida. Antes de crear nada exige tres cosas: que `check:versions` pase
(las cinco fuentes coinciden y son válidas), que el árbol esté limpio (un tag describe un commit, no
el estado de la máquina) y que `HEAD` no esté detrás ni haya divergido de `origin/main` (un tag sobre
un commit que el remoto no tiene en su historia no lo ve nadie y no se puede corregir sin reescribir
historia; uno divergente taguearía un árbol que no es el publicado). Estar adelante es lo normal: el
release se publica antes de empujar `main`, que es la copia desde la que se sirve el feed. Si el tag
ya existe, en local o en `origin`, se niega en vez de moverlo. El push queda a mano, como último paso.

Con `--offline` no refresca `origin/main` antes de comparar; sirve para trabajar sin red, a costa de
comparar contra la referencia local.

## Empaquetado nativo

### Android

Requiere JDK 21 y Android SDK con `ANDROID_HOME` apuntando a su raíz. Android Studio escribe
`android/local.properties` (ignorado por git) al abrir el proyecto; si compilás solo por línea de
comandos, definí `ANDROID_HOME` en el entorno. En Windows usá `gradlew.bat` en lugar de `./gradlew`.

```bash
bun run cap:sync        # build + copia dist/ al proyecto nativo
bunx cap open android   # abre Android Studio, o: cd android && ./gradlew assembleDebug
```

### iOS

Requiere macOS con Xcode y CocoaPods; el proyecto ya lleva `UIBackgroundModes: audio`,
`UIFileSharingEnabled` y `LSSupportsOpeningDocumentsInPlace` en `ios/App/App/Info.plist`.

```bash
bun run cap:sync
bunx cap open ios
```

### Escritorio (Electron)

El `electron/` del repo y los scripts `desktop*` sirven para abrir el bundle en una ventana de
escritorio mientras se desarrolla. No es un destino de publicación: lo que se distribuye son las
apps de Android e iOS.

## Límites conocidos

- `showDirectoryPicker` no existe en los WebView de Android/iOS: la biblioteca por carpetas
  vinculadas es una función de navegador/escritorio. En móvil se importan archivos sueltos (se
  guardan en IndexedDB).
- El audio en segundo plano en móvil necesita un plugin nativo (servicio en primer plano en Android,
  `AVAudioSession` en iOS); la cadena Web Audio se suspende al pasar la app a segundo plano.
- iOS solo se compila en macOS; Android necesita JDK/SDK en el `PATH`.
- Las carátulas de demostración pesan ~900 KB cada una; si el repositorio crece, conviene
  recomprimirlas a WebP.
- Las esquinas cortadas del UI dependen de `corner-shape` (Chrome 139): el WebView del teléfono y
  Electron lo tienen. En un motor anterior los recuadros caen a esquinas rectas —nunca redondeadas—
  por el bloque `@supports not` de `src/index.css`, así que el corte se pierde pero el diseño no
  cambia de lenguaje.

## Privacidad

Sin backend ni telemetría. La biblioteca vive en IndexedDB del dispositivo. Las búsquedas de
carátulas y letras salen solo cuando el usuario las pide, hacia iTunes Search, MusicBrainz,
Cover Art Archive, LRCLIB y lyrics.ovh; las respuestas se cachean con un tope de entradas.

## Licencia

MIT © 2026 Edel Arencibia Baez. Ver [LICENSE](LICENSE).
