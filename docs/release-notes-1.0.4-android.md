APK de Android para el Samsung Galaxy Z Fold (SM-F971B). Este build esta instalado y probado en el telefono: los buds 3 Pro (100 % · 100 % · 95 %), la conexion automatica desde el arranque y la fila del DSP con el glifo y la carga, en la pantalla grande y en la tapa. La suite del proyecto sigue en verde.

**Exportacion de la biblioteca**
- El `<a download>` de la exportacion no hacia nada en Android: el WebView no tiene descargador propio y el clic se descartaba en silencio. Ahora el archivo no depende del ancla: la actividad inyecta un puente nativo y la pagina le escribe los bytes por ahi.
- Un `blob:` no lo puede leer nadie fuera de la pagina, asi que el archivo lo escribe un puente nativo (`window.MonolithDownloads`): la pagina le pasa el JSON en trozos de 192 KiB en base64 y el puente lo escribe en Descargas con MediaStore, sin cargar el archivo entero en memoria.
- El archivo queda como `monolith-library-YYYY-MM-DD.json` en **Descargas** y el panel muestra donde quedo, en el idioma de la app: el lado nativo no escribe texto propio. Si la escritura falla, el panel dice error en vez de mostrar un nombre que no existe. Mientras escribe, el boton queda deshabilitado.
- En Android 10 o superior va a Descargas con MediaStore. En Android 7 a 9 queda en la carpeta de Descargas de la app (visible por USB o con un explorador de archivos) y el panel da la ruta, porque la carpeta publica exigiria el permiso de almacenamiento.

**Caratulas y buds**
- Una caratula equivocada ahora se puede reemplazar: el boton de la fila de la biblioteca y el del deck piden otra distinta, salteando la que esta puesta y la cache, y se guardan los bytes nuevos.
- Si la busqueda no encuentra nada, el panel lo dice: el aviso aparece en la fila, en el lugar del formato, y sobre la caratula del deck, en el idioma de la app.
- La franja de telemetria del deck muestra la carga de los buds, izquierdo y derecho (el estuche solo si ninguno reporta), y suelta la etiqueta del DSP cuando hay ese dato.
- Tocar **Verbinden** mientras corre el intento automatico ya no se descarta: la pulsacion queda encolada y toma el socket apenas termina el intento en vuelo, sin abrir uno nuevo si ese intento conecto. **Trennen** cancela la pulsacion encolada y apaga los reintentos.

**Dock**
- Los iconos del dock usan glifos de 32 px dentro de la misma caja de 44 px, con una sombra en dos capas (una corta pegada al glifo y otra amplia sobre el fondo) para que se lean sobre la tira de espectro. La barra de progreso del deck pasa de 6 a 8 px.

**Notas**
- El APK de este release se firma con la keystore del proyecto (esquema v2), la misma de la 1.0.3: `adb install -r app-release.apk`.
- `versionCode 6` / `versionName 1.0.4`, misma firma que el release anterior: se instala encima sin desinstalar y conserva biblioteca y ajustes.
- No toca datos, biblioteca ni ajustes guardados.
- La lectura de bateria de los buds esta verificada en el Fold con los Buds 3 Pro conectados: 100 % · 100 % · 95 % (izquierdo, derecho, estuche). El deck la muestra en la franja (`L 100 · R 100`) y en el recuadro junto a la tecla DSP.
- Sin verificar en el telefono: la exportacion completa con una biblioteca de 13 mil pistas, para confirmar que el archivo queda entero en Descargas. Se prueba antes de publicar el release.
- sha256: `443a5afdea654d94c512604c113eac814d1723f1b8f2660f3d5ea9eebbeeb3c1` (4 171 364 bytes)
