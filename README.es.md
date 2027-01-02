<!-- Generated from tools/readme/template.md.in and tools/readme/translations.json with bun run docs:write -->
[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Русский](README.ru.md)

[Documentación](docs/README.md) · [Alcance de las pruebas](docs/architecture/capabilities.md) · [Historial de cambios](CHANGELOG.md)

<p align="center">
  <img src="web/public/home/mark.svg" width="104" height="104" alt="PixelForge" />
</p>

<h1 align="center">PixelForge</h1>

Con **PixelForge** puedes pedirle a **Codex, Claude Code u OpenCode** en tu equipo que cree recursos de juego mediante **ACP**. Describe un sprite 2D, una animación, un efecto de hechizo o un modelo 3D de vóxeles. También puedes conectar tu propia API de un modelo de lenguaje o dibujar a mano en el editor de pixel art de código abierto.

![Forja de pixel art de PixelForge con una granja, un mecha y un caballero de mazmorra](docs/media/banner.png)

<p align="center">
  <a href="#conecta-un-agente-local-por-acp">Conectar por ACP</a> · <a href="https://linyshdhhcb.github.io/PixelForge/">Probar PixelForge en línea</a> · <a href="https://linyshdhhcb.github.io/PixelForge/en/guide/">Tutorial de pixel art</a> · <a href="https://github.com/linyshdhhcb/PixelForge/releases/download/v0.3.6/PixelForge_0.3.6_x64-setup.exe">Descargar para Windows x64</a> · <a href="#inicio-rápido">Ejecutar desde el código fuente</a> · <a href="#funciones">Comparar ediciones</a>
</p>

<p align="center">
  <a href="web/package.json"><img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-111827?style=flat-square&amp;logo=nextdotjs" /></a>
  <a href="package.json"><img alt="TypeScript 6" src="https://img.shields.io/badge/TypeScript-6-3178C6?style=flat-square&amp;logo=typescript&amp;logoColor=white" /></a>
  <a href="package.json"><img alt="Bun 1.4" src="https://img.shields.io/badge/Bun-1.4-25222A?style=flat-square&amp;logo=bun" /></a>
  <a href="package.json"><img alt="Fastify 5" src="https://img.shields.io/badge/Fastify-5-263242?style=flat-square&amp;logo=fastify" /></a>
  <a href="src/server/db"><img alt="SQLite" src="https://img.shields.io/badge/SQLite-Catalog-0F80CC?style=flat-square&amp;logo=sqlite" /></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-1F947C?style=flat-square" /></a>
</p>

## Conecta un agente local por ACP

