// Selector de proyecto del panel (src/panel.tsx): lista los proyectos de la organización que el token
// puede ver y, al elegir uno, lo guarda en el ajuste "Proyecto de Azure DevOps" (settings:own). Así la
// elección se recuerda al reiniciar Orca, se ve en Settings y el worker y las dos secciones la siguen.
import { atom, Callout, plugin, read, Select, set, settings, Stack, Text } from 'orca'
import type { ListaProyectos } from './protocol'
import './protocol'

const TIMEOUT_MS = 60_000

/** La última lista que trajo el worker; null si aún no llega o falta el token. */
const listaAtom = atom<ListaProyectos | null>(null)
/** Por qué no se pudo cambiar de proyecto (al guardar el ajuste). */
const errorAtom = atom<string>('')

let generacion = 0

export async function cargar(): Promise<void> {
  const mia = ++generacion
  try {
    const r = await plugin.request('proyectos.listar', {}, { timeoutMs: TIMEOUT_MS })
    if (mia !== generacion) return
    // Sin token o con el token vencido el panel muestra el formulario: no hay nada que elegir.
    set(listaAtom, r.ok ? r.value : null)
  } catch {
    if (mia === generacion) set(listaAtom, null)
  }
}

/** Pide la lista al abrir el panel y cada vez que cambian los ajustes (puede cambiar la organización). */
export function setup(): () => void {
  void cargar()
  const cambios = settings.onDidChange(() => void cargar())
  return () => cambios.dispose()
}

/**
 * Cambia el proyecto del panel. `antes` corre antes de guardar el ajuste (la sección del sprint olvida el
 * equipo y el sprint del anterior) y `despues` cuando ya está guardado (vuelve a pedir las secciones).
 */
export async function elegir(nombre: string, antes: () => void, despues: () => Promise<void>): Promise<void> {
  const lista = read(listaAtom)
  const elegido = lista?.proyectos.find((p) => p.nombre === nombre)
  if (!lista || !elegido || elegido.nombre === lista.actual) return
  set(errorAtom, '')
  set(listaAtom, { ...lista, actual: elegido.nombre })
  antes()
  try {
    await settings.set('proyecto', elegido.url)
  } catch (error) {
    set(listaAtom, lista)
    set(errorAtom, `No se pudo cambiar de proyecto: ${(error as Error)?.message ?? error}`)
  }
  await despues()
}

/** El nombre del proyecto del panel, si ya se sabe. */
export const actual = (): string | null => read(listaAtom)?.actual ?? null

/**
 * El selector, arriba del panel. Con un solo proyecto visible no se muestra (no hay nada que elegir),
 * salvo que haya un aviso: entonces dice qué permiso le falta al token para listar los demás.
 */
export function SelectorProyecto({ onChange }: { onChange: (nombre: string) => void }) {
  const lista = read(listaAtom)
  const error = read(errorAtom)
  if (!lista) return null
  const varios = lista.proyectos.length > 1
  if (!varios && !lista.aviso && !error) return null
  return (
    <Stack gap="xs">
      {varios ? (
        <Select
          label="Proyecto"
          value={lista.actual}
          options={lista.proyectos.map((p) => ({ value: p.nombre, label: p.nombre }))}
          onChange={onChange}
        />
      ) : null}
      {lista.aviso ? (
        <Callout tone="warning" icon="info" title={`Proyecto: ${lista.actual}`}>
          {lista.aviso}
        </Callout>
      ) : null}
      {error ? (
        <Text size="xs" tone="danger">
          {error}
        </Text>
      ) : null}
    </Stack>
  )
}
