# Azure DevOps

Un panel (ícono de bandera) con tus pull requests y el sprint de Azure DevOps en la misma pantalla, cada
uno en una sección plegable, con un solo Personal Access Token de solo lectura:

- **Mis PR**: tus pull requests activos, el estado de su build validation, sus comentarios sin resolver
  y los PR que están antes que el tuyo.
- **Sprint**: los work items del sprint, historias (Product Backlog Item) y bugs, filtrados para ver lo
  tuyo y lo que está sin asignar.

Si tu token ve más de un proyecto de la organización, arriba del panel aparece el selector
**Proyecto** (ver [Cambiar de proyecto](#cambiar-de-proyecto)).

Cada sección (y los filtros del sprint) se pliega con el chevron de su título y muestra un resumen corto
bajo él, así que plegadas ocupan poco: en Mis PR
`2 activos · 💬 3 · ⚠️ 1 conflicto` (💬 comentarios sin resolver) y en el sprint
`👥 equipo · 📋 visibles/total`. Junto al título de Mis PR, `actualizado hace 1 min` dice cuándo se actualizaron (las
dos van juntas), ⟳ actualiza las dos y 🗑 borra el token.

Reemplaza a los plugins **Azure Sprint** y **Pull Requests**, que se conectaban cada uno a su manera y
ya no están en el catálogo. Si tenías alguno instalado, desinstálalo con
`orca plugin uninstall psinet.azure-sprint` o `orca plugin uninstall psinet.pull-requests`.

## Configurar

1. Crea un Personal Access Token en Azure DevOps (**User settings → Personal access tokens → New
   Token**):
   - **Organization:** solo la del proyecto (`psinet-ti`), no "All accessible organizations".
   - **Scopes:** "Custom defined" y marca únicamente **Work Items → Read** y **Code → Read**. Con eso el
     token no puede modificar nada: ni work items, ni código, ni PR.
   - **Expiration:** corta (30 o 90 días). Cuando vence, el panel lo avisa y pide uno nuevo.
2. Abre el panel **Azure DevOps**, pega el token y presiona **Guardar token**. Antes de guardarlo se
   comprueba contra Azure que sea válido y que tenga los dos permisos; si falta alguno, dice cuál.

El token se guarda cifrado en los secretos de Orca de tu equipo y solo se envía a `dev.azure.com`. Se
borra con el botón 🗑, y se puede revocar en cualquier momento desde Azure DevOps. Cada sección usa un permiso: el
sprint **Work Items → Read** y Mis PR **Code → Read**. Si al token guardado le falta uno, la sección que lo
necesita dice cuál y la otra sigue funcionando. Para agregarlo no hace falta crear otro token: edítalo en
Azure DevOps (editar los permisos no cambia su valor) y presiona ⟳.

En **Settings → Plugins → Azure DevOps** se eligen:

- **Proyecto de Azure DevOps:** su URL. Por defecto `https://dev.azure.com/psinet-ti/Psinet-core-app`.
  De aquí sale la organización; el proyecto también se cambia desde el selector del panel, que escribe
  este mismo ajuste.
- **Actualizar cada:** cada cuánto se vuelven a traer los PR y el sprint, los dos juntos y con el
  panel abierto: 30 segundos, 1, 2 (por defecto), 5, 10 o 30 minutos. El ⟳ del panel actualiza en el momento.

## Cambiar de proyecto

El selector **Proyecto**, arriba del panel, lista los proyectos de la organización del ajuste que tu
token puede ver (en orden alfabético). Al elegir uno:

- Se guarda en el ajuste **Proyecto de Azure DevOps**, así que se recuerda al reiniciar Orca y se ve en
  Settings. Cambiar el ajuste a mano en Settings tiene el mismo efecto.
- El sprint vuelve al **equipo por defecto** del proyecto nuevo y a su **sprint actual** (los equipos y
  sprints son de cada proyecto). Los filtros de tipo, asignación, estado y orden se mantienen.
- **Mis PR** pasa a mostrar tus PR activos de ese proyecto: igual que el sprint, la sección es siempre
  del proyecto elegido.

Con un solo proyecto visible el selector no aparece. Para otra organización, cambia la URL del ajuste.

**Permiso.** La lista sale de `GET https://dev.azure.com/{org}/_apis/projects?api-version=7.1`, que Azure
documenta con el scope `vso.project` (**Project and Team → Read**). Es el mismo scope con el que Azure
documenta `projects/{p}` y `projects/{p}/teams`, que el sprint ya usaba para el equipo por defecto y que
funcionan con el token de siempre (solo **Work Items → Read** y **Code → Read**), así que no debería hacer
falta marcar nada más. Si a tu token igual le falta, el
panel no se rompe: sigue con el proyecto actual y muestra un aviso que dice que le agregues **Project and
Team → Read** (edita el token en Azure DevOps y presiona ⟳).

## Sección Sprint

**Lista.** Cada item en dos líneas: tipo (📖 historia / 🐞 bug / 🔍 spike) y el título completo (si es
largo, sigue en la línea de abajo), y debajo `#id · estado (cuánto lleva en él) · asignado`, por ejemplo
`#4812 · Active (4 d) · Yo`. El número
(`#4812`) es un link que abre el item en Azure DevOps.

**Filtros.** La sección "Filtros" está plegada por defecto y muestra un resumen debajo
(`📖🐞🔍 · Mías + Sin asignar · Todos los estados`). Adentro:

- **Tipo:** User Story, Bug y Spike, con su cantidad entre paréntesis (`Bug (3)`), todos activos por
  defecto. "User Story" incluye los Product Backlog Item, que es como se llaman las historias en el
  proceso Scrum del proyecto.
- **Asignación:** Mías, Sin asignar y Otros, con su cantidad entre paréntesis; por defecto Mías + Sin
  asignar. "Mías" sale de la identidad del token.
- **Estado:** selección múltiple con la cantidad de cada uno (`Testing (4)`) y "Todos" (por defecto).
- **Ordenar por:** número (por defecto), cambio de estado (el que entró a su estado más recientemente
  primero, el mismo tiempo que se ve en cada item), última modificación (cualquier edición, también las
  masivas; lo más reciente primero), estado, asignado ("Sin asignar" al final), título o tipo. Si no es por número, el resumen lo muestra
  (`↕ Última modificación`).
- **Sprint:** por defecto sigue el sprint actual; si eliges otro, queda fijo hasta que vuelvas a
  "Seguir el sprint actual".
- **Equipo:** si el proyecto tiene más de uno. Al cambiarlo se vuelve al sprint actual.

Los filtros, el sprint, el equipo y qué secciones están abiertas se recuerdan al cerrar el panel, al
reiniciar Orca y aunque el token venza.

**Encabezado.** Nombre del sprint y debajo `👥 equipo · 📋 visibles/total`. Con el panel abierto se
actualiza solo según el ajuste "Actualizar cada", y con ⟳.

## Sección Mis PR

Cada PR tiene la misma forma que un work item: `🔀 título` arriba, y debajo
`#812 · repo · rama → destino · 3 h` (el número es el link que lo abre) y
`📝 Borrador · ⚠️ Conflictos · ⏳ 1 PR antes que el tuyo`, con el botón `💬 3 sin resolver` si hay
comentarios abiertos.

- **Comentarios sin resolver**: cuántos hilos de comentarios de personas siguen abiertos. Al pasar el
  mouse se ve un resumen de quién comentó, y con un clic se despliegan todos bajo el PR; los votos y las
  actualizaciones automáticas no cuentan.
- **La cola**: los PR que están activos en el mismo repo, hacia la misma rama y creados antes que el
  tuyo, del más antiguo al más nuevo. Cuentan también los tuyos anteriores (aparecen como `Yo`). Si se
  mergean primero, el tuyo puede quedar con conflictos.
- Si el PR es borrador o ya tiene conflictos con su rama destino.
- **Build validation**: una línea por cada pipeline que exigen las políticas de la rama, con su estado:
  `⏸️ pendiente`, `🔄 en curso`, `✅ exitoso`, `❌ falló` o `⌛ expirado` (pasó, pero la rama destino
  cambió y hay que volver a correrlo); los que no bloquean el merge dicen `opcional`. Los fallidos van
  primero y en rojo, y el nombre del pipeline es un link a su ejecución en Azure DevOps. El resumen de
  la sección suma `❌ 1 build fallido` si alguno obligatorio falló. Usa el mismo permiso **Code → Read**;
  si aun así Azure no deja leerlo, el PR se muestra igual con `⚠️ No se pudo leer el build validation`
  y el motivo.

Al hacer clic en el número de un PR (o de uno de la cola, `↳ #805 · Ana · 1 d`) se abre en el
navegador. Se actualiza junto con el sprint: al
abrir el panel, según el ajuste "Actualizar cada" y con ⟳.

No muestra PR de otros en repos donde no tienes uno, ni los que te toca revisar, ni los completados.

## Permisos que pide

- **Guardar secretos propios** (`secrets:own`): el token, cifrado.
- **Leer y cambiar sus propios ajustes** (`settings:own`): la URL del proyecto, que también escribe el
  selector de proyecto del panel.

Además corre su propio código en tu equipo (`trusted-worker`): es el que llama a la API de Azure
DevOps, porque los paneles no tienen red. No lee archivos, no ejecuta programas y no usa la credencial
de Git. Los links se abren con el navegador a través de Orca.

## Limitaciones

- El sprint solo muestra los items cuyo sprint es exactamente el elegido, no los de sub-sprints.
- No muestra otros tipos del sprint (Spike, Task, Impediment…).

## Cómo funciona

El worker (`src/worker.ts`) hace todas las llamadas HTTP con el cliente de `src/azure.ts`; la lógica de
los PR está en `src/pull-requests.ts`. El panel (`src/panel.tsx`) junta las dos secciones
(`src/prs.tsx`, `src/sprint.tsx`), que le piden los datos al worker con `plugin.request`, y muestra el
formulario de `src/token.tsx` si falta el token. El selector de proyecto está en `src/proyectos.tsx`
(pide `proyectos.listar` y guarda la elección con `settings.set('proyecto', url)`). El contrato está en
`src/protocol.ts`.

- **Sprint**: `sprint.load` responde en el momento. Los errores (`no_token`, `token_invalid`,
  `azure_error`) viajan dentro de la respuesta (`{ ok: false, code, message }`), porque Orca convierte el
  `code` de un error lanzado en `action_failed`.
- **Mis PR**: el worker consulta al activarse y al guardar el token; el panel lee el último estado con
  `prs.get` y pide una consulta nueva con `prs.actualizar` (al abrirse, con ⟳ y en la actualización
  periódica, que el panel programa una sola vez para el sprint y los PR).

Un 401, un 203 o una redirección de Azure cuentan como token inválido o vencido, salvo que el mismo token
sí logre identificarse con `connectionData`: entonces lo que falta es un permiso, y se dice cuál (un 403
también se trata así). Al guardar el token se prueban `wit/workitemtypes` y `git/repositories` para avisar
de una vez qué permisos le faltan.

Endpoints (Basic auth con usuario vacío): `connectionData`, `projects` (selector de proyecto, api-version
7.1), `projects/{p}` (equipo por defecto),
`projects/{p}/teams`, `{team}/_apis/work/teamsettings/iterations`, `wit/wiql` (ids del sprint por
`IterationPath`), `wit/workitemsbatch`, `git/pullrequests`, `git/repositories/{r}/pullRequests/{id}/threads`
y `policy/evaluations?artifactId=vstfs:///CodeReview/CodeReviewId/{projectId}/{id}` (build validation:
de las evaluaciones solo se usan las de tipo Build, con `context.buildId` para el link). Este último pide
el scope `vso.code` (Code → Read), el mismo que los PR; no se usa `pullRequests/{id}/statuses`
(pide `vso.code_status`) ni la API de builds (pide **Build → Read**), para no exigir permisos nuevos.

Los filtros son atoms con `persist: 'plugin'`. No se usa `persist: 'storage'` porque en Orca 1.4.251
un atom así solo conservaba su primera escritura.

## Desarrollo

Desde esta carpeta:

```sh
orca plugin types .
npx -p typescript tsc -p .
orca plugin test .     # filtros, cliente, worker (fetch simulado), el panel y el selector de proyecto
orca plugin check .    # escenarios en src/panel.check.ts
orca plugin dev watch .
```
