APK de Android, probado en el Samsung Galaxy Z Fold (SM-F971B).

**Chequeo de actualizacion**
- El APK traia su propia copia de `version.json`, que solo puede describir la version instalada. Ahora lee el feed publicado del proyecto (`public/version.json` en `main`) y lo consulta una sola vez al dia: el resultado queda guardado y, si cambias la URL en Ajustes, el chequeo sale de nuevo en vez de esperar.
- La comparacion es por `versionCode`, el numero que Gradle inyecta en el build, asi que un rebuild con la misma version tambien llega al telefono; la version con puntos queda como respaldo para feeds sin ese campo.
- Si hay un build mas nuevo, Ajustes -> Uber muestra la version, las notas, el `sha256` del APK y un boton que abre el release en el navegador. No descarga ni instala nada: el archivo y la firma quedan en manos del sistema.
- Del feed solo se acepta `https` hacia `github.com` / `objects.githubusercontent.com` y un `sha256` de 64 digitos hex; cualquier otro valor se descarta sin romper el chequeo.

**Notas**
- APK **release**, firmado con la keystore del proyecto (esquema v2): `adb install -r app-release.apk`.
- `versionCode 4` / `versionName 1.0.3`, misma firma que el release anterior: se instala encima sin desinstalar y conserva biblioteca y ajustes.
- No toca datos, biblioteca ni ajustes guardados: el unico estado nuevo es el resultado del chequeo.
- El aviso se probo en el telefono con un build debug (feed de prueba con `versionCode` 4 sobre el 3 instalado, y el boton abriendo el release en Chrome) antes de firmar este APK.
- sha256: pendiente, se anota aca y en `public/version.json` despues de firmar.
