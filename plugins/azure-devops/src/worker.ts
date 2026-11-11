// Worker del plugin: hace las llamadas HTTP a Azure DevOps (los paneles no tienen red) y guarda el
// PAT en secrets (secrets:own). El sprint y los PR usan el mismo token. Nunca lee tokens del disco.
import type { OrcaWorkerApi } from 'orca/worker'
import { asResult, AzureClient, codeOf, failure, faltanAlGuardar, loadSprint, proyectoDelAjuste, TOKEN_INVALID_MESSAGE } from './azure'
import { intervaloMs } from './intervalo'
import { cargarMios } from './pull-requests'
import type { EstadoPrs } from './protocol'
import './protocol'

export const TOKEN_KEY = 'azure-pat'

async function client(orca: OrcaWorkerApi): Promise<AzureClient> {
  const proyecto = proyectoDelAjuste(await orca.settings.get('proyecto').catch(() => ''))
  const token = await orca.secrets.get(TOKEN_KEY)
  if (!token) throw failure('no_token', 'Falta el Personal Access Token de Azure DevOps.')
  return new AzureClient(token, proyecto)
}

let timer: ReturnType<typeof setInterval> | undefined

export default function activate(orca: OrcaWorkerApi): void {
  let prs: EstadoPrs = { estado: 'cargando', mios: [], actualizadoEn: null, error: null, actualizando: false }
  /** Mi id en Azure para la organización del ajuste; se olvida al cambiar el token o el ajuste. */
  let yo: { org: string; id: string } | null = null
  let consulta: Promise<void> | null = null
  /** Sube al guardar o borrar el token: una consulta que empezó antes ya no escribe su resultado. */
  let generacion = 0

  const olvidar = () => {
    generacion++
    yo = null
    consulta = null
  }

  const consultarPrs = (): Promise<void> => {
    if (consulta) return consulta
    const mia = generacion
    const fijar = (cambio: (anterior: EstadoPrs) => EstadoPrs) => {
      if (mia === generacion) prs = cambio(prs)
    }
    const esta: Promise<void> = (async () => {
      fijar((e) => ({ ...e, actualizando: true }))
      try {
        const c = await client(orca)
        if (yo?.org !== c.proyecto.org) yo = { org: c.proyecto.org, id: (await c.me()).id }
        const mios = await cargarMios(c, yo.id)
        fijar(() => ({ estado: 'ok', mios, actualizadoEn: Date.now(), error: null, actualizando: false }))
      } catch (error) {
        const code = codeOf(error)
        const message = error instanceof Error ? error.message : String(error)
        if (code === 'no_token') fijar(() => ({ estado: 'sin-token', mios: [], actualizadoEn: null, error: null, actualizando: false }))
        else if (code === 'token_invalid') fijar((e) => ({ ...e, estado: 'token-invalido', error: TOKEN_INVALID_MESSAGE, actualizando: false }))
        else fijar((e) => ({ ...e, estado: 'error', error: message, actualizando: false }))
      }
    })().finally(() => {
      if (consulta === esta) consulta = null
    })
    consulta = esta
    return esta
  }

  orca.panels.handle('sprint.load', (query) => asResult(async () => loadSprint(await client(orca), query)))

  orca.panels.handle('prs.get', () => prs)
  orca.panels.handle('prs.actualizar', () => {
    void consultarPrs()
    return { iniciado: true }
  })

  orca.panels.handle('token.save', ({ token }) =>
    asResult(async () => {
      const value = token.trim()
      if (!value) throw failure('token_invalid', 'Pega un token antes de guardar.')
      // Solo se guarda si Azure lo acepta y tiene los permisos de las dos secciones.
      const nuevo = new AzureClient(value, proyectoDelAjuste(await orca.settings.get('proyecto').catch(() => '')))
      await nuevo.me()
      const faltan = await nuevo.permisosFaltantes()
      if (faltan.length) throw failure('azure_error', faltanAlGuardar(faltan))
      await orca.secrets.set(TOKEN_KEY, value)
      olvidar()
      prs = { estado: 'cargando', mios: [], actualizadoEn: null, error: null, actualizando: true }
      void consultarPrs()
      return null
    })
  )

  orca.panels.handle('token.clear', async () => {
    await orca.secrets.delete(TOKEN_KEY)
    olvidar()
    prs = { estado: 'sin-token', mios: [], actualizadoEn: null, error: null, actualizando: false }
    return { ok: true as const }
  })

  /** Vuelve a programar la consulta periódica con el intervalo del ajuste. */
  const programar = async () => {
    const ms = intervaloMs(await orca.settings.get('intervalo').catch(() => undefined))
    if (timer) clearInterval(timer)
    timer = setInterval(() => void consultarPrs(), ms)
    // Que el intervalo no mantenga vivo el proceso por sí solo (p. ej. en los tests).
    ;(timer as { unref?: () => void }).unref?.()
  }

  orca.settings.onDidChange(() => {
    olvidar()
    void consultarPrs()
    void programar()
  })

  void consultarPrs()
  void programar()
}

export function deactivate(): void {
  if (timer) clearInterval(timer)
  timer = undefined
}
