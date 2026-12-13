APK de Android para el Samsung Galaxy Z Fold (SM-F971B). Instalado y abierto en el telefono con los Buds 3 Pro conectados: versionCode 7, versionName 1.0.5.

**Carga de los buds en el deck**
- El numero de la carga se pinta por nivel: verde solo al 100 %, amarillo, ambar y rojo por debajo de 25 %. Cada auricular toma el color de su propia carga, y las letras L y R y el punto conservan la tinta de la fila.
- La carga va entre dos corchetes con sombra, y el glifo, las letras y los numeros llevan la misma sombra. En el esquema oscuro la sombra tiene su propia regla, porque negro al 25 % sobre una placa casi negra no se veia.
- El glifo del panel OLED usa los mismos cortes que la placa: un auricular al 66 % ya no muestra la bateria llena.
- La fila de teclas entra sin cortarse a 320 px con la carga puesta.

**Reconexion de los buds**
- Cuando el socket se cae estando la app abierta, el temporizador recibe un aviso y reintenta a los 4 s, en vez de esperar el turno largo.
- La espera entre intentos empieza en 10 s y dobla hasta 5 minutos; antes llegaba a 15.
- Medido en el Fold: con el Bluetooth apagado 7 s, la carga volvio 14,7 s despues de la caida; sin apagar nada, la reconexion es de 6 a 7 s.

**Placa y fila del deck**
- Las seis placas recortadas salen de una sola pieza (`DeckPlate`): el corte, el degradado y la sombra viven en un lugar.
- La placa fija `DAC-32` pasa a mostrar la tasa real del motor (`NAT 44k`, `44k->48k`), con la explicacion completa en el titulo.

**Biblioteca**
- Grilla de tarjetas virtualizada y salto A-Z en grilla y lista.
- Vistas por album, artista, genero y carpeta con portadas grandes, y la pestana elegida se recuerda al reabrir.
- Acciones en la tarjeta con pulsacion larga y correccion de caratulas equivocadas, con deshacer.
- Arranque por paginas, barra compacta con los filtros en una hoja y barras que se esconden al bajar.

**Notas**
- El APK se firma con la keystore del proyecto, la misma del release anterior: `adb install -r app-release.apk`. Se instala encima sin desinstalar y conserva biblioteca y ajustes.
- `versionCode 7` / `versionName 1.0.5`. No toca datos, biblioteca ni ajustes guardados.
- sha256: `974680b17b226621acbeb69b640caaf4f2ad67760eef14a816eec3593ac4a8ff` (4 189 500 bytes)
