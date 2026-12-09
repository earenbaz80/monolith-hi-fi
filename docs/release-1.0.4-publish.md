# Publicar el 1.0.4 (pendiente)

Estado al 2026-12-07: el build esta hecho e instalado en el telefono, y
`public/version.json` ya registra su sha256 y su tamano. El release `v1.0.4`
existe como **borrador** con este APK subido y el cuerpo regenerado desde el doc:
`npm run check:draft` pasa y la verificacion de biblioteca en el Fold esta
cerrada. Falta crear el tag (paso 4), publicar el release y recien despues
empujar `main`, que va varios commits adelante de `origin/main`.
El tag `v1.0.4` todavia no existe y se crea antes de publicar (paso 4), porque el
borrador quedo anotado contra `main` y publicarlo asi lo crearia en la punta
remota, que sigue siendo el 1.0.3.

El feed local (`public/version.json`) apunta a
`releases/download/v1.0.4/app-release.apk` y registra su sha256: mientras el
borrador no se publique esa URL devuelve 404, porque los assets de un draft no
son publicos y GitHub los sirve bajo `untagged-...`.

| | |
|---|---|
| release | borrador `v1.0.4`, sin tag; `app-release.apk` ya subido y verificado contra el feed (`sha256:443a5afd…eb3c1`, 4 171 364 bytes) |
| APK | `android/app/build/outputs/apk/release/app-release.apk` |
| bytes | 4 171 364 |
| sha256 | `443a5afdea654d94c512604c113eac814d1723f1b8f2660f3d5ea9eebbeeb3c1` |
| versionCode / versionName | 6 / 1.0.4 |
| firma | `507dd1376ba6240eba9abf5bb7a2008af23509105241342557d3984635af46fb` |

El feed es lo que consulta el APK instalado
(`raw.githubusercontent.com/earenbaz80/monolith-hi-fi/main/public/version.json`),
y el sha que muestra el panel es el que el usuario va a comparar contra el archivo
que baje. Si el asset no coincide, la actualizacion se ofrece y entrega otro
binario: por eso el orden de abajo no es negociable.

## Antes de publicar

- [x] La verificacion en el Fold esta cerrada: biblioteca de 13 591 pistas
      restaurada y exportacion completa revisada en Descargas.
- [x] `npm run verify` y `npm run check:versions` en verde sobre `a99f4b0`, el
      commit de este estado.
- [x] El cuerpo del borrador esta regenerado desde el doc (paso 3): ya tiene la
      vineta de Verbinden, la seccion **Dock** y el sha nuevo. `npm run check:draft`
      lo confirma junto con el digest, el tamano y las notas del feed.

## Pasos

1. El borrador `v1.0.4` ya esta creado y tiene subido este build. Si se
   recompila, se reemplaza con `--clobber`; si hay que rehacerlo desde cero, se
   crea como borrador y se sube el APK. El nombre del asset tiene que ser
   exactamente `app-release.apk`, porque la URL del feed no lo elige:
   `.../releases/download/v1.0.4/app-release.apk`.

   ```sh
   gh release upload v1.0.4 android/app/build/outputs/apk/release/app-release.apk#app-release.apk --clobber
   ```

   ```sh
   gh release create v1.0.4 --draft --title "Monolith Hi-Fi 1.0.4 (Android)" \
     --notes-file docs/release-notes-1.0.4-android.md --target main \
     "android/app/build/outputs/apk/release/app-release.apk#app-release.apk"
   ```

   `--target main` no crea el tag: lo deja anotado contra `main`, y al publicar
   GitHub lo crea en la punta de `main` **del remoto**, que todavia esta en el
   1.0.3. Por eso el tag se empuja antes de publicar (paso 4).
2. Verificar el asset ya subido, no el archivo local. Con el release en borrador
   todavia no sirve el camino anonimo: los assets de un draft piden
   autenticacion y la URL es `releases/download/untagged-.../app-release.apk`,
   no la `v1.0.4` del feed, asi que un `curl` sin credenciales y
   `npm run check:release` fallan con 404 aunque el archivo este bien. Aca se
   verifica con `gh`, que usa la cuenta del repo:

   ```sh
   gh release view v1.0.4 --json assets \
     --jq '.assets[] | {name, size, digest}'   # digest: sha256:443a5afd…eb3c1

   gh release download v1.0.4 --pattern app-release.apk --dir /tmp/rel104
   sha256sum /tmp/rel104/app-release.apk      # 443a5afd…eb3c1
   rm -rf /tmp/rel104
   ```

   Tienen que coincidir el `digest` del release, el `sha256sum` de la descarga y
   el `android.sha256` de `public/version.json`.

   Lo mismo se pide de una vez, sin bajar el asset: `npm run check:draft` lee el
   borrador con `gh` y compara su `digest` con el sha del feed, su tamano con
   `android.size`, las notas del feed con el aplanado exacto de
   `docs/release-notes-1.0.4-android.md` y el cuerpo del borrador con ese mismo doc
   tal cual. Falla con el motivo si alguna de las cuatro no coincide.
