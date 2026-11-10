# Cómo subir un plugin

El catálogo es el repo privado https://github.com/MatiasPsinet/orca-plugins. Para contribuir necesitas acceso de colaborador y tus credenciales de GitHub en el equipo (`gh auth login` + `gh auth setup-git`, o Git Credential Manager); ver el README. Clónalo, crea una rama desde `main` y trabaja ahí.

## Estructura

Cada plugin va en `plugins/<id>/`, con su `orca-plugin.json` en la raíz de esa carpeta. El `id` del manifiesto es el mismo nombre de la carpeta, en kebab-case, y no puede empezar con `orca-`. No pongas `publisher`: en este catálogo todos los plugins se instalan como `psinet.<id>`. Para partir de cero:

```sh
orca plugin create plugins/<id> --template <theme|components|worker-panel|...>
```

No se suben `node_modules/` ni `.orca/` (los ignora el `.gitignore`). Si el plugin usa paquetes de npm, se empaquetan dentro del plugin; Orca no instala dependencias.

## Antes de abrir el PR

Desde la carpeta del plugin:

```sh
orca plugin validate .
orca plugin test .
orca plugin check .
npx tsc -p .
```

`validate` revisa el manifiesto y los archivos sin ejecutar nada. `test` y `check` ejecutan el código del plugin en tu máquina, así que corre solo código que hayas revisado. `inspect` muestra lo que el plugin agrega y los permisos que pide; pega esa salida en la descripción del PR para que quien revise vea exactamente qué se aprueba al instalarlo.

## Reglas

- Nada de rutas personales (`C:\Users\<tu-usuario>`, la ruta donde está instalado Orca), ids de workspace, nombres de máquina ni puertos que solo existen en tu equipo. Lo que cambie entre devs va como ajuste del plugin (`contributes.settings` con `settings:own`) o se detecta en tiempo de ejecución.
- Nada de secretos en el código ni en el historial: tokens, contraseñas o cadenas de conexión van en `secrets` de Orca (`secrets:own`) y los ingresa cada dev.
- Permisos mínimos: el `execution` más bajo que alcance y solo las capacidades que de verdad usa el plugin. Cada permiso extra es algo que todos los demás tienen que aprobar.
- Textos en español: nombre, descripción, comandos, paneles, ajustes, mensajes y el README del plugin.

## Publicar una versión

Son dos pasos, porque la entrada del índice tiene que apuntar a un commit que ya esté en `main`.

1. **Código.** Sube el `version` del manifiesto (semver: parche para arreglos, menor para funciones nuevas, mayor si cambia algo que obliga a reconfigurar) y abre un PR con los cambios del plugin. Alguien del equipo lo revisa y lo aprueba.
2. **Índice.** Con el PR ya mergeado, actualiza tu `main` local y genera la entrada:

   ```sh
   orca plugin release-entry plugins/<id>
   ```

   Imprime la entrada de `releases` (versión, commit, `contentHash`, permisos y lo que agrega) y el `source.path`. Pégala en `orca-catalog.json` como primer elemento de `releases` del plugin; las anteriores se quedan debajo. Si el plugin es nuevo, agrega su entrada completa:

   ```json
   {
     "id": "psinet.<id>",
     "source": { "kind": "git", "url": "https://github.com/MatiasPsinet/orca-plugins.git", "ref": "main", "path": "plugins/<id>" },
     "description": "Una o dos frases.",
     "categories": ["panels"],
     "releases": [ ...lo que imprimió release-entry... ]
   }
   ```

   Corre `orca plugin validate orca-catalog.json` y abre un segundo PR solo con el índice.

`release-entry` calcula el hash sobre lo que está commiteado, no sobre tu carpeta, y avisa si tienes cambios sin commit. Generarla en `main` después del merge evita que un squash o un rebase deje el índice apuntando a un commit que ya no existe.

Para probar la versión antes del segundo PR, cárgala en desarrollo con `orca plugin dev watch plugins/<id>`; queda como `local.<id>` y se descarga con Ctrl+C, sin tocar la instalada desde el catálogo.

## Si lo tenías instalado desde una carpeta

Un plugin instalado con `orca plugin install <carpeta>` queda como `local.<id>`, y el del catálogo como `psinet.<id>`: para Orca son dos plugins distintos, cada uno con sus permisos y sus ajustes. Para no ver el panel y la barra de estado repetidos, instala el del catálogo, desinstala el local (`orca plugin uninstall local.<id>`) y vuelve a cargar los ajustes del plugin en Settings → Plugins.
