# Diario desarrollo

## Versión de publicación

La única versión editable está en `VERSION`, en la raíz del repositorio.
`modules.version` la lee para los créditos y el nombre de ROM; Vite la inyecta
en el título web y en los recursos de créditos que usa Electron; y
`scripts/patch-generator.sh` la usa para nombrar las ROM al generar los BPS.
Para publicar una versión nueva, cambia solo ese archivo y vuelve a generar
los parches y builds que vayas a distribuir. El smoke test compara la versión
mostrada por la app con la metadata de Electron.

## Organización de los módulos

El único comando necesario sigue siendo el mismo, desde `scripts/`:

```sh
python3 wav_to_harmony.py rom-harmony-usa.gba config_wav_reharmonized.txt [output.gba]
```

`[output.gba]` es opcional, no se escribe literalmente. Sin ese argumento,
el nombre incluye la versión definida en `modules/credits.py`.
Para Advance Collection USA se usa la ROM extraída `.bin` con el mismo comando;
sin una salida explícita, se conserva esa extensión en el nombre generado.

La implementación está en `scripts/modules/`:

| Módulo | Responsabilidad |
| --- | --- |
| `pipeline.py` | Coordinar etapas según el perfil de ROM y publicar la salida solo al completarlas; en Collection omitir créditos y rellenar hasta 32 MiB |
| `config.py` | Leer y validar el TXT, incluidas las columnas opcionales |
| `audio.py` | Leer WAV, mezclar a mono, remuestrear y codificar PCM |
| `normalization.py` | Aplicar ganancia uniforme hasta el RMS objetivo |
| `tempo.py` | Calcular tempo, esperas y sugerencias de gap |
| `loops.py` | Fundido entre final e inicio del bucle, conservando la intro |
| `songs.py` | Construir secuencias MP2K, instrumentos y bucles PCM nativos |
| `injection.py` | Añadir canciones, recolocar punteros y reutilizar muestras |
| `pause_patch.py` | Seleccionar, validar y aplicar el parche de pausa/reanudación GBA o M2 |
| `advance_collection.py` | Validar y aplicar el hook M2 de volumen mediante SVC `0x93`, conservar el motor original y rellenar la salida con `0xFF` hasta 32 MiB |
| `collection_pause.s` | Fuente ensamblador Thumb del payload M2 preensamblado en `advance_collection.py`; silenciar BGM sin detenerlo y restaurar volumen al reanudar |
| `credits.py` | Imagen, stub ARM y aplicación de créditos |
| `rom.py` | Constantes, validación de ROM, detección del motor Advance Collection USA M2 por firma SHA-256 y acceso binario |
| `base.py` | Exportaciones compartidas para inyección y sugerencias de tempo |

El flujo es: configuración y validación de ROM; conversión de audio;
normalización; intro/crossfade; codificación PCM; cálculo de tempo;
construcción e inyección; parche de pausa según el perfil; créditos en GBA
normal o, en Advance Collection USA M2, omisión de créditos Mode 3 y relleno
con `0xFF` hasta exactamente 32 MiB; publicación final.
Si una etapa falla, el pipeline limpia sus temporales y conserva la salida
anterior. La ROM original nunca se usa como salida.

La web y las pruebas importan `modules` directamente. No se necesita la
importación dinámica del archivo con guiones.
La web y el escritorio empaquetan los mismos módulos en Pyodide; el
empaquetador de presets reutiliza el parser del TXT, incluida intro/crossfade.
La adaptación de créditos de Pyodide actúa sobre `modules.credits`.

## Explicación config_wav_reharmonized.txt

Cada línea activa configura una canción. Las líneas vacías y las que empiezan
por `#` se ignoran.

```text
ID "RUTA_WAV" TEMPO [NORMALIZACIÓN] [INICIO_BUCLE] [CROSSFADE]
```

