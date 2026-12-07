# Push por SSH

Cómo está configurado el push de este repo desde la máquina de desarrollo. Nada de esto
viaja con el clon: la clave y `core.sshCommand` viven en esa máquina, y el remoto en `.git/config`.

## Clave

| | |
| --- | --- |
| Privada | `~/.ssh/id_ed25519_monolith_hifi` (permisos `600`) |
| Pública | `~/.ssh/id_ed25519_monolith_hifi.pub` |
| Tipo | `ed25519` con `-a 100`, sin passphrase (para que el push no pida nada) |
| Comentario | `edelarencibiabaez@gmail.com`, el email de la cuenta |
| Fingerprint | `SHA256:ulbiupq4YDrxZ1y1Jh8MKvSZ9BhUUO8QSHIRJicpSpg` |
| Alta | **deploy key del repo** (no clave de cuenta): id `171376510`, con permiso de escritura |

Clave pública, para volver a darla de alta:

```
ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAICOtdkCIIzcioyzmv4DZXqbvNBihgiJHHTGsCaHcoLzS edelarencibiabaez@gmail.com
```

### Esta identidad es del repo, no de la cuenta

La clave está cargada como **deploy key de `monolith-hi-fi`**, así que GitHub la asocia al
repositorio y no a `earenbaz80`. La diferencia importa:

- `ssh -T git@github.com` responde `Hi earenbaz80/monolith-hi-fi!`: eso confirma que la clave
  funciona **para este repo**, no que la cuenta tenga SSH configurado.
- No da acceso a ningún otro repositorio de la cuenta, ni permite clonar o pushear otros.
- En GitHub aparece en *Settings → Deploy keys* **del repo**, no en *Settings → SSH and GPG keys*
  del perfil. Si se borra esa deploy key, el push desde esta máquina deja de funcionar aunque la
  clave local siga intacta.
- Al revés: si algún día se carga la misma clave como clave de cuenta, `ssh -T` pasa a responder
  `Hi earenbaz80!` y la deploy key se puede quitar sin perder acceso.

## Configuración del repo (solo local)

```
[remote "origin"]
	url = git@github.com:earenbaz80/monolith-hi-fi.git
[core]
	sshCommand = ssh -i /home/edel/.ssh/id_ed25519_monolith_hifi -o IdentitiesOnly=yes
[user]
	email = edelarencibiabaez@gmail.com
```

Se aplica con:

```bash
git remote set-url origin git@github.com:earenbaz80/monolith-hi-fi.git
git config core.sshCommand "ssh -i $HOME/.ssh/id_ed25519_monolith_hifi -o IdentitiesOnly=yes"
```

`IdentitiesOnly=yes` obliga a usar solo esa clave e ignora las que tenga cargadas el agente SSH,
así el repo no depende de qué otras identidades haya en la máquina. La configuración es local al
repo a propósito: no cambia el comportamiento de ningún otro proyecto.

El host `github.com` ya está en `~/.ssh/known_hosts`, así que la primera conexión no pregunta por
la huella del servidor.

## Verificar antes de empujar

```bash
ssh -T git@github.com          # debe responder: Hi earenbaz80! You've successfully authenticated...
git ls-remote origin           # debe listar refs (o salir vacío si el remoto aún no tiene commits)
git push -u origin main
```

Si `ssh -T` responde `Permission denied (publickey)`, la clave no está dada de alta. Hay dos formas
de darla de alta y la dirección del `ssh -T` te dice cuál se usó: como **deploy key del repo**
(Settings → Deploy keys, con *Allow write access*), y entonces responde
`Hi earenbaz80/monolith-hi-fi!`, o como **clave de cuenta** en
<https://github.com/settings/ssh/new> con tipo *Authentication key*, y entonces responde
`Hi earenbaz80!`. Sin una de las dos el push falla aunque la clave local esté bien formada.

## Recrear en otra máquina

