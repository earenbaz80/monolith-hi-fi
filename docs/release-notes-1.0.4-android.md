APK de Android para el Samsung Galaxy Z Fold (SM-F971B). Este build **todavia no se probo en el telefono**: lo que hay es la compilacion y la suite del proyecto en verde.

**Exportacion de la biblioteca**
- El `<a download>` de la exportacion no hacia nada en Android: el WebView no tiene descargador propio y el clic se descartaba en silencio. Ahora el archivo no depende del ancla: la actividad inyecta un puente nativo y la pagina le escribe los bytes por ahi.
- Un `blob:` no lo puede leer nadie fuera de la pagina, asi que el archivo lo escribe un puente nativo (`window.MonolithDownloads`): la pagina le pasa el JSON en trozos de 192 KiB en base64 y el puente lo escribe en Descargas con MediaStore, sin cargar el archivo entero en memoria.
- El archivo queda como `monolith-library-YYYY-MM-DD.json` en **Descargas** y el panel muestra donde quedo, en el idioma de la app: el lado nativo no escribe texto propio. Si la escritura falla, el panel dice error en vez de mostrar un nombre que no existe. Mientras escribe, el boton queda deshabilitado.
- En Android 10 o superior va a Descargas con MediaStore. En Android 7 a 9 queda en la carpeta de Descargas de la app (visible por USB o con un explorador de archivos) y el panel da la ruta, porque la carpeta publica exigiria el permiso de almacenamiento.

**Notas**
- El APK de este release se firma con la keystore del proyecto (esquema v2), la misma de la 1.0.3: `adb install -r app-release.apk`.
- `versionCode 5` / `versionName 1.0.4`, misma firma que el release anterior: se instala encima sin desinstalar y conserva biblioteca y ajustes.
- No toca datos, biblioteca ni ajustes guardados: el unico cambio es como sale el archivo de la exportacion.
- Sin verificar en el telefono: la exportacion completa con una biblioteca de 13 mil pistas, para confirmar que el archivo queda entero en Descargas. Se prueba antes de publicar el release.
- sha256: `c787087714015678e0dda5af6c1b44fefb2ef11458c57fcd37a00b6f227cd1f9`
