// Cliente REST mínimo de Azure DevOps. Solo corre en el worker (los paneles no tienen red).
import type { ErrorCode, Identity, Iteration, Result, SprintData, SprintQuery, Team, WorkItem, WorkItemType } from './protocol'

export const ORGANIZATION = 'psinet-ti'
export const PROJECT = 'Psinet-core-app'
const BASE = `https://dev.azure.com/${ORGANIZATION}`
const API = 'api-version=7.0'
const FIELDS = ['System.Id', 'System.Title', 'System.WorkItemType', 'System.State', 'System.AssignedTo']
const BATCH = 200

/**
 * Tipos de Azure que el panel muestra como 'User Story'. Psinet-core-app usa el proceso Scrum, donde
 * las historias son 'Product Backlog Item'; 'User Story' es el nombre en el proceso Agile.
 */
const STORY_TYPES = ['Product Backlog Item', 'User Story']
const QUERY_TYPES = [...STORY_TYPES, 'Bug'].map((t) => `'${t}'`).join(', ')

export function failure(code: ErrorCode, message: string): Error & { code: ErrorCode } {
  return Object.assign(new Error(message), { code })
}

/** Convierte lo que lance `run` en una respuesta `ok: false` con su código. */
export async function asResult<T>(run: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, value: await run() }
  } catch (error) {
    const { code, message } = error as { code?: unknown; message?: unknown }
    const known: ErrorCode[] = ['no_token', 'token_invalid', 'azure_error']
    return {
      ok: false,
      code: known.includes(code as ErrorCode) ? (code as ErrorCode) : 'azure_error',
      message: typeof message === 'string' && message ? message : 'Error inesperado.'
    }
  }
}

export const TOKEN_INVALID_MESSAGE = 'El token es inválido o venció. Pega uno nuevo.'

type Fetch = typeof fetch

export class AzureClient {
  constructor(
    private readonly token: string,
    private readonly fetchImpl: Fetch = fetch
  ) {}

  private async call<T>(url: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    let res: Response
    try {
      res = await this.fetchImpl(url, {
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
        throw failure('azure_error', `Sin permisos en Azure DevOps (403)${message ? `: ${message}` : ''}`)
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

  async me(): Promise<Identity> {
    const data = await this.call<ConnectionData>(`${BASE}/_apis/connectionData`)
    const user = data.authenticatedUser
    if (!user?.id) throw failure('token_invalid', TOKEN_INVALID_MESSAGE)
    return {
      id: user.id,
      name: user.providerDisplayName ?? user.customDisplayName ?? '',
      email: user.properties?.Account?.$value ?? ''
    }
  }

  async defaultTeamId(): Promise<string | null> {
    const data = await this.call<{ defaultTeam?: { id: string } }>(
      `${BASE}/_apis/projects/${encodeURIComponent(PROJECT)}?${API}`
    )
    return data.defaultTeam?.id ?? null
  }

  async teams(): Promise<Team[]> {
    const data = await this.call<{ value: Team[] }>(
      `${BASE}/_apis/projects/${encodeURIComponent(PROJECT)}/teams?$top=500&${API}`
    )
    return data.value
      .map((team) => ({ id: team.id, name: team.name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'))
  }

  async iterations(teamId: string): Promise<Iteration[]> {
    const data = await this.call<{ value: RawIteration[] }>(
      `${BASE}/${encodeURIComponent(PROJECT)}/${encodeURIComponent(teamId)}/_apis/work/teamsettings/iterations?${API}`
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
      ` WHERE [System.TeamProject] = '${wiql(PROJECT)}'` +
      ` AND [System.IterationPath] = '${wiql(iterationPath)}'` +
      ` AND [System.WorkItemType] IN (${QUERY_TYPES})` +
      ' ORDER BY [System.Id]'
    const result = await this.call<{ workItems: { id: number }[] }>(
      `${BASE}/${encodeURIComponent(PROJECT)}/_apis/wit/wiql?${API}`,
      { method: 'POST', body: { query } }
    )
    const ids = result.workItems.map((w) => w.id)
    const chunks = Array.from({ length: Math.ceil(ids.length / BATCH) }, (_, i) => ids.slice(i * BATCH, (i + 1) * BATCH))
    const pages = await Promise.all(
      chunks.map((chunk) =>
        this.call<{ value: RawWorkItem[] }>(`${BASE}/${encodeURIComponent(PROJECT)}/_apis/wit/workitemsbatch?${API}`, {
          method: 'POST',
          body: { ids: chunk, fields: FIELDS }
        })
      )
    )
    return pages.flatMap((page) => page.value).map(toWorkItem)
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
  const [me, teams, defaultTeamId] = await Promise.all([client.me(), client.teams(), client.defaultTeamId()])
  const team = pickTeam(teams, query.teamId, defaultTeamId)
  if (!team) throw failure('azure_error', `El proyecto ${PROJECT} no tiene equipos visibles con este token.`)
  const iterations = await client.iterations(team.id)
  const iteration = pickIteration(iterations, query.iterationId)
  const items = iteration ? await client.workItems(iteration.path) : []
  return {
    me,
    teams,
    teamId: team.id,
    iterations,
    iterationId: iteration?.id ?? null,
    items,
    fetchedAt: Date.now()
  }
}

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
  STORY_TYPES.includes(azureType ?? '') ? 'User Story' : 'Bug'

function toWorkItem(raw: RawWorkItem): WorkItem {
  const f = raw.fields
  const who = f['System.AssignedTo']
  return {
    id: raw.id,
    title: String(f['System.Title'] ?? ''),
    type: toType(f['System.WorkItemType']),
    state: String(f['System.State'] ?? ''),
    assignedTo: who
      ? { id: who.id ?? '', name: who.displayName ?? who.uniqueName ?? '', email: who.uniqueName ?? '' }
      : null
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
  }
}
