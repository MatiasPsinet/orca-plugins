# Entorno Local

Muestra y maneja, desde Orca, los repos y servicios que tienes en tu carpeta de desarrollo: si cada servicio responde, si cada repo está al día con `dev`, si tu base de datos tiene migraciones pendientes, y te deja reiniciar un servicio o traer los cambios de `dev` sin salir del panel. Todo lo que corre lo hace en la terminal de Orca de ese repo, a la vista.

## Requisitos

- Windows, con PowerShell 7 (`pwsh`) y Git en el PATH. `pwsh` lo usa el plugin para revisar los repos; las terminales pueden ser PowerShell 7 o la Windows PowerShell 5.1 que trae Windows.
- Para los backends: el SDK de .NET y `dotnet-ef` (`dotnet tool install --global dotnet-ef`).
- Para el front: Node y npm.
- Si levantas los servicios en Docker: Docker Desktop con `docker compose`.
- Una carpeta raíz con un subdirectorio por repo, todos con `origin/dev`.

## Configurar

1. En Settings → Plugins → Entorno Local, pon la **carpeta raíz de los repos**, por ejemplo `C:\Users\tu-usuario\Dev`. Se acepta pegada con comillas.
2. Abre el panel **Repos** y presiona **Elegir repos**. Aparecen todos los repos git que hay en esa carpeta, cada uno con lo que se detectó:
   - **Servicio .NET**: tiene `presentation/Properties/launchSettings.json` (el puerto sale del primer perfil `Project`) o un `docker-compose.yml` con su app. Se revisa `/health`.
   - **Angular**: tiene `angular.json`. Puerto de `serve` o 4200.
   - **Solo repo**: se muestra su estado de git, sin servicio.

   Mientras no elijas nada se muestran los que se pueden levantar.

Los servicios no se configuran a mano: si cambia un puerto o agregas un repo, basta con volver a abrir **Elegir repos**.

Conviene que cada repo esté agregado en Orca como repo (así su terminal vive en su propio workspace y se ve en su sidebar). Si alguno no lo está, el plugin abre su terminal en el workspace de la carpeta raíz, o en el activo, y entra a la carpeta del repo antes de correr el comando.

### Con o sin Docker

Cada servicio se puede levantar de dos formas, y el plugin usa la que estés usando:

- **Local**: `dotnet run --project presentation` o `npm run start`, en la terminal de Orca del repo, con el puerto de `launchSettings.json` o `angular.json`.
- **Docker**: el contenedor de la app, venga del `docker-compose.yml` del repo o de un compose general que levante todos los servicios. El plugin le pregunta a Docker por los contenedores que existen, corriendo o detenidos, y asocia cada repo con el suyo por nombre (`users` o `users-service` con Users, `frontend` con Front…; nunca `users-module-postgres`). Revisa el puerto que ese contenedor publica y reinicia o trae dev con el mismo proyecto y archivo compose del que salió. Si no hay ningún contenedor, usa el servicio con `build:` del `docker-compose.yml` del repo y su puerto (`SERVICE_PORT` del `.env` si lo cambiaste).

Para decidir el modo lo vuelve a preguntar al cargar y justo antes de reiniciar o traer dev:

- Si el contenedor está corriendo, Docker.
- Si el contenedor existe pero está detenido, Docker, salvo que en ese momento el servicio responda en su puerto local (lo levantaste con `dotnet run`). Así, detener un contenedor y presionar ↻ lo vuelve a levantar en Docker.
- Si no hay ningún contenedor de ese servicio, local cuando hay `launchSettings.json`, y Docker si no. `launchSettings.json` está en el `.gitignore` de los repos, así que si nunca lo creaste el plugin igual detecta el servicio por Docker.

### Cuando la detección no acierta

Cada servicio tiene dos botones al lado del de reiniciar:

- **ⓘ Cómo lo detecté**: de dónde salió el tipo y el puerto, por qué eligió local o Docker, qué compose usaría, la URL de health y lo que responde, en qué terminal correría (y cómo la encontró) y los comandos exactos de reiniciar y traer dev. No corre nada. **Copiar diagnóstico** lo deja en el portapapeles para pegarlo en un chat.
- **⚙ Configurar**: fija a mano el modo (local o Docker), el puerto, la ruta de health o el comando de arranque. Lo que dejes vacío o en automático se sigue detectando; **Restablecer** vuelve todo a automático. Se guarda en los ajustes del plugin de tu equipo y el diagnóstico muestra qué está fijado.

## Qué hace

**Barra de estado.** «Servicios N/M» en verde o en rojo con los caídos; cada 30 segundos revisa los servicios elegidos y avisa con una notificación si uno que estaba arriba se cae.

**Servicios.** Estado de cada uno y un botón para reiniciarlo en la terminal de su repo. Para encontrarla busca, en orden: la terminal del workspace del repo, la que el plugin ya usó para ese repo, y cualquier terminal abierta (que no sea de un agente) donde el servicio anunció su puerto (`Now listening on: …:5103`, `Local: http://localhost:4200/`) o cuyo prompt está en la carpeta del repo. Si no encuentra ninguna, crea una con el nombre del servicio y su puerto; y si el servicio igual estaba corriendo en local en una terminal que no reconoció, detiene ese proceso antes de levantarlo, para que no quede dos veces ni choque por el puerto (te lo dice en el aviso). Nunca detiene procesos de Docker.

