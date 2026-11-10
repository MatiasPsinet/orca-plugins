# Entorno Local

Muestra y maneja, desde Orca, los repos y servicios que tienes en tu carpeta de desarrollo: si cada servicio responde, si cada repo está al día con `dev`, si tu base de datos tiene migraciones pendientes, y te deja reiniciar un servicio o traer los cambios de `dev` sin salir del panel. Todo lo que corre lo hace en la terminal de Orca de ese repo, a la vista.

## Requisitos

- Windows, con PowerShell 7 (`pwsh`) y Git en el PATH.
- Para los backends: el SDK de .NET y `dotnet-ef` (`dotnet tool install --global dotnet-ef`).
- Para el front: Node y npm.
- Una carpeta raíz con un subdirectorio por repo, todos con `origin/dev`.

## Configurar

1. En Settings → Plugins → Entorno Local, pon la **carpeta raíz de los repos**, por ejemplo `C:\Users\tu-usuario\Dev`. Se acepta pegada con comillas.
2. Abre el panel **Repos** y presiona **Elegir repos**. Aparecen todos los repos git que hay en esa carpeta, cada uno con lo que se detectó:
   - **Servicio .NET**: tiene `presentation/Properties/launchSettings.json`. El puerto sale del primer perfil `Project` y se revisa `/health`; se levanta con `dotnet run --project presentation`.
   - **Angular**: tiene `angular.json`. Puerto de `serve` o 4200; se levanta con `npm run start`.
   - **Solo repo**: se muestra su estado de git, sin servicio.

   Mientras no elijas nada se muestran los que se pueden levantar.

Los servicios no se configuran a mano: si cambia un puerto o agregas un repo, basta con volver a abrir **Elegir repos**.

## Qué hace

**Barra de estado.** «Servicios N/M» en verde o en rojo con los caídos; cada 30 segundos revisa los servicios elegidos y avisa con una notificación si uno que estaba arriba se cae.

**Servicios.** Estado de cada uno y un botón para reiniciarlo: corta lo que corre en su terminal con Ctrl+C, espera el prompt y vuelve a lanzar el servicio. Si el repo no tiene terminal, la crea con el nombre del servicio y su puerto. Los backends arrancan con los logs de ASP.NET Core, EF Core y HttpClient en Warning (variables de esa sesión, sin tocar `appsettings`).

**Repos.** Por repo: archivos con cambios sin commit, atraso respecto de `origin/dev` y migraciones pendientes en tu BD. Al pasar el mouse por cada valor se ve el detalle: los commits que llegaron, los archivos que piden algo después del pull, los conflictos que tendría tu rama, las migraciones pendientes y el comando para aplicarlas.

**Traer dev.** Aparece en los repos que están en `dev`, sin cambios y atrasados. Vuelve a revisar con git que sigan así y corre en la terminal del servicio `git pull --ff-only origin dev`, `dotnet restore` o `npm install` si cambiaron paquetes, `dotnet ef database update` si hay migraciones, y el servicio de nuevo, todo encadenado con `&&`: si un paso falla, el servicio no se relanza encima. Con **Traer todo** lo hace con todos los atrasados, uno a la vez. Un repo sin servicio se actualiza con el pull solamente.

Los trabajos largos siguen aunque cierres el panel; al volver a abrirlo se ve en qué van o cómo terminaron. Las secciones se pueden plegar a una línea con su resumen.

El estado de los repos lo calcula `scripts/sync-repos.ps1` y lo guarda en la subcarpeta `Sync` de tu carpeta raíz. El script no cambia nada en los repos; se puede usar también desde una automatización:

```powershell
pwsh -File scripts/sync-repos.ps1 -Raiz C:\Users\tu-usuario\Dev -Repos Module-CRM,Angular-Frontend
```

Con `-Precheck` sale con código 0 solo si hay novedades que no se habían avisado.

## Permisos que pide

- **Leer y cambiar sus propios ajustes**: la carpeta raíz y los repos elegidos.
- **Leer y escribir en terminales**: para reiniciar servicios y traer dev en la terminal de cada repo.
- **Ver tus workspaces y abrir archivos**: para encontrar el workspace de la carpeta raíz y abrir el reporte de sincronización.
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
