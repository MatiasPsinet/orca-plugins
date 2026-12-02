// Cliente REST mínimo de Azure DevOps y carga del sprint. Solo corre en el worker (los paneles no
// tienen red).
import type {
  ErrorCode,
  Identity,
  Iteration,
  ListaProyectos,
  ProyectoAzure,
  Result,
  SprintData,
  SprintQuery,
  Team,
  WorkItem,
  WorkItemType
} from './protocol'

export const PROYECTO_POR_DEFECTO = 'https://dev.azure.com/psinet-ti/Psinet-core-app'
const API = 'api-version=7.0'
const API_PROYECTOS = 'api-version=7.1'
const FIELDS = ['System.Id', 'System.Title', 'System.WorkItemType', 'System.State', 'System.AssignedTo', 'System.ChangedDate', 'Microsoft.VSTS.Common.StateChangeDate']
const BATCH = 200

/**
 * Tipos de Azure que el panel muestra como 'User Story'. Psinet-core-app usa el proceso Scrum, donde
 * las historias son 'Product Backlog Item'; 'User Story' es el nombre en el proceso Agile.
 */
const STORY_TYPES = ['Product Backlog Item', 'User Story']
const QUERY_TYPES = [...STORY_TYPES, 'Bug', 'Spike'].map((t) => `'${t}'`).join(', ')

export interface Proyecto {
  /** https://dev.azure.com/<org> */
  base: string
  org: string
  proyecto: string
}

/** "https://dev.azure.com/<org>/<proyecto>" (con o sin barra final, comillas o espacios); null si no se reconoce. */
export function leerProyecto(url: unknown): Proyecto | null {
  if (typeof url !== 'string') return null
  const m = url.trim().replace(/^["']|["']$/g, '').match(/^https:\/\/dev\.azure\.com\/([^/\s]+)\/([^/?#]+)/i)
  if (!m) return null
  return { base: `https://dev.azure.com/${m[1]}`, org: m[1], proyecto: decodeURIComponent(m[2]).trim() }
}

/** El ajuste del proyecto; vacío usa el de Psinet. */
export function proyectoDelAjuste(valor: unknown): Proyecto {
  const texto = typeof valor === 'string' ? valor.trim() : ''
  const proyecto = leerProyecto(texto || PROYECTO_POR_DEFECTO)
  if (!proyecto) {
    throw failure(
      'azure_error',
      `El ajuste "Proyecto de Azure DevOps" no es una URL válida (${texto}). Corrígelo en Settings → Plugins → Azure DevOps; por ejemplo ${PROYECTO_POR_DEFECTO}.`
    )
  }
  return proyecto
}

export function failure(code: ErrorCode, message: string): Error & { code: ErrorCode } {
  return Object.assign(new Error(message), { code })
}

/** La URL del proyecto, como la guarda el ajuste "Proyecto de Azure DevOps". */
export const urlProyecto = (proyecto: Proyecto): string => `${proyecto.base}/${encodeURIComponent(proyecto.proyecto)}`

/** El permiso del PAT que usa cada sección. */
export const PERMISO_SPRINT = 'Work Items → Read'
export const PERMISO_PRS = 'Code → Read'
/** El que pide la lista de proyectos del selector (scope `vso.project`). */
export const PERMISO_PROYECTOS = 'Project and Team → Read'

const DONDE_EDITAR =
  'En Azure DevOps (User settings → Personal access tokens), edita el token y márcalo; editarlo no cambia su valor'

/** Para el formulario: el token no se guarda hasta que tenga todo lo que falta. */
export const faltanAlGuardar = (faltan: readonly string[]): string =>
  `Al token le falta el permiso ${faltan.join(' y ')}. ${DONDE_EDITAR}, así que después vuelve a guardarlo aquí.`

/** Para una sección: el token ya está guardado, basta con agregarle el permiso y actualizar. */
export const faltaEnUso = (permiso: string): string =>
  `Al token le falta el permiso ${permiso}. ${DONDE_EDITAR}, así que después basta con ⟳.`

/** Un 401/203/redirección (token_invalid) o un 403: Azure no dejó leer eso con este token. */
const sinAcceso = (error: unknown): boolean =>
  codeOf(error) === 'token_invalid' || (error as { forbidden?: boolean } | null)?.forbidden === true

export const codeOf = (error: unknown): ErrorCode | undefined => (error as { code?: ErrorCode } | null)?.code

/** Convierte lo que lance `run` en una respuesta `ok: false` con su código. */
export async function asResult<T>(run: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, value: await run() }
  } catch (error) {
    const { message } = error as { message?: unknown }
    const code = codeOf(error)
    const known: ErrorCode[] = ['no_token', 'token_invalid', 'azure_error']
    return {
      ok: false,
      code: code && known.includes(code) ? code : 'azure_error',
      message: typeof message === 'string' && message ? message : 'Error inesperado.'
    }
  }
}