| Parámetro | Función |
| --- | --- |
| `ID` | Canción del juego que se sustituye, en decimal o hexadecimal. |
| `RUTA_WAV` | Ruta del WAV relativa al directorio de ejecución. Usa comillas si contiene espacios. |
| `TEMPO` | `auto` para calcularlo o un valor entre `1` y `255` para fijarlo. Ajusta el reinicio de canciones sin bucle PCM nativo; no cambia la velocidad del audio. |
| `NORMALIZACIÓN` | Opcional: `auto` aplica el RMS predeterminado (`0.4`), `off` o `0` desactiva la normalización y un número fija el RMS objetivo. Solo aumenta pistas por debajo del objetivo. |
| `INICIO_BUCLE` | Opcional, en segundos. La parte anterior suena una sola vez; después se repite desde ese punto hasta el final. Omitido o `0`, conserva el comportamiento basado en tempo. |
| `CROSSFADE` | Opcional, en segundos. Mezcla el final con el inicio del bucle para suavizar la transición. Omitido o `0`, se desactiva. Requiere un inicio de bucle positivo. |

Los campos son posicionales: para indicar uno, deben incluirse los anteriores.
Usa `auto` como normalización si quieres conservar el valor predeterminado.

```text
5 "../music/05 successor of fate (Juste Belmont's theme) edit.wav" auto auto 12.4 0.05
```

Este ejemplo reproduce una introducción de **12,4 segundos** y repite el resto
con un fundido de **50 ms**. Con este bucle nativo, el tempo no determina
cuándo vuelve a empezar.

El fundido acorta cada vuelta 50 ms, siempre lo mismo: no recorta audio
progresivamente. La introducción y el WAV original no se modifican.
El inicio debe quedar antes del final del WAV y el crossfade no puede superar
la mitad del tramo repetible.

Pruebas desde la raíz del proyecto (las de ROM usan `scripts/rom-harmony-usa.gba`
y escriben exclusivamente en un directorio temporal):

````sh
python3 -m unittest discover -s scripts/tests -p 'test_*.py' -v
````

## Herramientas
- python 3: scripting
- agbplay (agbplay-gui / agbplay-nc): identificar los IDs de las canciones, escuchar las canciones de reemplazo antes/después de la inyección
- mGBA: emulador (también usado con `-g` como servidor GDB para depuración en vivo)
- gdb: se conecta al servidor GDB de mGBA (`target remote localhost:2345`) para encontrar/validar los puntos de parcheo (p. ej. la rutina de pausa, la resolución del ID de canción) antes de aplicar un fix definitivo en un script
- Audacity: recortar/ajustar los puntos de bucle de los WAV antes de pasarlos a los scripts de inyección
- Homebrew: instalar las herramientas de abajo (`brew install arm-none-eabi-binutils arm-none-eabi-gcc`)
- arm-none-eabi-as / arm-none-eabi-objcopy: ensamblan el stub ARM de arranque usado por `modules/credits.py` (`brew install arm-none-eabi-binutils`)

### Dependencias
- Pillow (`pip install pillow`): única dependencia de terceros usada en el proyecto (renderizado de imágenes + conversión a bitmap Modo 3 en `modules/credits.py`). Todo lo demás en los scripts es librería estándar de Python 3 (`argparse`, `struct`, `wave`, `subprocess`, `pathlib`, etc.).
- Instálala una vez para el `python3` que uses para ejecutar los scripts (no hace falta venv, aunque también funciona dentro de uno):
  ```sh
  python3 -m pip install --user --break-system-packages pillow
  ```

## Proceso de desarrollo

Todo el código de los scripts ha sido escrito por una IA bajo mi supervisión.
Las secciones siguientes son un diario histórico: los scripts de portado y
adaptadores antiguos que menciona ya no forman parte del proyecto actual.

### 1. Objetivo
Sustituir las canciones de Harmony of Dissonance por melodías que suenen mejor.

### 2. Canciones de Circle of the Moon y Aria of Sorrow portadas a Harmony
Al principio pensé en utilizar las canciones de Aria of Sorrow y de Circle of the Moon para sustituir las canciones de Harmony of Dissonance.

Esto resultó ser un éxito porque los tres juegos de Castlevania en GBA comparten el mismo sistema de audio MP2K (también conocido como M4A / "Sappy"). 
Para conseguirlo primero necesitaba cómo se identificaban en memoria las pistas musicales de cada juego. Para identificar las canciones utilicé agbplay.
```bash
brew install libsndfile
./build/src/agbplay-gui/agbplay-gui
```

