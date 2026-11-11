# Plugins PSINet

Catálogo de plugins de Orca del equipo de desarrollo. Cada plugin vive en su propia carpeta dentro de `plugins/`, y `orca-catalog.json` dice qué versión de cada uno se puede instalar. Orca lee ese índice desde la rama `main` de este repo y solo instala los bytes exactos que el índice declara (commit y hash), así que lo que no pasó por el catálogo no llega a nadie.

## Plugins disponibles

- **Azure Sprint** (`psinet.azure-sprint`): los work items del sprint de Azure DevOps (historias y bugs), con filtros por tipo, asignación y estado, y clic para abrirlos. Ver su [README](plugins/azure-sprint/README.md).
- **Entorno Local** (`psinet.entorno-local`): detecta los repos y servicios de tu carpeta de desarrollo, muestra su salud y si están al día con `dev`, y permite reiniciar servicios y traer dev desde un panel. Ver su [README](plugins/entorno-local/README.md).
- **Pull Requests** (`psinet.pull-requests`): tus PR activos en Azure DevOps, con sus comentarios sin resolver y los PR de otros que están antes que el tuyo. Ver su [README](plugins/pull-requests/README.md).

## Acceso

El repo es privado: https://github.com/MatiasPsinet/orca-plugins. Para usarlo tienes que ser colaborador (pídeselo a Matías) y tener tus credenciales de GitHub guardadas en tu equipo. Orca lee el catálogo con el Git de tu máquina y nunca pide contraseña, así que la sesión tiene que estar lista antes:

- con GitHub CLI: `gh auth login` y luego `gh auth setup-git`, o
- con Git Credential Manager (viene con Git para Windows): basta con clonar el repo una vez e iniciar sesión en la ventana que abre.

Si `git ls-remote https://github.com/MatiasPsinet/orca-plugins.git` responde sin pedir nada, Orca también podrá leerlo. Si no, Orca falla con `git_auth_failed` y te dice qué falta en tu máquina.

## Agregar el catálogo en Orca

Una vez por equipo:

```sh
orca plugin catalog add https://github.com/MatiasPsinet/orca-plugins.git
```

La primera vez responde `approval_required` con una huella `cat1-…` y el comando completo para repetir con `--approve`. Revisa que la URL sea esta y aprueba. También se puede hacer desde Settings → Plugins. `orca plugin catalog list` muestra los catálogos agregados y si hubo error al leerlos.

## Instalar un plugin

```sh
orca plugin install psinet.<id>
```

Si otro catálogo listara el mismo id, agrega `--catalog https://github.com/MatiasPsinet/orca-plugins.git`.

Los plugins que solo cambian colores o íconos se instalan directo; los que tienen paneles, comandos o código responden `approval_required` con la lista de lo que pedirían. Léela antes de aprobar: es acceso real a tu máquina.

## Actualizar

```sh
orca plugin update psinet.<id>
orca plugin update --all
```

Un plugin instalado desde este catálogo se actualiza solo desde aquí, a la versión más nueva que el índice ofrece. Si la versión nueva no pide permisos nuevos, se actualiza sin preguntar; si pide más (capacidades, comandos, paneles), queda esperando aprobación y la versión anterior sigue funcionando mientras tanto.

## Subir un plugin

Ver [CONTRIBUTING.md](CONTRIBUTING.md).