export const TOKEN_INVALID_MESSAGE = 'El token es inválido o venció. Pega uno nuevo.'

type Fetch = typeof fetch

export class AzureClient {
  constructor(
    private readonly token: string,
    readonly proyecto: Proyecto,
    private readonly fetchImpl: Fetch = fetch
  ) {}

  /** `ruta` es relativa a la organización (https://dev.azure.com/<org>/). */
  async call<T>(ruta: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    let res: Response
    try {
      res = await this.fetchImpl(`${this.proyecto.base}/${ruta}`, {
        method: init.method ?? 'GET',
        redirect: 'manual',
        headers: {
          Authorization: `Basic ${btoa(`:${this.token}`)}`,
          Accept: 'application/json',
          ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' })
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body)
      })
    } catch (error) {
      throw failure('azure_error', `No se pudo conectar con Azure DevOps: ${(error as Error)?.message ?? error}`)
    }
    // 401: PAT rechazado. 203 o redirección: Azure devuelve la página de login (PAT vencido o revocado).
    if (res.status === 401 || res.status === 203 || (res.status >= 300 && res.status < 400)) {
      throw failure('token_invalid', TOKEN_INVALID_MESSAGE)
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      const message = safeMessage(detail)
      if (res.status === 403) {
        throw Object.assign(failure('azure_error', `Sin permisos en Azure DevOps (403)${message ? `: ${message}` : ''}`), {
          forbidden: true
        })
      }
      throw failure('azure_error', `Azure DevOps respondió ${res.status}${message ? `: ${message}` : ''}`)
    }
    try {
      return (await res.json()) as T
    } catch {
      // Una respuesta que no es JSON con 200 también es la página de login.
      throw failure('token_invalid', TOKEN_INVALID_MESSAGE)
    }
  }

  private get p(): string {
    return encodeURIComponent(this.proyecto.proyecto)
  }

  async me(): Promise<Identity> {
    const data = await this.call<ConnectionData>('_apis/connectionData')
    const user = data.authenticatedUser
    if (!user?.id) throw failure('token_invalid', TOKEN_INVALID_MESSAGE)
    return {
      id: user.id,
      name: user.providerDisplayName ?? user.customDisplayName ?? '',
      email: user.properties?.Account?.$value ?? ''
    }
  }

  /**
   * Los permisos que el token no tiene, de los que necesitan las dos secciones. Prueba una lectura
   * barata de cada uno; un error que no sea de acceso (red, proyecto mal escrito) no cuenta como falta.
   */
  async permisosFaltantes(): Promise<string[]> {
    const probar = (ruta: string, permiso: string) =>
      this.call(ruta).then(
        () => null,
        (error) => (sinAcceso(error) ? permiso : null)
      )
    const faltan = await Promise.all([
      probar(`${this.p}/_apis/wit/workitemtypes?${API}`, PERMISO_SPRINT),
      probar(`${this.p}/_apis/git/repositories?${API}`, PERMISO_PRS)
    ])
    return faltan.filter((p): p is string => p !== null)
  }

  /** Los nombres de los proyectos de la organización que el token puede ver. */
  async proyectos(): Promise<string[]> {
    const data = await this.call<{ value?: { name?: string }[] }>(`_apis/projects?$top=500&${API_PROYECTOS}`)
    return (data.value ?? []).map((p) => p.name ?? '').filter(Boolean)
  }

  async defaultTeamId(): Promise<string | null> {
    const data = await this.call<{ defaultTeam?: { id: string } }>(`_apis/projects/${this.p}?${API}`)
    return data.defaultTeam?.id ?? null
  }

