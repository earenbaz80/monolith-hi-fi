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

Clave pública, para volver a darla de alta:

```
ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAICOtdkCIIzcioyzmv4DZXqbvNBihgiJHHTGsCaHcoLzS edelarencibiabaez@gmail.com
```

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

Si `ssh -T` responde `Permission denied (publickey)`, la clave no está dada de alta en la cuenta:
se agrega en <https://github.com/settings/ssh/new> como *Authentication key* pegando la línea de
arriba. Sin ese paso el push falla aunque la clave local esté bien formada.

## Recrear en otra máquina

```bash
ssh-keygen -t ed25519 -a 100 -C "edelarencibiabaez@gmail.com" -f ~/.ssh/id_ed25519_monolith_hifi -N ""
git remote set-url origin git@github.com:earenbaz80/monolith-hi-fi.git
git config core.sshCommand "ssh -i $HOME/.ssh/id_ed25519_monolith_hifi -o IdentitiesOnly=yes"
```

Después hay que cargar la **nueva** pública en GitHub: dos claves distintas con el mismo comentario
son válidas, pero la privada de la otra máquina no sirve para autenticar esta.

## Estado

Al 28-nov-2026 la clave **no** estaba dada de alta en la cuenta: `ssh -T git@github.com` devolvía
`Permission denied (publickey)` y el remoto seguía vacío (`size: 0`, sin refs), así que no había
nada pusheado todavía.
