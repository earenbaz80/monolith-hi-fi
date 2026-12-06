# Publicar el 1.0.4 (pendiente)

Estado al 2026-12-06: el build esta hecho y probado en el telefono, pero **no hay
release `v1.0.4`**. El feed local (`public/version.json`) ya apunta a
`releases/download/v1.0.4/app-release.apk` y registra su sha256, asi que la
referencia es la correcta: lo que falta es que ese asset exista con estos bytes.

| | |
|---|---|
| APK | `android/app/build/outputs/apk/release/app-release.apk` |
| bytes | 4 233 652 |
| sha256 | `7374a00c61f862c4065afcd3635a99e082fe7630413489f298698900d21b9c17` |
| versionCode / versionName | 6 / 1.0.4 |
| firma | `507dd1376ba6240eba9abf5bb7a2008af23509105241342557d3984635af46fb` |

El feed es lo que consulta el APK instalado
(`raw.githubusercontent.com/earenbaz80/monolith-hi-fi/main/public/version.json`),
y el sha que muestra el panel es el que el usuario va a comparar contra el archivo
que baje. Si el asset no coincide, la actualizacion se ofrece y entrega otro
binario: por eso el orden de abajo no es negociable.

## Antes de publicar

- [ ] La verificacion en el Fold esta cerrada: biblioteca de 13 591 pistas
      restaurada y exportacion completa revisada en Descargas.
- [ ] `npm run verify` y `npm run check:versions` en verde sobre el commit que se
      va a publicar.

## Pasos

1. Crear el release `v1.0.4` (borrador primero) y subir `app-release.apk`; el
   nombre del asset tiene que ser exactamente `app-release.apk`, porque la URL del
   feed no lo elige: `.../releases/download/v1.0.4/app-release.apk`.
2. Verificar el asset ya subido, no el archivo local. Con el release en borrador
   todavia no sirve el camino anonimo: los assets de un draft piden
   autenticacion y la URL es `releases/download/untagged-.../app-release.apk`,
   no la `v1.0.4` del feed, asi que un `curl` sin credenciales y
   `npm run check:release` fallan con 404 aunque el archivo este bien. Aca se
   verifica con `gh`, que usa la cuenta del repo:

   ```sh
   gh release view v1.0.4 --json assets \
     --jq '.assets[] | {name, size, digest}'   # digest: sha256:7374a00c…41e97

   gh release download v1.0.4 --pattern app-release.apk --dir /tmp/rel104
   sha256sum /tmp/rel104/app-release.apk      # 7374a00c…41e97
   rm -rf /tmp/rel104
   ```

   Tienen que coincidir el `digest` del release, el `sha256sum` de la descarga y
   el `android.sha256` de `public/version.json`.
3. Publicar el release (quitar el borrador).
4. Recien con el asset publico, correr el guard contra el feed:

   ```sh
   npm run check:release
   ```

   Baja `android.downloadUrl` sin autenticacion, como lo va a hacer el usuario, y
   falla con el motivo si el asset no existe o no coincide con el sha del feed.
   Antes de publicar el release este paso no puede pasar: no es un problema del
   asset.
5. Recien ahora empujar `main`: el commit lleva `public/version.json` con
   `versionCode 6` y ese sha. Empujar antes deja el feed ofreciendo un asset que
   todavia no esta.
6. Esperar unos minutos: `raw.githubusercontent.com` cachea. El chequeo agrega un
   `_ts`, pero la copia puede tardar igual.
7. En el telefono: Ajustes → Acerca de → **Jetzt prüfen** (el auto-chequeo espera
   24 h desde el ultimo resultado guardado). Tiene que mostrar la actualizacion,
   las notas y el sha, y bajar el asset verificado en el paso 2.

## Por que el sha tiene que subirse junto

El APK empaqueta su propia copia de `public/version.json`, asi que no puede
contener su propio hash: se compila con la copia sin `sha256` y el sha se registra
despues en el archivo servido. Si se recompila sin repetir ese paso, el feed queda
con el sha de un build anterior y el chequeo del usuario no cierra.