  async teams(): Promise<Team[]> {
    const data = await this.call<{ value: Team[] }>(`_apis/projects/${this.p}/teams?$top=500&${API}`)
    return data.value
      .map((team) => ({ id: team.id, name: team.name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'))
  }

  async iterations(teamId: string): Promise<Iteration[]> {
    const data = await this.call<{ value: RawIteration[] }>(
      `${this.p}/${encodeURIComponent(teamId)}/_apis/work/teamsettings/iterations?${API}`
    )
    return data.value.map((it) => ({
      id: it.id,
      name: it.name,
      path: it.path,
      timeFrame: it.attributes?.timeFrame ?? null,
      startDate: it.attributes?.startDate ?? null,
      finishDate: it.attributes?.finishDate ?? null
    }))
  }

  async workItems(iterationPath: string): Promise<WorkItem[]> {
    const query =
      'SELECT [System.Id] FROM WorkItems' +
      ` WHERE [System.TeamProject] = '${wiql(this.proyecto.proyecto)}'` +
      ` AND [System.IterationPath] = '${wiql(iterationPath)}'` +
      ` AND [System.WorkItemType] IN (${QUERY_TYPES})` +
      ' ORDER BY [System.Id]'
    const result = await this.call<{ workItems: { id: number }[] }>(`${this.p}/_apis/wit/wiql?${API}`, {
      method: 'POST',
      body: { query }
    })
    const ids = result.workItems.map((w) => w.id)
    const chunks = Array.from({ length: Math.ceil(ids.length / BATCH) }, (_, i) => ids.slice(i * BATCH, (i + 1) * BATCH))
    const pages = await Promise.all(
      chunks.map((chunk) =>
        this.call<{ value: RawWorkItem[] }>(`${this.p}/_apis/wit/workitemsbatch?${API}`, {
          method: 'POST',
          body: { ids: chunk, fields: FIELDS }
        })
      )
    )
    return pages.flatMap((page) => page.value).map((raw) => toWorkItem(raw, this.proyecto))
  }
}

/**
 * Corre `run` y, si Azure no deja leer (401, 203 o 403) pero el mismo token sí sirve para
 * identificarse, el problema no es que esté vencido sino que le falta el permiso `permiso`.
 */
export async function conPermiso<T>(client: AzureClient, permiso: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (!sinAcceso(error)) throw error
    const identificado = await client.me().then(
      () => true,
      () => false
    )
    if (!identificado) throw error
    throw failure('azure_error', faltaEnUso(permiso))
  }
}

/** Elige el sprint: el pedido si existe, si no el actual, si no el último que empezó. */
export function pickIteration(iterations: readonly Iteration[], wanted: string | null, now = Date.now()): Iteration | null {
  return (
    iterations.find((it) => it.id === wanted) ??
    iterations.find((it) => it.timeFrame === 'current') ??
    [...iterations].reverse().find((it) => it.startDate !== null && Date.parse(it.startDate) <= now) ??
    iterations[0] ??
    null
  )
}

export function pickTeam(teams: readonly Team[], wanted: string | null, defaultTeamId: string | null): Team | null {
  return teams.find((t) => t.id === wanted) ?? teams.find((t) => t.id === defaultTeamId) ?? teams[0] ?? null
}

export async function loadSprint(client: AzureClient, query: SprintQuery): Promise<SprintData> {
  return conPermiso(client, PERMISO_SPRINT, async () => {
    const [me, teams, defaultTeamId] = await Promise.all([client.me(), client.teams(), client.defaultTeamId()])
    const team = pickTeam(teams, query.teamId, defaultTeamId)
    if (!team) throw failure('azure_error', `El proyecto ${client.proyecto.proyecto} no tiene equipos visibles con este token.`)
    const iterations = await client.iterations(team.id)
    const iteration = pickIteration(iterations, query.iterationId)
    const items = iteration ? await client.workItems(iteration.path) : []
    return {
      me,
      project: client.proyecto.proyecto,
      teams,
      teamId: team.id,
      iterations,
      iterationId: iteration?.id ?? null,
      items,
      fetchedAt: Date.now()
    }
  })
}

export const faltaParaProyectos = (): string =>
  `Para cambiar de proyecto desde el panel, al token le falta el permiso ${PERMISO_PROYECTOS}. ${DONDE_EDITAR}, así que después basta con ⟳. Mientras tanto el panel sigue con este proyecto.`

/**
 * Los proyectos de la organización del ajuste para el selector del panel, con el actual siempre
 * incluido. Si Azure no deja listarlos, el panel sigue con el proyecto actual y un aviso; un token
 * vencido sí se informa como token_invalid (lo distingue `connectionData`).
 */
export async function listarProyectos(client: AzureClient): Promise<ListaProyectos> {
  const propio: ProyectoAzure = { nombre: client.proyecto.proyecto, url: urlProyecto(client.proyecto) }
  const soloElActual = (aviso: string): ListaProyectos => ({ actual: propio.nombre, proyectos: [propio], aviso })
  let nombres: string[]
  try {
    nombres = await client.proyectos()
  } catch (error) {
    if (!sinAcceso(error)) return soloElActual(`No se pudo traer la lista de proyectos: ${(error as Error).message}`)
    const identificado = await client.me().then(
      () => true,
      () => false
    )
    if (!identificado) throw error
    return soloElActual(faltaParaProyectos())
  }
  const proyectos: ProyectoAzure[] = nombres.map((nombre) => ({
    nombre,
    url: urlProyecto({ ...client.proyecto, proyecto: nombre })
  }))
  // Azure no distingue mayúsculas en el nombre: el ajuste puede venir escrito distinto.
  const actual = proyectos.find((p) => p.nombre.toLowerCase() === propio.nombre.toLowerCase())
  if (!actual) proyectos.push(propio)
  proyectos.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
  return { actual: actual?.nombre ?? propio.nombre, proyectos, aviso: null }
}

export const workItemUrl = (proyecto: Proyecto, id: number | string): string =>
  `${proyecto.base}/${encodeURIComponent(proyecto.proyecto)}/_workitems/edit/${id}`

const wiql = (value: string): string => value.replace(/'/g, "''")

function safeMessage(body: string): string {
  try {
    const message = (JSON.parse(body) as { message?: unknown }).message
    return typeof message === 'string' ? message.slice(0, 300) : ''
  } catch {
    return ''
  }
}

const toType = (azureType: string | undefined): WorkItemType =>
  STORY_TYPES.includes(azureType ?? '') ? 'User Story' : azureType === 'Spike' ? 'Spike' : 'Bug'

/** Una fecha ISO de Azure en ms; null si falta o no se entiende (la respuesta al panel tiene que ser JSON). */
function aMs(fecha: string | undefined): number | null {
  const ms = fecha ? Date.parse(fecha) : NaN
  return Number.isNaN(ms) ? null : ms
}

function toWorkItem(raw: RawWorkItem, proyecto: Proyecto): WorkItem {
  const f = raw.fields
  const who = f['System.AssignedTo']
  return {
    id: raw.id,
    title: String(f['System.Title'] ?? ''),
    type: toType(f['System.WorkItemType']),
    state: String(f['System.State'] ?? ''),
    assignedTo: who
      ? { id: who.id ?? '', name: who.displayName ?? who.uniqueName ?? '', email: who.uniqueName ?? '' }
      : null,
    url: workItemUrl(proyecto, raw.id),
    modificado: aMs(f['System.ChangedDate']),
    enEstadoDesde: aMs(f['Microsoft.VSTS.Common.StateChangeDate'])
  }
}

interface ConnectionData {
  authenticatedUser?: {
    id?: string
    providerDisplayName?: string
    customDisplayName?: string
    properties?: { Account?: { $value?: string } }
  }
}

interface RawIteration {
  id: string
  name: string
  path: string
  attributes?: { startDate?: string | null; finishDate?: string | null; timeFrame?: 'past' | 'current' | 'future' }
}

interface RawWorkItem {
  id: number
  fields: {
    'System.Title'?: string
    'System.WorkItemType'?: string
    'System.State'?: string
    'System.AssignedTo'?: { id?: string; displayName?: string; uniqueName?: string }
    'System.ChangedDate'?: string
    'Microsoft.VSTS.Common.StateChangeDate'?: string
  }
}