- Local: corta lo que corre con Ctrl+C, espera el prompt y vuelve a lanzar el servicio. Los backends arrancan con los logs de ASP.NET Core, EF Core y HttpClient en Warning (variables de esa sesión, sin tocar `appsettings`).
- Docker: `docker compose -p <proyecto> -f <compose> up -d --force-recreate --no-deps <servicio>`, con el proyecto y el compose del contenedor; recrea solo la app sin tocar la base ni los demás contenedores.

**Repos.** Por repo: archivos con cambios sin commit, atraso respecto de `origin/dev` y migraciones pendientes en tu BD. Al pasar el mouse por cada valor se ve un resumen corto, y con un clic el detalle completo debajo de la lista: los commits que llegaron, los archivos que piden algo después del pull, los conflictos que tendría tu rama, las migraciones pendientes y el comando para aplicarlas.

Con Repos plegado, la línea de resumen dice en qué rama está cada repo, nombrando solo los que no están en `dev` («CRM en HU-695 · resto en dev»).

**Aplicar migraciones.** Si tu BD tiene migraciones pendientes («BD ⚠»), el detalle de BD trae el botón **Aplicar migraciones**: en la terminal del servicio lo detiene, corre `dotnet ef database update` y lo vuelve a levantar. En Docker detiene el contenedor, migra desde tu equipo contra la BD del contenedor y lo vuelve a levantar reconstruyendo la imagen. Al terminar vuelve a revisar los repos.

**Cambiar de rama.** La rama de cada repo es un botón: abre, debajo del repo, la lista de tus ramas locales (de la más reciente a la más vieja, y `dev` siempre). Si tienes cambios sin commit, por defecto se guardan en stash antes de cambiar y se recuperan solos al volver a esa rama, siempre que no haya avanzado; si desmarcas esa opción se llevan a la otra rama, y git no cambia si alguno choca. Después avisa si hay que reiniciar el servicio para que corra el código de la otra rama y vuelve a revisar el repo.

**Traer dev.** Aparece en los repos que están en `dev` y atrasados. Si tienes cambios sin commit, aparece igual mientras ninguno toque un archivo que también cambia en dev: el pull los conserva. Si alguno choca, no aparece y el detalle de «Mod» dice cuáles son, para que los commitees, los guardes en stash o los descartes. Al presionarlo vuelve a revisar todo eso con git y corre en la terminal del servicio, encadenado para que, si un paso falla, el servicio no se relance encima (con `if ($LASTEXITCODE -eq 0)` y no con `&&`, que Windows PowerShell 5.1 no acepta):

- Local: `git pull --ff-only origin dev`, `dotnet restore` o `npm install` si cambiaron paquetes, `dotnet ef database update` si hay migraciones, y el servicio de nuevo.
- Docker: `git pull --ff-only origin dev`; si hay migraciones, `docker compose stop <servicio>` y `dotnet ef database update` desde tu equipo contra la BD del contenedor; y `docker compose up -d --build --no-deps <servicio>` para levantarlo con la imagen reconstruida.

Con **Traer todo** lo hace con todos los atrasados, uno a la vez. Un repo sin servicio se actualiza con el pull solamente.

Los trabajos largos siguen aunque cierres el panel; al volver a abrirlo se ve en qué van o cómo terminaron. Las secciones se pueden plegar a una línea con su resumen, y cada una se ordena a gusto con **Ordenar**: aparecen ↑ ↓ en cada fila hasta presionar **Listo**, y el orden queda guardado. Los repos que elijas después aparecen al final.

El estado de los repos lo calcula `scripts/sync-repos.ps1` y lo guarda en la subcarpeta `Sync` de tu carpeta raíz. El plugin lo vuelve a correr solo cuando el último estado tiene más de una hora (lo revisa al abrir Orca y cada 5 minutos), así el panel muestra lo que llegó a `origin/dev` sin presionar Actualizar. El script no cambia nada en los repos; también se puede correr a mano:

```powershell
pwsh -File scripts/sync-repos.ps1 -Raiz C:\Users\tu-usuario\Dev -Repos Module-CRM,Angular-Frontend
```

Con `-Precheck` sale con código 0 solo si hay novedades que no se habían avisado.

## Permisos que pide

- **Leer y cambiar sus propios ajustes**: la carpeta raíz y los repos elegidos.
- **Leer y escribir en terminales**: para reiniciar servicios y traer dev en la terminal de cada repo.
- **Ver tus workspaces**: para encontrar la terminal de cada repo.
- **Notificaciones**: el aviso de servicio caído.

Además corre su propio código en tu equipo (`trusted-worker`): ejecuta `git`, `pwsh` y la CLI de Orca con tu usuario.

## Limitaciones

- Reconoce que un comando terminó por el prompt de PowerShell (`PS …>`); con otro shell en la terminal no funciona reiniciar ni traer dev.
- Un servicio .NET tiene que exponer `/health`.
- Solo Windows.

## Desarrollo

Desde esta carpeta:

```powershell
npx -p typescript tsc -p .
orca plugin test .
orca plugin check .
orca plugin dev watch .
```

`orca plugin types .` regenera los tipos en `.orca/types/`, que no se suben.