Después fue necesario crear un script que sustituyera las canciones de Harmony por las canciones de Aria o Circle.

Esto se puede encontrar en los scripts:
```sh
python3 port_circle_song_to_harmony.py rom-harmony.gba rom-circle.gba rom-output.gba

python3 port_aria_song_to_harmony.py rom-harmony.gba rom-aria.gba rom-output.gba

python3 inject_music_to_harmony_from_aria_circle.py rom-harmony.gba config_from_aria_circle.txt rom-output.gba --aria rom-aria.gba --circle rom-circle.gba
```

```txt
# Harmony of dissonance 0001 <- Aria of sorrow 0004
aria 1 4

# Harmony of dissonance 0002 <- Circle of the moon 0008
circle 2 8
```

### 3. Aria of Sorrow Streamed Audio

Cambiar las canciones de Harmony por las de Aria o Circle estaba bien pero mataba la esencia musical de Harmony of Dissonance. Entonces encontré la guía de Rexius55 en [romhacking.net](https://www.romhacking.net/documents/927).
Rexius55 consiguió que cualquier música pudiera sonar en Aria of Sorrow.

Entonces pensé que, como ya había migrado con éxito canciones de Aria a Harmony, podría usar la guía de Rexius55 para crear canciones para Aria y luego pasarlas a Harmony.

### 4. REharmonized
Yo no tengo nociones musicales para convertir las pistas originales de Harmony en melodías que sonaran con gran calidad. Así que utilicé versiones creadas por la comunidad que ya sonaban bien.

Con Audacity ajusté las melodías para recortar los tramos del bucle que debían repetirse.

A partir de aquí hice un script que convertía las canciones de la comunidad para que sonaran como en Aria y luego las portaba a Harmony.

```sh
python3 wav_to_harmony_pause-not-resume-music.py rom-harmony.gba wav_config.txt rom-output.gba
```

El resultado fue un éxito. Tal y como indica Rexius55 en su guía, hay una variable de TEMPO que hay que ajustar manualmente para que los bucles encajen bien en cada canción, y tuve que trabajar bastante en ello.
El script genera sugerencias de gap negativo para ayudar a ajustar el TEMPO. Detecté que los valores negativos hacían las transiciones de los bucles más suaves.

### 5. Solo 32MB

Algunas composiciones quedaron fuera por motivos de espacio: una ROM de GBA solo puede almacenar 32MB. Quedaron fuera las que consideré que menos afectaban a la experiencia de juego principal.

El script mezcla canales a mono, remuestrea a 11.025 Hz, aplica volumen/normalización configurados y convierte a PCM de 8 bits para guardarlo en ROM.

Canciones descartadas:
  01. title screen part 1
  02. title screen part 2
  19. game over
  23. successor of fate (Juste Belmont's theme) - variation
  24. pitch-dark door
  26. VK2K2 - Vampire Killer 2002
  27. game over Simon

### 6. Problemas con la pausa (histórico)
En el juego original, al pausar el juego la música se silencia. Pero al aplicar el parche REharmonized la música sigue sonando.

Este cambio fue intencionado por el siguiente motivo: las canciones modificadas suenan en un único hilo. El juego original apaga el audio y, al quitar la pausa, sigue sonando desde donde se quedó, porque en el original hay varios "instrumentos" en diferentes hilos de ejecución sonando a la vez. En el script original que hice, al pausar el juego la música dejaba de sonar, pero al quitar la pausa no se escuchaba de nuevo hasta que terminaba su propio bucle.
Esta parte me llevó bastante tiempo resolverla. Con ayuda de la IA, al principio opté por trocear las canciones, pero cada X segundos se notaba una ligera aspereza que no me gustaba.
Finalmente, con ayuda de la IA y el depurador conectado al emulador mGBA, encontré el punto exacto donde se activa la pausa para alterar ligeramente cómo funciona el audio en ese momento y así poder disfrutar del juego sin problemas. La única diferencia respecto al original es que la música sigue sonando durante la pausa.
```sh
python3 wav_to_harmony_pause_fix.py rom-harmony.gba wav_config.txt rom-output.gba
```

### 7. Normalización del audio
El script aplica una única ganancia uniforme a las pistas cuyo RMS está por debajo del objetivo (`0.4` por defecto). No aplica limitador ni modifica la forma de onda con saturación; si algún pico supera el rango admitido, puede recortarse al convertir a PCM de 8 bits.

### 8. Sala de guardado y prioridades
En la sala de guardar partida suena un latido (id 43). El problema es que si sales de la sala mientras el sonido está sonando, este sigue sonando durante la transición y, al terminar, la canción que debería sonar a continuación no suena.

Esto ocurre porque los sonidos tienen prioridad en el juego. El sonido de guardado tiene prioridad 50, igual que las canciones del juego original, así que el ajuste hace que las nuevas canciones modificadas también tengan prioridad 50. Si la prioridad de las canciones fuera superior a 50, el sonido de guardado no se escucharía al entrar en la sala.

### 9. Canciones duplicadas
Las canciones 15, 16 y 17 corresponden a bucles de batallas contra jefes. En el juego original cada bucle es diferente, pero en REharmonized las tres pistas son iguales, con los 3 bucles combinados en una sola. El script detecta que las canciones son iguales y evita duplicarlas. Gracias a este ahorro de espacio entró en el catálogo la canción 23, successor of fate (Juste Belmont's theme) - variation (a guitarra eléctrica de TristanMachinima).

### 10. Créditos
Script final que coloca una pantalla de créditos al inicio del juego.

```sh
python3 add_credits_screen.py rom-reharmonized-test6.gba rom-reharmonized-test6-final.gba
```

### 11. Test final
Tras varias pruebas con el parche aplicado, he conseguido que no contenga errores. Todas las pruebas se han realizado con emulador:
- He completado el juego entero
- He conseguido el final malo
- He conseguido el final bueno
- He muerto
- He cargado partida
- He pausado el juego y reanudado la partida

### 12. Compatibilidad con "Visual Improvement" (1.0.1)
A petición de la comunidad REharmonized se hace compatible con "Visual Improvement 1.2.7" de Pemburu Vampir con un parche extra.
Primero se aplica "Visual Improvement" y después REharmonized. 

### 13. Compatibilidad con "Visual Improvement" (1.1.0)
Al hacer algunas pruebas detecto que si se aplica primero el parche estándar de REharmonized y después "Visual Improvement" el juego funciona correctamente por lo que se elimina el parche secundario de la 1.0.1.

### 14. Normalizado manual de música (1.1.0)
Algunas composiciones suenan un poco saturadas con la normalización automática del audio modificado por lo que se agrega la posibilidad en el archivo config de controlar dicho aumento del volumen.

```
4   "../music/04 prologue edit.wav" 100 0.2
```

### 15. Advance Collection

Varias peticiones de jugadores solicitaban que el parche funcionara en Advance Collection.
Es posible extrar las roms, aplicar parches y volver a empaquetar el recopilatorio.

Para ello se usa la herramienta [MArchiveBatchTool-win-x64](https://github.com/farmerbb/RED-Project/wiki/Castlevania-Anniversary-Collection) y siguiendo este [tutorial](https://youtu.be/azQY-fIwizY?si=nHDGM3LZE-iEVkGg) es sencillo hacerlo.

Sin embargo encontré varios problemas:
- Las roms extraídas no tienen audio en el emulador por lo que hacer pruebas sin tener que hacer todo el proceso es reempaquetado es tedioso.
- La rutina de pausa está ubicada en otra posición de memoria, aunque no es un impedimento a priori.
- Tras aplicar REharmonized a la ROM, Harmony no funciona en Advance Collection.

Conseguí restaurar el audio y poder hacer pruebas en emulador e incluso llegúe a inyectar REharmonized con éxito y jugar en mGBA. Para restaurar el audio seguí esta [guía](https://github-wiki-see.page/m/farmerbb/RED-Project/wiki/Castlevania-Advance-Collection).
Sin embargo al llevar la ROM a Advance Collection seguía fallando. Probé quitando la pantalla de créditos inicial de REharmonized, quitando los ajustes para la rutina de pausa pero no hubo manera. Y por último hice un parche que no tocara nada simplementa ampliara el espacio de la ROM de Advance Collection con 0x00 (espacio vacío) hasta los ~30mb para probar si era alguna restricción del emulador de Konami en el recopilatorio. Pues con el tamaño expandido que no alteraba nada de la ROM el juego seguía fallando por lo que finalmente la idea de que REharmonized funcione en Advance Collection fue descartada ya que el tamaño de la ROM aumenta considerablemente al inyectar el parche.

Hize una prueba más y hasta los 16mb rellenados con espacio vacío el emulador de Konami era capaz de ejecutar el juego pero con 20mb ya no era posible.

### 16. El hack chino
En los foros de facebook se hizo alusión a que alguien había migrado un hack chino que corregía la música a la versión USA. Pensé que hablaban de REharmonized pero no era así.
https://cdromance.org/gba-roms/castlevania-white-night-concerto-hack

En 2023 lo chinos ya hicieron su propio REharmonized llamado "white nigh concerto". Este hack funciona de forma similar y Carloslmar lo porta a la versión USA con algunos cambios.
- La versión de Carloslmar sí lo hace silenciándola, en realidad se sigue reproduciendo

Hay otros datos interesante sobre "White night concerto" creado por:
- 死神紫霞 (Zixia) Autor, ajustes de jugabilidad y física
- 風輕 (Feng Qing) Sustitución de las pistas musicales
- Abslb绝岚	Modificaciones técnicas y visuales
- kasa Corrección de errores

https://www.wlgooo.com/18134.html

https://retrogametalk.com/threads/castlevania-harmony-of-dissonance-usa-music-hack.72014/
- En la pausa no pausa la música (igual que REharmonized)
- Ahorra espacio usando la misma pista para: 4, 29 y 31; y también para 22 y 30.
- Consigue tener partes no reproducibles para la pista 5 (12,2s), 6 (6,4s) y 8 (29s). En el juego original hay partes del bucle que no se repiten y el hack chino lo tiene en cuenta. 

Con los datos del hack chino observando sus bucles me doy cuenta de que puedo acortar algunas canciones y así dejar espacio para algunas pistas que quedaron fuera como las intros o el game over.

### 17. Versión 1.4.1
- El juego silencia la música durante la pausa aunque en realidad se sigue reproduciendo. Pero así se parece más al comportamiento original del juego.
- Algunas canciones no repiten la intro al hacer el bucle, esto se aplica a las canciones: 5, 6 y 8; como en el jueog original

#### Música continua pero silenciada durante la pausa

El pipeline aplica automáticamente `modules/pause_patch.py`. Al entrar en
el menú de pausa, la música sigue avanzando, pero su salida queda a volumen
cero. Al salir, recupera la ganancia calculada para ese momento sin volver
al principio ni repetir la intro. No se modifican los ajustes RMS ni el
volumen de las pistas; los sonidos del menú conservan su funcionamiento.

El parche usa el estado de pausa original en `0x030021A8`, conserva la
excepción de no detener BGM y fuerza una actualización de volumen en sus
pistas al pausar y reanudar. Solo anula las ganancias finales de los canales
pertenecientes a las pistas BGM (`0x030021D0` a `0x03002400`); los otros
reproductores mantienen las funciones originales de parada y continuación.
No reserva RAM ni cambia la posición PCM o el contador de la canción.

`modules/pause_mute.s` contiene el stub Thumb ARM7TDMI. Sus 144 bytes se
incluyen preensamblados en `pause_patch.py`, por lo que Python/Pyodide no
necesitan herramientas ARM adicionales en ejecución. Dos trampolines de
8 bytes usan el hueco verificado en `0x080C6D34`; el payload se añade tras
el audio con alineación de 4 bytes. Se validan antes de escribir las firmas
de pausa, continuación, ganancia, tabla de reproductores, estado de pausa,
padding y límite de 32 MiB. Una ROM incompatible se rechaza sin modificarla.

La suite comprueba las firmas, reubicación y el binario contra el ensamblador.
Si están instalados `unicorn` y la ROM USA original, también ejecuta las
rutinas ARM para verificar silencio/restauración, registros, pila y efectos.
Estas pruebas ARM son opcionales; sin Unicorn se indican como omitidas.
La comprobación final de oído debe realizarse en mGBA o una GBA real.
Para probar el cambio hay que regenerar desde una ROM original y arrancar
la nueva ROM, sin cargar un savestate creado con el parche anterior.

### 18. Compatibilidad con Advance Collection conseguida - 1.4.1

La compatibilidad se resolvió gracias al análisis de KuonJ. Su comentario
identificó tres diferencias importantes con una ROM GBA normal:

- **Tamaño:** el emulador solo acepta ROMs con tamaño potencia de dos. Rellenar
  el resultado con `0xFF` hasta 32 MiB permite que arranque y reproduzca música.
  - Esta es la clave de todo
- **Pausa:** Advance Collection sustituye el motor de audio por llamadas `SVC`,
  así que los hooks GBA normales no se ejecutan. El juego llama a
  `m4aMPlayAllStop` en `0x080BB40C`; redirigir esa llamada a `0x080BD600` detiene
  los efectos, pero deja avanzar la música del jugador 0. Para silenciarla, el
  hook usa `m4aMPlayVolumeControl` vía SVC `0x93`, con máscara BGM `0x7F`: fija
  volumen `0` al pausar y `0x100` al reanudar. Así la música sigue avanzando en
  silencio y vuelve a oírse desde su posición actual.
    - Este punto lo había resuelto en mi análisis anterior en el punto 15
- **Créditos:** el emulador no muestra correctamente la imagen Mode 3. Por eso
  el perfil omite esa pantalla y conserva el entrypoint original.
    - Esto lo sospechaba por lo que hice pruebas eliminando la pantalla de créditos en el punto 15

El builder detecta la revisión M2 USA por su firma, no por el nombre del archivo.
Aplica el hook de pausa, genera un `.bin` de 32 MiB y deja intacta la ROM de
entrada. La ROM resultante aún debe reempaquetarse en el contenedor de Advance
Collection.

Comentario original de KuonJ:

---
Hi, thanks for REharmonized! I read the Advance Collection part of dev_es.md, dug into it a bit, and I think I found why it failed.

The collection's emulator only accepts ROM sizes that are a power of two (up to 32 MiB). I found the check in the Switch version's `main` (GBA core init, around `0x44300`). That's why 16 MB worked but 20 MB and ~30 MB didn't. If you pad the patched ROM to exactly 32 MiB (I used `0xFF`), it boots and the new music plays. 32 MiB is handled fine, since the emulator maps the second 16 MiB bank too.

I applied `REharmonized-usa.bps` 1.4.0 to the collection's own USA ROM (`02_Byakuya_US.patch_210520m.bin`) and repacked it into `patchdata`.

Two more things came up.

**Pause:**
In the collection ROM, M2 wiped the sound engine (`0x0BB655`–`0x0BD739`) and replaced each function entry with an `svc` call that the emulator handles.
Because of that, the hooks from pause_patch.py never run, and after unpausing the BGM stays silent until the song restarts.
What worked for me was patching the caller instead. The game's pause handler calls `m4aMPlayAllStop` at `0x080BB40C`. I pointed that call to a small routine in the wiped area (`0x080BD600`) that only stops players 1–3 and leaves player 0 (BGM) alone:
```
0x080BB40C: 02 F0 F8 F8   (bl 0x080BD600)
0x080BD600: 30B5054D03242868FFF76CFA0C35013CF9D130BC01BC0047386B1A08
```

**Credits screen:**
In the collection the Mode 3 image doesn't show up (just a dark blue screen), but it still waits for START.
For reference, the original entry branch at 0x0 is 2E 00 00 EA.

Hope this helps, and thanks again!

---

### 18. Adiós al soporte a la ROM europea - 1.4.1
Por inercia al ser español siempre selecciono la versión europea al jugar. Pero visto el recorrido de Harmony of Dissonance en la comunidad prácticamente todos los parches se centran en la versión USA.
