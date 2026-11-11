# Azure Sprint

Panel lateral con los work items del sprint de Azure DevOps (organización `psinet-ti`, proyecto
`Psinet-core-app`): las historias (Product Backlog Item) y los bugs, filtrados para ver lo tuyo y lo
que está sin asignar. Clic en un item lo abre en Azure DevOps.

## Configurar

1. Crea un Personal Access Token en Azure DevOps (**User settings → Personal access tokens → New
   Token**):
   - **Organization:** solo `psinet-ti`, no "All accessible organizations".
   - **Scopes:** "Custom defined" y marca únicamente **Work Items → Read**. Con eso el token no puede
     modificar nada ni ver código, pipelines ni otros recursos.
   - **Expiration:** corta (30 o 90 días). Cuando vence, el panel lo avisa y pide uno nuevo.
2. Abre el panel **Azure Sprint** (ícono de bandera), pega el token y presiona **Guardar token**. Se
   valida contra Azure antes de guardarlo.

El token se guarda cifrado en los secretos de Orca de tu equipo y solo se envía a `dev.azure.com`. Se
borra con el botón 🗑 del panel, y se puede revocar en cualquier momento desde Azure DevOps.

## Qué hace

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

## Permisos que pide

- **Guardar secretos propios** (`secrets:own`): el token, cifrado.

Además corre su propio código en tu equipo (`trusted-worker`): es el que llama a la API de Azure
DevOps, porque los paneles no tienen red. No lee archivos ni ejecuta programas.

## Limitaciones

- La organización y el proyecto están fijos en el código (`src/azure.ts`).
- Solo muestra los items cuyo sprint es exactamente el elegido, no los de sub-sprints.
- No muestra otros tipos del sprint (Spike, Task, Impediment…).

## Cómo funciona

El worker (`src/worker.ts`, cliente en `src/azure.ts`) hace las llamadas HTTP y el panel
(`src/panel.tsx`) le pide los datos con `plugin.request('sprint.load', …)`. El contrato está en
`src/protocol.ts`. Los errores (`no_token`, `token_invalid`, `azure_error`) viajan dentro de la
respuesta (`{ ok: false, code, message }`), porque Orca convierte el `code` de un error lanzado en
`action_failed`. Un 401, un 203 o una redirección de Azure cuentan como token inválido o vencido.

Endpoints (api-version 7.0, Basic auth con usuario vacío): `connectionData`, `projects/{p}` (equipo
por defecto), `projects/{p}/teams`, `{team}/_apis/work/teamsettings/iterations`, `wit/wiql` (ids del
sprint por `IterationPath`) y `wit/workitemsbatch`.

Los filtros son atoms con `persist: 'plugin'`. No se usa `persist: 'storage'` porque en Orca 1.4.251
un atom así solo conservaba su primera escritura.

## Desarrollo

Desde esta carpeta:

```sh
orca plugin types .
npx -p typescript tsc -p .
orca plugin test .     # filtros, worker (fetch simulado) y panel
orca plugin check .    # escenarios en src/panel.check.ts
orca plugin dev watch .
```