3. Refrescar el cuerpo del borrador desde el doc cada vez que el doc cambie
   despues de crear el borrador (hoy ya esta regenerado). `gh release edit`
   reescribe el cuerpo sin tocar el asset ni publicar: el release sigue siendo
   borrador.

   ```sh
   gh release edit v1.0.4 --notes-file docs/release-notes-1.0.4-android.md
   ```

   Sin este paso, la pagina del release queda con el texto anterior aunque el
   feed y el APK ya sean los nuevos. El cuerpo se sube tal cual el doc, sin
   aplanar: las lineas en blanco y las vinetas son las del archivo.

   Para confirmarlo, `npm run check:draft`: compara el cuerpo del borrador con el
   doc y, de paso, el digest, el tamano y las notas del feed. Si alguna no
   coincide, dice cual y desde que caracter.
4. Crear el tag anotado en el commit que se publica y empujarlo:

   ```sh
   npm run version:tag
   git push origin refs/tags/v1.0.4
   ```

   `version:tag` toma la version de las fuentes (cinco archivos, y falla si no
   coinciden), exige el arbol limpio y exige que `HEAD` no este detras ni haya
   divergido de `origin/main`; ir adelante es lo esperado en este orden, porque
   `main` se empuja recien en el paso 7. Antes de comparar refresca
   `origin/main`, y se niega si el tag ya existe en local o en `origin`.

   El push del tag sube tambien los commits alcanzables, pero no mueve `main`: el
   feed sigue sirviendo el 1.0.3.
5. Publicar el release sobre ese tag (quitar el borrador):

   ```sh
   gh release edit v1.0.4 --draft=false --verify-tag
   ```

   `--verify-tag` aborta si el tag no esta en el remoto, en vez de crear uno nuevo
   con la punta de `main`. Recien aca el asset pasa a ser publico y la URL del feed
   deja de dar 404.
6. Con el asset ya publico, correr el guard contra el feed:

   ```sh
   npm run check:release
   ```

   Baja `android.downloadUrl` sin autenticacion, como lo va a hacer el usuario, y
   falla con el motivo si la URL no apunta al tag de la version del feed (un feed
   1.0.4 con la URL del 1.0.3, o con la `untagged-...` de un borrador), si el
   asset no existe o si no coincide con el sha del feed. Antes de publicar el
   release este paso no puede pasar: no es un problema del asset.
7. Recien ahora empujar `main`: el commit lleva `public/version.json` con
   `versionCode 6` y ese sha. Empujar antes deja el feed ofreciendo un asset que
   todavia no esta.
8. Esperar unos minutos: `raw.githubusercontent.com` cachea. El chequeo agrega un
   `_ts`, pero la copia puede tardar igual.
9. En el telefono: Ajustes → Acerca de → **Jetzt prüfen** (el auto-chequeo espera
   24 h desde el ultimo resultado guardado). Tiene que mostrar la actualizacion,
   las notas y el sha, y bajar el asset verificado en el paso 2.

## Por que el sha tiene que subirse junto

El APK empaqueta su propia copia de `public/version.json`, asi que no puede
contener su propio hash: se compila con la copia sin `sha256` y el sha se registra
despues en el archivo servido. Si se recompila sin repetir ese paso, el feed queda
con el sha de un build anterior y el chequeo del usuario no cierra.

Ese registro es un comando, no una serie de ediciones a mano:

```sh
npm run release:build
```

Lee el APK, valida `versionName` y `versionCode` contra el feed y reescribe el
`sha256` y el `size` de `public/version.json` junto con las `notes` aplanadas del
doc, la linea `sha256: ... (N bytes)` del doc de notas y la tabla y las
referencias al sha de este runbook. Si el binario no es el build que el feed
anuncia, no escribe nada. Despues de subirlo al borrador, `npm run check:draft`
confirma que el digest, el tamano, las notas y el cuerpo coinciden.