```bash
ssh-keygen -t ed25519 -a 100 -C "edelarencibiabaez@gmail.com" -f ~/.ssh/id_ed25519_monolith_hifi -N ""
git remote set-url origin git@github.com:earenbaz80/monolith-hi-fi.git
git config core.sshCommand "ssh -i $HOME/.ssh/id_ed25519_monolith_hifi -o IdentitiesOnly=yes"
```

Después hay que cargar la **nueva** pública en GitHub: dos claves distintas con el mismo comentario
son válidas, pero la privada de la otra máquina no sirve para autenticar esta.

## Estado

Este estado es el del 1.0.3 al 5-dic; el del 1.0.4 vive en `docs/release-1.0.4-publish.md`.

Al 5-dic-2026 el último push dejó `origin/main` en `cb6c21f`: son **115 commits** encima del push
anterior (`c24690c`) —106 al cerrar el release 1.0.2 y 9 más entre el chequeo de actualización del
APK, el release 1.0.3 y los ajustes de este documento—. Encima de eso quedan **dos commits de docs
sin empujar**: éste y el que ya estaba en `a6ff017`.

| ref | commit | fecha | qué |
| --- | --- | --- | --- |
| `origin/main` | `cb6c21f` | 5-dic 20:36 | último push: "docs(push-ssh): el apk y el pendiente del release 1.0.3, al dia"; 115 commits desde `c24690c` (9 desde `588835f`) |
| `main` local | `a6ff017` + esta puesta al día | 5-dic 21:08 | dos commits de `docs/push-ssh.md` sobre `origin/main`, sin empujar |
| tag `v1.0.1` | `2268cf2` | 28-nov | release publicada (`versionCode 2` / `versionName 1.0.1`) |
| tag `v1.0.2` | `588835f` | 5-dic 12:27 | release publicada (`versionCode 3` / `versionName 1.0.2`), tag anotado `ed382bb` en el mismo commit; APK `app-release.apk` sha256 `201424be3650089004e1dcf299a01a9d902fe709bc7633122ba4a60518968d37` |
| tag `v1.0.3` | `0cd2be2` | 5-dic | release publicada (`versionCode 4` / `versionName 1.0.3`), tag anotado `30c9ab0`; APK `app-release.apk` sha256 `cb8ef8ab1ad63ec743c926ef66959255d6e638abfc9471a96ceececd717e045e` |

Verificado con `git ls-remote origin` el 5-dic: `refs/heads/main` responde `cb6c21f`, `refs/tags/v1.0.1`
sigue en `76763a9` (anotado, apunta a `2268cf2`), `refs/tags/v1.0.2` en `ed382bb` (anotado, apunta
a `588835f`) y `refs/tags/v1.0.3` en `30c9ab0` (anotado, apunta a `0cd2be2`). El árbol tiene 287
archivos (286 al cerrar el 1.0.2).

### Estado del release 1.0.3

- **Versión**: `1.0.3` / `versionCode 4` preparados en `21febab` (`chore(release): 1.0.3`), que
  tocó las seis fuentes; `check:versions` lo confirma en verde.
- **APK**: compilado y firmado en `android/app/build/outputs/apk/release/app-release.apk`:
  4 228 037 bytes, `versionCode 4` / `versionName 1.0.3`, esquema v2 con `android/monolith-release.jks`
  (cert `507dd137…af46fb`). Su `sha256` —`cb8ef8ab…045e`— está en `public/version.json` y en las
  notas, y coincide con el digest que reporta GitHub del asset publicado. Cualquier rebuild cambia
  el hash: si se reemplaza el APK hay que recalcularlo en los dos lados.
