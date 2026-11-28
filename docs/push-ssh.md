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

Al 28-nov-2026 el push está funcionando:

- La clave quedó dada de alta como **deploy key del repo** `monolith-hi-fi` (id `171376510`, con
escritura), porque cargarla como clave de cuenta no era posible desde la integración de GitHub.
Por eso `ssh -T` responde `Hi earenbaz80/monolith-hi-fi!`: la identidad es el repositorio, así que
sirve para este repo y no da acceso a los demás.
- `main` está publicado con upstream (`git push -u origin main`): 58 commits y 210 archivos, con el
remoto en `2268cf2`, igual que HEAD en la máquina (verificado con `git ls-remote origin`). El mismo
commit lleva el tag anotado `v1.0.1`, también en el remoto.
- Cada push dispara el workflow `Verify` (también al empujar tags, porque el `on: push` no filtra
refs), y los últimos runs salieron en verde (16 archivos, 117 tests): `46108025160` (#10) para
`main` y `46108025652` (#11) para el tag `v1.0.1`, ambos sobre `2268cf2`.
- La clave **de cuenta** sigue sin cargarse. Si se agrega en <https://github.com/settings/ssh/new>,
`ssh -T` pasa a responder `Hi earenbaz80!` y la misma clave sirve para el resto de los repos;
la deploy key se puede borrar cuando eso pase.