Usa la **aplicación de Windows** o [ejecuta el código fuente](#inicio-rápido). La demo web no puede abrir programas en tu equipo. PixelForge envía tu petición por [ACP (Agent Client Protocol)](https://agentclientprotocol.com/get-started/introduction) y convierte las instrucciones de dibujo del agente en recursos de juego.

Inicia sesión en el agente y comprueba que responde a una pregunta por sí solo. Elige **una** de estas opciones.

| Agent | Qué instalar | Ejecutable | Argumentos |
| --- | --- | --- | --- |
| Codex | [Adaptador ACP para Codex](https://github.com/agentclientprotocol/codex-acp) | `codex-acp` | En blanco |
| Claude Code | [Adaptador ACP para Claude](https://github.com/agentclientprotocol/claude-agent-acp) | `claude-agent-acp` | En blanco |
| OpenCode | [OpenCode CLI incluye ACP](https://opencode.ai/docs/acp/) | `opencode` | `acp` |

1. Ve a **Modelos y agente** → **Agente local** → **Buscar agentes instalados**. Pulsa **Usar** junto al agente.
2. **¿No aparece?** Pulsa **Abrir el registro ACP**, busca el adaptador y pulsa **Instalar** si está disponible. Solo instala programas de confianza porque se ejecutan con tus permisos.
3. Pulsa **Probar conexión ACP** y, si funciona, **Guardar agente**. Se usa la cuenta del agente y puedes omitir la clave de la API de Chat. Las pruebas y la generación pueden consumir cuota o generar cargos.
4. En Inicio, escribe «Dibuja un cofre de 32×32 píxeles con cierre dorado y fondo transparente» y pulsa **Crear proyecto**. Luego pide «Abre la tapa y conserva el cierre dorado». Compara las versiones antes de aprobar el cambio.

**¿ACP o MCP?** Usa ACP para que PixelForge llame a tu agente. Usa MCP para que tu agente llame a las herramientas de PixelForge.

**Configuración manual.** Pulsa **Escribir un comando personalizado**, ponle un nombre y sigue la tabla. Para OpenCode escribe `opencode` como comando y `acp` en una línea de argumentos. En Windows usa la ruta completa al `.exe`. Para un adaptador JS usa `node` y la ruta del script como primer argumento. Si falla, comprueba la sesión y la compatibilidad con ACP v1 y llamadas a herramientas.

**¿Prefieres tu API?** Elige **Agente integrado** y pulsa **Guardar agente**. En **Modelo de chat o programación**, introduce proveedor, Base URL, Model ID y clave de API. Pulsa **Probar conexión** y luego **Guardar modelo**. Para dibujar sin IA, elige **Dibujo libre** en Inicio.

## Ejemplos e idiomas

**8 proyectos de ejemplo y 979 recursos descargables, entre ellos 510 animaciones y 469 imágenes estáticas.** La biblioteca agrupa las fases de cada habilidad en una sola tarjeta y muestra 911 tarjetas en total. El [manifiesto del paquete inicial](starter/manifest.json) incluye en el total 68 recursos correspondientes a fases y enumera 1969 archivos multimedia distintos.

**Idioma de la interfaz** · En la versión web, en la aplicación para Windows (v0.3.6) y al ejecutar PixelForge desde el código fuente, la barra de herramientas permite elegir chino simplificado, inglés, japonés, coreano, español, portugués de Brasil o ruso. Al inicio se usa el idioma del navegador. El navegador guarda tu elección para este sitio. Al reiniciar la aplicación para Windows, quizá tengas que volver a elegir el idioma. El texto que escribes se conserva y los cinco idiomas nuevos usan la configuración de planificación en inglés.

## Dibuja y anima sin clave de API

Elige **Dibujo libre** en la página de inicio. El lienzo transparente mide 32 × 32 y puedes cambiar a 16, 64 o 128 px por lado. El navegador guarda un borrador por tamaño. Al borrar los datos del sitio se pierden los borradores.

Dibuja en capas separadas. Duplica un fotograma y activa la piel de cebolla para ajustar la postura. Configura la duración de cada fotograma y exporta un PNG, un PNG animado (APNG) o una hoja de sprites.

**Edición de proyectos en Windows y desde el código fuente.** Abre el retoque de un recurso y guarda el proyecto para conservar las capas y los fotogramas en el servidor local. Renombra y reordena fases, mueve fotogramas entre ellas y asigna eventos. Guarda y aprueba la versión candidata para reproducir la animación completa o cada fase en la biblioteca y retomar la edición.

## ¿Necesito una clave de API?

Sin clave puedes [explorar y descargar recursos de ejemplo](https://linyshdhhcb.github.io/PixelForge/library/), [probar tres juegos](#prueba-los-juegos) y [descargar la demo de Godot 4.3](https://linyshdhhcb.github.io/PixelForge/starter/).

- **Generar en el navegador** · Usa tu propia clave de API de un servicio de Chat compatible con OpenAI. El modelo escribe las instrucciones de dibujo y PixelBolt renderiza de 1 a 4 PNG estáticos por lote en tu navegador. [Configuración y despliegue de la versión web](docs/pages.md)
- **Generar en local** · Instala la [aplicación para Windows](desktop/README.md) o [aloja PixelForge en tu propio equipo](#inicio-rápido). Configura un modelo de Chat/Coding o usa un agente ACP local con la sesión iniciada. El modelo de imagen es opcional.

## De la descripción inicial a la revisión

- **Antes de generar** · En el entorno de trabajo local, comprueba el tipo de recurso, el costo estimado y la disponibilidad del modo 3D antes de confirmar la ejecución.
- **Si se interrumpe la ejecución** · Si se corta la conexión local, recarga la misma pestaña y comprueba si ya existe la tarea antes de reintentar. En la demo en línea, mantén la pestaña abierta sin recargarla. Descarga las imágenes listas y reintenta solo los elementos fallidos de la lista.
- **Antes de exportar** · Compara dos revisiones en la biblioteca, resalta los píxeles que cambiaron e inspecciona una zona en su resolución original. Para obtener los archivos VOX y GLB de un recurso 3D, descarga el paquete del modelo.

## Galería de modelos 3D de vóxeles

[Descarga modelos de vóxeles y descubre qué archivos usar en juegos 2D y 3D](https://linyshdhhcb.github.io/PixelForge/en/voxel/)

En un entorno de trabajo local nuevo, abre **Library → 3D 体素 · 造物工坊**. Selecciona un modelo para girarlo, examinar sus cortes o descargar los archivos GLB y VOX y un ZIP con las ocho vistas. Las grabaciones de OBS, sin sonido y con las esperas recortadas, muestran los pasos en el navegador.

| Auto deportivo rojo | Caza bimotor | Cabaña con techo verde azulado |
| :---: | :---: | :---: |
| ![Auto deportivo rojo · 360°](docs/media/voxel/roadster.gif) | ![Caza bimotor · 360°](docs/media/voxel/fighter.gif) | ![Cabaña con techo verde azulado · 360°](docs/media/voxel/cottage.gif) |
| [Ver cómo se genera](https://linyshdhhcb.github.io/PixelForge/voxel/roadster.mp4) · [Descargar ZIP](https://linyshdhhcb.github.io/PixelForge/voxel/roadster.zip) | [Ver cómo se genera](https://linyshdhhcb.github.io/PixelForge/voxel/fighter.mp4) · [Descargar ZIP](https://linyshdhhcb.github.io/PixelForge/voxel/fighter.zip) | [Ver cómo se genera](https://linyshdhhcb.github.io/PixelForge/voxel/cottage.mp4) · [Descargar ZIP](https://linyshdhhcb.github.io/PixelForge/voxel/cottage.zip) |

<details>
<summary>Hojas de sprites con ocho vistas</summary>

**Auto deportivo rojo**

![Auto deportivo rojo](docs/media/voxel/roadster.png)

**Caza bimotor**

![Caza bimotor](docs/media/voxel/fighter.png)

**Cabaña con techo verde azulado**

![Cabaña con techo verde azulado](docs/media/voxel/cottage.png)

</details>

## Prueba los juegos

Mira aquí los videos de un minuto o juega con el teclado y el ratón. Las grabaciones sin sonido de OBS muestran encuentros seleccionados y usan controles automatizados mediante scripts.

### Yimu Xiantian

Trabaja la tierra, prepara elixires y cultiva tu energía espiritual · [**Jugar**](https://linyshdhhcb.github.io/PixelForge/games/yimu-xiantian/) · [MP4 original](https://linyshdhhcb.github.io/PixelForge/games/yimu-xiantian/gameplay.mp4)

![Sprites, cultivos y herramientas de Yimu Xiantian](docs/media/yimu-xiantian-assets.png)

https://github.com/user-attachments/assets/3d12730e-0b06-4972-8602-a385bac27fb4

### Steel Embers

Construye torretas y combate al enjambre · [**Jugar**](https://linyshdhhcb.github.io/PixelForge/games/gangtie-yujin/) · [MP4 original](https://linyshdhhcb.github.io/PixelForge/games/gangtie-yujin/gameplay.mp4)

![Mecha, enemigos y armas de Steel Embers](docs/media/gangtie-yujin-assets.png)

https://github.com/user-attachments/assets/5d3ad41c-4d8d-4361-b5e4-aeee84b23995

### Abyss Blade

Ábrete paso a golpes por los diez niveles de la mazmorra · [**Jugar**](https://linyshdhhcb.github.io/PixelForge/games/shenyuan-mojian/) · [MP4 original](https://linyshdhhcb.github.io/PixelForge/games/shenyuan-mojian/gameplay.mp4)

![Héroe, guardianes y equipo de Abyss Blade](docs/media/shenyuan-mojian-assets.png)

https://github.com/user-attachments/assets/c5522e49-b1a3-49d1-b951-5b43f518eb0f

## Entorno de trabajo de PixelForge

| Inicio | Configuración del modelo (valores de ejemplo) |
|:---:|:---:|
| [![Crear un proyecto a partir de una descripción o una plantilla](docs/media/home.png)](docs/media/home.png) | [![Configuración del modelo (valores de ejemplo)](docs/media/models.png)](docs/media/models.png) |

| Resumen del proyecto | Área de trabajo del agente |
|:---:|:---:|
| [![Resumen del proyecto](docs/media/workbench.png)](docs/media/workbench.png) | [![Área de trabajo del agente](docs/media/agent.png)](docs/media/agent.png) |

| Biblioteca de recursos | Detalles del recurso y fotogramas de la animación |
|:---:|:---:|
| [![Biblioteca de recursos](docs/media/library.png)](docs/media/library.png) | [![Detalles del recurso y fotogramas de la animación](docs/media/detail.png)](docs/media/detail.png) |

## Funciones

| Función | Navegador | Entorno de trabajo local |
| --- | --- | --- |
| Dibujo libre | Capas, animación por fotogramas, PNG, APNG y hojas de sprites | Capas, animación por fotogramas, PNG, APNG y hojas de sprites |
| Juegos | Juega las tres demos sin clave | Ejecuta los mismos juegos desde archivos locales |
| Probar un ejemplo | Solo en local | Edita un sprite, reproduce una animación o gira un modelo de vóxeles sin configurar un proveedor de modelos |
| Biblioteca de recursos | Busca ejemplos, previsualiza animaciones y descarga recursos | También puedes gestionar los recursos generados y consultar sus revisiones |
| Modelos | Usa tu propia clave de API de Chat compatible con OpenAI | Modelos Chat y Coding, modelo Image opcional y agentes ACP locales |
| Generación con PixelBolt | De 1 a 4 PNG estáticos por lote, de 16 × 16 a 64 × 64 | Sprites, fotogramas de animación y tiles automáticos |
| Vóxeles 3D (experimental) | Disponible en el entorno de trabajo local | Apila capas de píxeles, gira el modelo y exporta en GLB, VOX y PNG |
| Proyectos | Crea proyectos, añade recursos y elimina lotes | Planifica lotes, comprueba la calidad, vuelve a ejecutar tareas y compara revisiones |
| Área de trabajo del agente | Solo en local | Crea sprites, animaciones y recursos de vóxeles en el lienzo. Abre Workflow tools para acceder a las seis vistas del proyecto y vuelve con Agent workbench. Aprueba los cambios validados del modelo de vóxeles antes de descargarlo. |
| Lienzo y retoque | Entorno de trabajo local | Organiza recursos en el lienzo. Edita capas, fotogramas, fases de efectos y eventos. Guarda el proyecto o propón una versión para su aprobación. |
| Herramientas avanzadas | Previsualiza las animaciones y los efectos existentes | Capas de Aseprite, animación esquelética, efectos y mapas de tiles |
| Exportación y reutilización | Guarda los PNG generados y descarga recetas de ejemplo y la demo de Godot | Importa recetas, empaqueta las revisiones aprobadas y exporta las escenas compatibles a Godot |
| Almacenamiento | IndexedDB en el navegador actual | Base de datos SQLite y archivos de recursos locales |
| Herramientas de desarrollo | Requiere el servicio local | MCP, CLI y SDK |

**Generar en línea** · [Configura Chat](https://linyshdhhcb.github.io/PixelForge/settings/), guarda los ajustes y selecciona **Open projects** en la misma pestaña. Asigna un nombre al proyecto, describe los sprites e inicia la generación. Haz clic en una vista previa para descargar el PNG.

El navegador envía tu clave y tus instrucciones directamente al servicio seleccionado. Usa una clave con permisos limitados y un punto de conexión HTTPS de confianza que admita CORS. Las pruebas y la generación pueden tener un costo. Al recargar la página se borra la clave. Descarga tus recursos antes de borrar los datos del sitio, ya que al hacerlo también se eliminan los [proyectos del navegador](https://linyshdhhcb.github.io/PixelForge/studio/).

## Inicio rápido

Instala Git, Node.js 20.9+ y Bun 1.4.5+. Abre una terminal nueva.

```sh
git clone https://github.com/linyshdhhcb/PixelForge.git
cd PixelForge
node scripts/pixelforge.mjs setup
```

[Inicio](http://127.0.0.1:3001/) · [Biblioteca](http://127.0.0.1:3001/library) · [Jugar a la demo](http://127.0.0.1:3001/starter)

En el entorno de trabajo local, selecciona **Try a sample** en Home o en Agent workbench cuando esté vacío. Puedes editar la regadera de 32 × 32 de *Yimu Xiantian* sin usar un modelo. Con un clic, cámbiala a naranja cálido o azul hielo. También puedes dibujar píxel a píxel, deshacer o rehacer un cambio o restaurar el original.

- **Animation** reproduce una animación de reposo de cuatro fotogramas en bucle. Avanza fotograma a fotograma, descarga la tira o edita una copia de un fotograma. La tira original se conserva intacta.
- **3D voxel** abre ocho vistas de una cabaña. Selecciona **3D model** para girar el modelo y ajustar el zoom con WebGL 2. Si tu navegador no lo admite, usa las ocho vistas o descarga el ZIP original con los archivos VOX y GLB.

Descarga el PNG editado antes de cambiar de ejemplo o cerrar la ventana. Los ejemplos nunca modifican tu proyecto.

No necesitas una clave para explorar los ejemplos, jugar o descargar recursos de muestra. La instalación solo carga los datos de ejemplo en entornos de trabajo nuevos. Para empezar con un entorno vacío, establece `PIXELFORGE_STARTER_DATA=0` antes del primer inicio.

Cambia el idioma en la cabecera. Acércate a la puerta para activar el portal o pulsa la barra espaciadora para lanzar un hechizo. En dispositivos móviles, usa los controles táctiles. Para ejecutar el ejemplo en Godot 4.3, descomprímelo, abre `project.godot` y pulsa F5.

![Portal de la mazmorra a velocidad real](docs/media/desktop-chime.gif) **64 × 64 · 6 fotogramas · 0.6 s**

[Móvil](docs/media/mobile-scene.png) · [Proyecto de Godot](starter/godot.zip) · [Galería sin conexión (abrir en tu equipo)](docs/media/index.html)

## Crea tu primer recurso

1. En Models & Agents, configura un modelo de Chat/Coding compatible con OpenAI o selecciona un agente ACP local con la sesión iniciada. El proveedor de imágenes (Image) es opcional.
2. En Home, elige **Start with a template** o escribe la descripción que aparece a continuación. Al elegir una plantilla solo se rellena el editor. Lee la nota de uso y haz clic en **Create project**. Marca **Review plan first** en **Options** para examinar las variantes antes de dibujar. La planificación puede tener un costo.

   > Dibuja un farol de latón de 32×32 para un juego de fantasía con vista cenital. Usa un fondo transparente, luz desde arriba a la izquierda, un asa bien definida y un resplandor ámbar cálido en el centro.

3. Observa en el área de trabajo cómo el agente planifica, renderiza y comprueba los resultados. Prueba con «Añade cardenillo a la base y conserva el asa». Compara las revisiones antes de elegir una propuesta.
4. Examina los resultados en Review. Descarga la revisión aceptada desde Delivery como archivo individual o como paquete. En las escenas compatibles, comprueba la posición de los elementos antes de exportar a Godot.

En la página Delivery del entorno local, abre la vista previa del ZIP portátil para comprobar los tamaños, las dependencias de ejecución y si falta algún archivo. Selecciona **Godot characters and items** para obtener las bases de los personajes, los clips de animación y los objetos, o **Playable Godot project** para una escena aprobada. En Windows, descomprime el archivo en una ruta corta antes de abrir el proyecto. Para obtener los archivos VOX y GLB, usa el ZIP individual del modelo de vóxeles. El ZIP portátil solo incluye la imagen de portada de cada recurso de vóxeles.

Si pides un modelo de vóxeles con 2D seleccionado, pulsa **Switch to 3D**. El texto se conserva y la generación aún no empieza. Ajusta la cuadrícula y el tamaño de cada vista en **Options** o usa los valores predeterminados. Pulsa **Create project** cuando estés listo. En el espacio de trabajo, **Export** selecciona por defecto el ZIP completo del modelo. Para una imagen plana, pide un sprite 2D con estilo de vóxeles.

Junto al campo de instrucciones, comprueba el resultado solicitado y el uso del modelo antes de enviar la solicitud. Las ediciones rápidas preparan un borrador. Comprueba la revisión y elige Edit para enviar los cambios. En Details, alterna entre las revisiones aprobadas para previsualizar o descargar un archivo concreto. Aprueba la propuesta antes de exportarla.

En el espacio de trabajo local, abre un sprite aprobado de 64 × 64 con el personaje de pie y selecciona **Make idle animation**. En el móvil, abre primero **Details**. Pulsa la barbilla o el borde inferior del casco para colocar la guía. Comprueba la orientación, la mano dominante y el rasgo distintivo, y aprueba el diseño. Confirma de nuevo para crear un ciclo de respiración de cuatro fotogramas. Tras aprobarlo, descarga el GIF o la hoja PNG directamente. El proceso se ejecuta en el dispositivo sin llamar al modelo. Usa un fondo transparente y deja al menos una fila vacía sobre la cabeza.

Con `PIXELFORGE_VOXEL=1` en el modo Agent local, selecciona un único PNG aprobado y elige **Make a static voxel model**. El sprite debe tener fondo transparente, una sola forma continua y al menos dos colores. Ajusta la profundidad, los bordes y los colores de la parte posterior. Esta herramienta local estima las superficies ocultas a partir de la silueta frontal sin enviar la imagen a un modelo. Comprueba las ocho vistas, gira la propuesta y apruébala para editar los cortes o descargar el ZIP del modelo de vóxeles. El resultado es un objeto estático sin esqueleto ni animación.

Elige un fotograma o un ángulo antes de añadir una animación o un modelo de vóxeles al lienzo. Al cerrar Retouch, se recuperan la capa seleccionada, el nivel de zoom y el historial de acciones que puedes deshacer. Al aprobar una edición, las capas existentes siguen vinculadas a su revisión original. El PNG transparente exportado excluye el fondo de referencia.

Si el área de trabajo no puede confirmar un envío, consulta el historial de tareas antes de volver a intentarlo. Si el almacenamiento de sesión está disponible, al recargar la misma pestaña se recupera la descripción del proyecto cuyo envío quedó sin confirmar. El navegador no la vuelve a enviar.

## Vóxeles 3D experimentales

Genera un único elemento estático, ya sea un objeto, un arma, una planta, un edificio o un personaje. La aplicación de escritorio para Windows incluye Python y tiene el modo 3D activado de forma predeterminada. Las instalaciones desde el código fuente requieren Python 3.10+ en PATH. Configura un modelo de Chat/Coding o un agente ACP local. No se necesita un modelo de imágenes (Image) ni inferencia en GPU. Las llamadas al modelo y los reintentos pueden tener un costo.

Solo si instalaste PixelForge desde el código fuente, ejecuta estos comandos en la misma ventana de PowerShell.

```powershell
$env:PIXELFORGE_VOXEL = "1"
node scripts/pixelforge.mjs restart
```

Elige 3D voxel en Home o en el área de trabajo y describe un solo elemento. Examina el modelo desde ocho ángulos en la biblioteca o despliega Explore slices para girarlo y ajustar la separación entre cortes. Descarga el ZIP del modelo de vóxeles para obtener los archivos VOX y GLB, la tira PNG con los cortes ordenados de abajo hacia arriba, el atlas, la portada, la receta y los metadatos. El ZIP del proyecto solo incluye la portada. En Agent, abre Slices en un modelo editable aprobado, pinta o borra en una capa, previsualiza las ocho direcciones y aprueba la nueva revisión. Las revisiones anteriores conservan sus archivos originales.

Comprueba las proporciones y los detalles antes de publicar. Las comprobaciones automáticas verifican la integridad de los archivos y la conexión entre los vóxeles. Todavía no se admiten la animación, la creación por lotes ni la exportación de escenas. [Flujo de trabajo y notas de las pruebas](docs/development/voxel/README.md)

## Aspectos técnicos destacados

- **Planificación** · El compilador de variantes comprueba las direcciones, las acciones, las fases y las dependencias. Las listas largas se dividen automáticamente en lotes. Las tareas independientes se ejecutan en paralelo y las demás esperan a que se completen las comprobaciones de las tareas de las que dependen.
- **Recuperación** · Los procesos de trabajo usan reservas temporales de tareas y puntos de control. Los planes fijan las versiones de los motores para los reintentos. Vuelve a ejecutar las partes afectadas y usa el identificador de traza para localizar las entradas correspondientes en los registros de la API y del proceso de trabajo.
- **Revisiones** · Conserva los resultados anteriores, compara las propuestas y entrega un conjunto coherente de revisiones aprobadas. La biblioteca reproduce las animaciones completas de las habilidades y permite consultar cada fase en la vista de detalles.
- **Recetas portátiles** · Examina la receta de un recurso y, desde Home, importa el ZIP en un proyecto independiente. El paquete incluye los píxeles indexados, la paleta, los rectángulos de los fotogramas, los tiempos, las dependencias y una vista previa en PNG. Excluye las instrucciones privadas del motor. Si vuelves a importar la receta, se reutiliza la copia existente.

[Descargar la receta del portal](docs/media/desktop-recipe.zip)

![Inspector de recetas](docs/media/desktop-recipe.png)

## Motores de generación

| Motor | Función |
| --- | --- |
| [Pixelbolt](src/server/generation/engines/registry.ts) | Rasteriza la geometría y los fotogramas clave definidos por el agente para crear sprites, animaciones y tiles automáticos. |
| Aseprite | Ofrece capas nativas y archivos fuente editables de forma opcional. |
| [OpenBone](src/server/generation/engines/animation/agent-rig.ts) | Valida los esqueletos, las capas y las líneas de tiempo y toma muestras de fotogramas para la vista previa. |
| [PixelFX](src/server/generation/engines/pixelfx/pixelfx.ts) | Combina las fases renderizadas con Pixelbolt en un efecto completo. |
| [PixelForge Tilemap](src/server/generation/engines/map/agent-map.ts) | Crea mapas a partir de cuadrículas, caminos, tiles y objetos colocados en la escena. |
| [Image Provider](src/server/generation/engines/image-engine.ts) | Normaliza las imágenes estáticas de un modelo de imagen independiente. |
| [PPAE](src/server/generation/engines/ppae/ppae-raster.ts) | Empaqueta los fotogramas en hojas de animación. Los antiguos personajes de PPAE y diseños de WFC se conservan como datos de prueba de versiones anteriores. |

### Aseprite

Instala Aseprite en el equipo donde se ejecuta el proceso de trabajo, añade el ejecutable a PATH o configura `PIXELFORGE_ASEPRITE_PATH` y reinicia. Selecciona Aseprite en Home o configura la preferencia del próximo plan en Scope. Los objetos estáticos, los iconos y las animaciones básicas de objetos de 32×32 y 64×64 se habilitan si se supera una prueba de guardado sin interfaz gráfica. Descarga el archivo `.aseprite` de la revisión correspondiente desde Library o Delivery.

La revisión visual opcional usa Codex con la sesión iniciada y busca el ejecutable en PATH o en `PIXELFORGE_ASEPRITE_REVIEW_CODEX_PATH`. El presupuesto de cada plan contempla una creación y una revisión por elemento. El proceso de trabajo guarda un borrador validado antes de revisar los fotogramas clave. Las ediciones locales deben superar las comprobaciones nativas. Si la revisión se interrumpe, se puede recuperar el borrador.

### DeepSeek + Pixelbolt

DeepSeek escribe las instrucciones de dibujo. Establece `PIXELFORGE_DEEPSEEK_ART_REFERENCES=true` en `.env` y reinicia para buscar recetas locales, probar objetos de ejemplo en el lienzo de destino y comprobar las partes móviles de las acciones de los personajes. La configuración de ejemplo activa esta función. Si omites la variable, queda desactivada.

[Referencias](resources/pixelbolt-art/README.md) · [Biblioteca](resources/pixelbolt-art/library/README.md)

## Tecnologías

| Capa | Componentes |
| --- | --- |
| Web | Next.js 16, React 19, TypeScript 6, Radix UI |
| API | Bun, Fastify 5, Zod 4 |
| Agent | Pi Coding Agent SDK, ACP, PixelForge Asset Harness |
| Almacenamiento y tareas | SQLite, SHA-256 CAS, Worker |
| Multimedia | Sharp, fast-png, PNG, GIF, WebP, JPEG, SVG |
| Pruebas | Bun Test, Playwright (Chromium, WebKit) |

### MCP, CLI & SDK

En la página MCP, copia la configuración local de stdio para Codex o Claude Code. La CLI y el SDK comparten la API de producción de la versión web. Sustituye `prj_PROJECT` por el identificador de tu proyecto. [TypeScript SDK](src/client/index.ts)

```sh
bun run cli prj_local starter.info
bun run cli prj_PROJECT project.describe
```

## Estructura del repositorio

```text
PixelForge/
├─ web/         app/  features/  shared/  public/  e2e/
├─ src/
│  ├─ agent/    Planificación y sesiones
│  ├─ client/   CLI, MCP, SDK
│  ├─ contracts/
│  ├─ domain/   Compilador de variantes
│  ├─ server/   api/  catalog/  db/  generation/  jobs/  release/  storage/
│  └─ worker/
├─ schemas/     JSON Schema
├─ starter/     SQL de inicialización, archivos multimedia y escena de ejemplo
├─ resources/   Referencias de dibujo
├─ vendor/      Componentes de terceros
├─ scripts/     Servicios y migraciones
├─ tests/       benchmarks/  fixtures/  integration/
├─ tools/       design/  readme/
└─ docs/        architecture/  development/  guides/  media/
```

## Operaciones

```sh
node scripts/pixelforge.mjs doctor
node scripts/pixelforge.mjs start
node scripts/pixelforge.mjs status
node scripts/pixelforge.mjs restart
node scripts/pixelforge.mjs stop
```

- Comprueba que el puerto de `PIXELFORGE_API_ORIGIN` coincida con `PORT` (API 3000). La versión web usa `PIXELFORGE_WEB_PORT` (3001). [Estado del servicio](http://127.0.0.1:3000/api/v1/health)
- La API y el proceso de trabajo comparten `PIXELFORGE_DATA_DIR` (`data/`). Configura el nivel de paralelismo con `PIXELFORGE_GENERATION_CONCURRENCY` y la ruta de Bun con `PIXELFORGE_BUN`.
- Consulta `.pixelforge/launcher.log` y `logs/yyyy-mm-dd/local-*.log`. Para cambiar el directorio de registros, configura `PIXELFORGE_LOG_DIR`.

[Variables de entorno](.env.example) · [Actualización y reversión](docs/guides/operations.md)

## Cómo contribuir

Al informar de un problema, incluye el texto que usaste para reproducirlo, el estado de la tarea y los mensajes de error sin datos confidenciales. Edita la plantilla compartida y vuelve a generar los archivos en todos los idiomas. Si sustituyes el paquete inicial, actualiza su hash de referencia y comprueba el primer inicio y el reinicio partiendo de una base de datos vacía.

```sh
bun run docs:write
bun run check
bun run --cwd web playwright install chromium webkit
bun run --cwd web test:e2e
bun run --cwd web test:hmr
```

[Issues](https://github.com/linyshdhhcb/PixelForge/issues) · [Guía](CONTRIBUTING.md) · [Pruebas](docs/development/testing.md) · [Manifiesto del paquete inicial](starter/manifest.json) · [Seguridad](SECURITY.md)

## Licencia

[MIT](LICENSE) · [Condiciones de uso de los componentes de terceros y los ejemplos](THIRD_PARTY_NOTICES.md)
