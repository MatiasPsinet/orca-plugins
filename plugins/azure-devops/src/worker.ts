// Worker del plugin: hace las llamadas HTTP a Azure DevOps (los paneles no tienen red) y guarda el
// PAT en secrets (secrets:own). El sprint y los PR usan el mismo token. Nunca lee tokens del disco.
import type { OrcaWorkerApi } from 'orca/worker'
import {
  asResult,
  AzureClient,
  codeOf,
  failure,
  faltanAlGuardar,
  listarProyectos,
  loadSprint,
  proyectoDelAjuste,
  TOKEN_INVALID_MESSAGE
} from './azure'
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

  orca.panels.handle('proyectos.listar', () => asResult(async () => listarProyectos(await client(orca))))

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

  // La actualización periódica la pide el panel (src/panel.tsx), junto con la del sprint, para que
  // las dos secciones se actualicen a la vez.
  // Con otro proyecto (elegido en el panel o en Settings), los PR del anterior ya no sirven: la
  // sección vuelve a "cargando" en vez de mostrarlos hasta que llegue la consulta nueva.
  const leerAjusteProyecto = () => orca.settings.get('proyecto').then((v) => JSON.stringify(v ?? null), () => '')
  let ajusteProyecto: Promise<string> = leerAjusteProyecto()
  orca.settings.onDidChange(async () => {
    const anterior = await ajusteProyecto
    ajusteProyecto = leerAjusteProyecto()
    const otroProyecto = (await ajusteProyecto) !== anterior
    olvidar()
    if (otroProyecto && prs.estado !== 'sin-token') {
      prs = { estado: 'cargando', mios: [], actualizadoEn: null, error: null, actualizando: true }
    }
    void consultarPrs()
  })

  void consultarPrs()
}
