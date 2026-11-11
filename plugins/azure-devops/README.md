# Azure DevOps

Dos paneles de Azure DevOps con un solo Personal Access Token de solo lectura:

- **Sprint** (ícono de bandera): los work items del sprint, historias (Product Backlog Item) y bugs, filtrados
  para ver lo tuyo y lo que está sin asignar.
- **PRs** (ícono de check): tus pull requests activos, sus comentarios sin resolver y los PR de otros que
  están antes que el tuyo.

Reemplaza a los plugins **Azure Sprint** y **Pull Requests**, que se conectaban cada uno a su manera y
ya no están en el catálogo. Si tenías alguno instalado, desinstálalo con
`orca plugin uninstall psinet.azure-sprint` o `orca plugin uninstall psinet.pull-requests`.

## Configurar

1. Crea un Personal Access Token en Azure DevOps (**User settings → Personal access tokens → New
   Token**):
   - **Organization:** solo la del proyecto (`psinet-ti`), no "All accessible organizations".
   - **Scopes:** "Custom defined" y marca únicamente **Work Items → Read** y **Code → Read**. Con eso el
     token no puede modificar nada: ni work items, ni código, ni PR.
   - **Expiration:** corta (30 o 90 días). Cuando vence, los paneles lo avisan y piden uno nuevo.
2. Abre cualquiera de los dos paneles, pega el token y presiona **Guardar token**. Se valida contra
   Azure antes de guardarlo y sirve para los dos paneles.

El token se guarda cifrado en los secretos de Orca de tu equipo y solo se envía a `dev.azure.com`. Se
borra con el botón 🗑 de cualquiera de los paneles, y se puede revocar en cualquier momento desde Azure
DevOps. Si le falta uno de los dos permisos, el panel que lo necesita lo dice; el otro sigue funcionando.

El proyecto se elige en **Settings → Plugins → Azure DevOps** con su URL. Por defecto es
`https://dev.azure.com/psinet-ti/Psinet-core-app`.

## Panel Sprint

**Lista.** Cada item en dos líneas: ícono (📖 historia / 🐞 bug) y título, y debajo
`#id · estado · asignado`. Clic abre el item en Azure DevOps.

**Filtros.** La sección "Filtros" está plegada por defecto y muestra un resumen en una línea. Adentro:

- **Tipo:** User Story y Bug, ambos activos por defecto. "User Story" incluye los Product Backlog
  Item, que es como se llaman las historias en el proceso Scrum del proyecto.
- **Asignación:** Mías, Sin asignar y Otros, con su cantidad entre paréntesis; por defecto Mías + Sin
  asignar. "Mías" sale de la identidad del token.
- **Estado:** selección múltiple con la cantidad de cada uno (`Testing (4)`) y "Todos" (por defecto).
- **Sprint:** por defecto sigue el sprint actual; si eliges otro, queda fijo hasta que vuelvas a
  "Seguir el sprint actual".
- **Equipo:** si el proyecto tiene más de uno. Al cambiarlo se vuelve al sprint actual.

Los filtros, el sprint, el equipo y si la sección está abierta se recuerdan al cerrar el panel, al
reiniciar Orca y aunque el token venza.

**Encabezado.** Nombre del sprint, equipo y hace cuánto se actualizó; ⟳ vuelve a pedir los datos.

## Panel PRs

- **Comentarios sin resolver**: cuántos hilos de comentarios de personas siguen abiertos. Al pasar el
  mouse se ve un resumen de quién comentó, y con un clic se despliegan todos bajo el PR; los votos y las
  actualizaciones automáticas no cuentan.
- **La cola**: los PR de otras personas que están activos en el mismo repo, hacia la misma rama y
  creados antes que el tuyo, del más antiguo al más nuevo. Si se mergean primero, el tuyo puede quedar
  con conflictos.
- Si el PR es borrador o ya tiene conflictos con su rama destino.

Al hacer clic en un PR (o en uno de la cola) se abre en el navegador. Se actualiza cada 2 minutos y con
el botón **Actualizar**.

No muestra PR de otros en repos donde no tienes uno, ni los que te toca revisar, ni los completados.

## Permisos que pide

- **Guardar secretos propios** (`secrets:own`): el token, cifrado.
- **Leer y cambiar sus propios ajustes** (`settings:own`): la URL del proyecto.

Además corre su propio código en tu equipo (`trusted-worker`): es el que llama a la API de Azure
DevOps, porque los paneles no tienen red. No lee archivos, no ejecuta programas y no usa la credencial
de Git. Los links se abren con el navegador a través de Orca.

## Limitaciones

- El sprint solo muestra los items cuyo sprint es exactamente el elegido, no los de sub-sprints.
- No muestra otros tipos del sprint (Spike, Task, Impediment…).
- Si el token se guarda o se borra en un panel, el otro panel del sprint lo nota al volver a abrirlo
  (el de PRs, en menos de 30 segundos).

## Cómo funciona

El worker (`src/worker.ts`) hace todas las llamadas HTTP con el cliente de `src/azure.ts`; la lógica de
los PR está en `src/pull-requests.ts`. Los paneles (`src/sprint.tsx`, `src/prs.tsx`) le piden los datos
con `plugin.request`, y los dos usan el formulario de `src/token.tsx`. El contrato está en
`src/protocol.ts`.

- **Sprint**: `sprint.load` responde en el momento. Los errores (`no_token`, `token_invalid`,
  `azure_error`) viajan dentro de la respuesta (`{ ok: false, code, message }`), porque Orca convierte el
  `code` de un error lanzado en `action_failed`.
- **PRs**: el worker consulta al activarse, cada 2 minutos y al guardar el token; el panel lee el último
  estado con `prs.get` y pide una consulta nueva con `prs.actualizar`.

Un 401, un 203 o una redirección de Azure cuentan como token inválido o vencido, salvo que el mismo token
sí logre identificarse con `connectionData`: entonces lo que falta es un permiso, y se dice cuál.

Endpoints (Basic auth con usuario vacío): `connectionData`, `projects/{p}` (equipo por defecto),
`projects/{p}/teams`, `{team}/_apis/work/teamsettings/iterations`, `wit/wiql` (ids del sprint por
`IterationPath`), `wit/workitemsbatch`, `git/pullrequests` y `git/repositories/{r}/pullRequests/{id}/threads`.

Los filtros son atoms con `persist: 'plugin'`. No se usa `persist: 'storage'` porque en Orca 1.4.251
un atom así solo conservaba su primera escritura.

## Desarrollo

Desde esta carpeta:

```sh
orca plugin types .
npx -p typescript tsc -p .
orca plugin test .     # filtros, cliente, worker (fetch simulado) y los dos paneles
orca plugin check .    # escenarios en src/sprint.check.ts y src/prs.check.ts
orca plugin dev watch .
```
