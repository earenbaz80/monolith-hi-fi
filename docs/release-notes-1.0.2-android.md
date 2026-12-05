APK de Android, probado en el Samsung Galaxy Z Fold (SM-F971B).

**Dock**
- El chip inactivo del dock era el keycap oscuro del deck: en tema claro se leia como un marco negro pegado sobre el brazo `#F2F3F5`. Ahora es la misma tecla que el transporte, blanca a `#EAECEF` con borde negro al 10% e icono `#3A3F4A`; en oscuro queda igual que antes.
- La sombra de esas teclas pasa a una linea de contacto con caida corta. Se aplicaba, pero media 207 contra los 242 del brazo y la tecla se veia apoyada; ahora mide 150 en claro y 5 en oscuro.

**Tecla DSP**
- Tenia la receta vieja de sombra (12% debajo, 45% en oscuro) y al lado de las teclas del dock se veia plana. Usa la misma receta de contacto y caida corta, con su inset propio de 8% en oscuro; borde, gradiente e icono no cambian.

**Notas**
- APK **release**, firmado con la keystore del proyecto (esquema v2): `adb install -r app-release.apk`.
- `versionCode 3` / `versionName 1.0.2`, misma firma que el release anterior: se instala encima sin desinstalar y conserva biblioteca y ajustes.
- Solo cambios visuales: no toca datos, biblioteca ni ajustes guardados.
- sha256: `201424be3650089004e1dcf299a01a9d902fe709bc7633122ba4a60518968d37`
