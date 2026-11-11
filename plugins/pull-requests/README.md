# Pull Requests

Un panel con tus pull requests activos en Azure DevOps y lo único que suele importar mientras esperas que se mergeen:

- **Comentarios sin resolver**: cuántos hilos de comentarios de personas siguen abiertos. Al pasar el mouse se ve un resumen de quién comentó, y con un clic se despliegan todos bajo el PR; los votos y las actualizaciones automáticas no cuentan.
- **La cola**: los PR de otras personas que están activos en el mismo repo, hacia la misma rama y creados antes que el tuyo, del más antiguo al más nuevo. Si se mergean primero, el tuyo puede quedar con conflictos.
- Si el PR es borrador o ya tiene conflictos con su rama destino.

Al hacer clic en un PR (o en uno de la cola) se abre en el navegador. Se actualiza cada 2 minutos y con el botón **Actualizar**.

No muestra PR de otros en repos donde no tienes uno, ni los que te toca revisar, ni los completados.

## Configurar

En Settings → Plugins → Pull Requests, pon la URL del proyecto, por ejemplo `https://dev.azure.com/mi-organizacion/MiProyecto`.

No hace falta crear un token: el plugin usa la credencial que Git ya tiene guardada para Azure DevOps en Git Credential Manager, la misma con la que clonas y haces push. La pide en cada consulta y no la guarda. Si nunca clonaste un repo del proyecto en ese equipo, clona o haz pull de alguno una vez.

## Permisos que pide

- **Leer y cambiar sus propios ajustes**: la URL del proyecto.
- Corre su propio código en tu equipo (`trusted-worker`): ejecuta `git credential fill` para obtener la credencial y consulta la API de Azure DevOps. No toca repos ni terminales.

## Desarrollo

```powershell
orca plugin types .
npx -p typescript tsc -p .
orca plugin test .
```