- **Firma**: la keystore y sus contraseñas viven en `android/monolith-release.jks` y
  `android/keystore.properties`, fuera de git; sin ese archivo el release compila igual, sin firmar.
  El respaldo ya está hecho y verificado: `~/respaldos/monolith-hifi-keystore-2026-12-05/` (carpeta
  700, archivos 600) más su `.tar.gz`, ambos con el mismo sha256 que el original, y `keytool` abre
  el keystore del respaldo con la contraseña del properties y muestra el mismo cert
  `507dd137…af46fb`. Falta copiarlo fuera de este disco (pendrive o nube), porque hoy vive en el
  mismo equipo que el proyecto.
- **Instalación**: el teléfono tiene hoy el **release** `1.0.3` / `versionCode 4` firmado con
  `507dd137…af46fb` (`flags=0x0`, corriendo). Para llegar ahí hubo que desinstalar el debug: el
  release no entra encima porque el debug va firmado con `ba4203e9…c0ec` y `install -r` devuelve
  `INSTALL_FAILED_UPDATE_INCOMPATIBLE`. La biblioteca se respaldó antes (13 820 323 bytes, 13 591
  pistas, `parseLibraryBackup` en verde) en `~/respaldos/monolith-library-2026-12-05.json` y en
  `/sdcard/Download/monolith-library-2026-12-05.json`; se reimporta desde Ajustes → Mediathek →
  Importar y después hay que **volver a enlazar la carpeta `Music`**, porque el permiso SAF se
  pierde al desinstalar. Entre releases, en cambio, `install -r` actualiza encima sin desinstalar.
- **Notas**: el cuerpo del release es `docs/release-notes-1.0.3-android.md`, commiteado en `fcf9aae`
  y usado tal cual en el release publicado; el feed corto que lee la app vive en
  `public/version.json`.
- **Orden de publicación** (el que se usó con el 1.0.3): firmar → sha256 en el feed y en las notas →
  empujar `main` (el feed remoto lee de ahí) → `version:tag` y empujar el tag. El 1.0.4 invirtió el
  orden: el tag va antes de publicar el release, porque el borrador quedó anotado contra `main` y
  publicarlo así lo creaba en la punta remota, y `main` se empuja al final, después de
  `check:release`. `version:tag` ya no exige `HEAD == origin/main`: rechaza estar detrás o haber
  divergido y acepta ir adelante, que es justo este caso. Detalle en
  `docs/release-1.0.4-publish.md`.
- **CI**: el `verify` del workflow incluye `build` y `check:layout`, que levanta la app en Chromium
  headless en cinco ventanas de teléfono y **falla** si no encuentra navegador. Por eso el workflow
  instala `chromium` con `bunx playwright@1.56.1 install --with-deps chromium`.
- **Capturas**: viven en `screenshots/`, que está en `.gitignore`; no viajan con los commits.
- **Publicado**: `1.0.3` / `versionCode 4` es el último release (5-dic), con el tag anotado
  `v1.0.3` (`30c9ab0`) sobre `0cd2be2` y el asset `app-release.apk` de 4 228 037 bytes, sha256
  `cb8ef8ab1ad63ec743c926ef66959255d6e638abfc9471a96ceececd717e045e`; el feed de `main` ya dice
  1.0.3 / `versionCode 4`, que es lo que ve un APK instalado. La 1.0.2 / 3 quedó atrás con su asset
  de 4 227 229 bytes.
- **Pendiente**: el release está publicado y no queda nada por versionar; lo único sin empujar son
  los dos commits de `docs/push-ssh.md` sobre `origin/main` (`cb6c21f`), éste incluido. Lo demás vive
  fuera de git: copiar el respaldo de la keystore a otro disco, y en el teléfono importar la
  biblioteca y reenlazar la carpeta `Music`.

El resto de este documento (clave, `core.sshCommand`, deploy key) sigue vigente tal como se
configuró el 28-nov, incluido que la clave **de cuenta** sigue sin cargarse: si se agrega en
<https://github.com/settings/ssh/new>, `ssh -T` pasa a responder `Hi earenbaz80!` y la deploy key
se puede borrar.
