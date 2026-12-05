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

Al 5-dic-2026 el push está al día: `main` quedó publicado en `588835f` y `origin/main` apunta al
mismo commit. Son **106 commits** encima del último push anterior (`c24690c`): 74 al empezar la
sesión del 4-dic, los cuatro que la cerraron y 28 más hasta el release 1.0.2.

| ref | commit | fecha | qué |
| --- | --- | --- | --- |
| `origin/main` | `588835f` | 5-dic 12:27 | último push: "chore(release): 1.0.2"; 106 commits desde `c24690c` |
| `HEAD` local | `588835f` | 5-dic 12:27 | mismo commit que `origin/main`, sin cambios pendientes |
| tag `v1.0.1` | `2268cf2` | 28-nov | release publicada (`versionCode 2` / `versionName 1.0.1`) |
| tag `v1.0.2` | `588835f` | 5-dic | release publicada (`versionCode 3` / `versionName 1.0.2`), tag anotado en el mismo commit; APK `app-release.apk` sha256 `201424be3650089004e1dcf299a01a9d902fe709bc7633122ba4a60518968d37` |

Verificado con `git ls-remote origin` el 5-dic: `refs/heads/main` responde `588835f`, `refs/tags/v1.0.1`
sigue en `76763a9` (anotado, apunta a `2268cf2`) y `refs/tags/v1.0.2` en `ed382bb` (anotado, apunta
a `588835f`). No queda nada por empujar. El árbol pasó de 266 a 286 archivos entre `c24690c` y
`588835f`.

### Antes de empujar

- **Trabajo sin commitear**: `src/components/CyberOledScreen.tsx` (el foco al abrir la hoja de
  pistas y `item.indexLabel` en las filas), `scripts/check-layout.mjs` (etiqueta del álbum, placa
  de vistas, tarjetas del carrusel y el caso con `data-nav-bar`) y `.github/workflows/verify.yml`
  (instalación de Chromium).
- **Capturas**: las dos sueltas que había en la raíz viven ahora en `screenshots/`, que está en
  `.gitignore`; no viajan con el push.
- **Versión**: `1.0.1` / `versionCode 2` ya están publicados y taggeados. Si este push va a ser una
  release hay que subir a `1.0.2` / `versionCode 3` (`check:versions` lo exige antes del build); si
  es sólo avance de `main`, se empuja sin tocar la versión.
- **CI**: el `verify` del workflow ahora incluye `build` y `check:layout`, que levanta la app en
  Chromium headless en tres ventanas (734x338, 338x734 y 734x338 con la barra de 48 px) y **falla**
  si no encuentra navegador. Por eso el workflow instala `chromium` con
  `bunx playwright@1.56.1 install --with-deps chromium`. El job pasó de 117 a 565 tests y tarda
  más; el timeout de 15 minutos alcanza.
- **APK**: `assembleDebug` compila e instala en el S24; `assembleRelease` compila pero devuelve
  `app-release-unsigned.apk` porque no hay keystore en `android/`. Para repartir una APK falta la
  firma.

El resto de este documento (clave, `core.sshCommand`, deploy key) sigue vigente tal como se
configuró el 28-nov, incluido que la clave **de cuenta** sigue sin cargarse: si se agrega en
<https://github.com/settings/ssh/new>, `ssh -T` pasa a responder `Hi earenbaz80!` y la deploy key
se puede borrar.
