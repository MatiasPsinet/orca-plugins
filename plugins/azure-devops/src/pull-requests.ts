// Pull requests: lo que se consulta a Azure DevOps y cómo se arma lo que muestra el panel PRs.
import { AzureClient, conPermiso, PERMISO_PRS } from './azure'
import type { Build, EstadoBuild, Hilo, PrAjeno, PrMio } from './protocol'

const API = 'api-version=7.1'
/** `policy/evaluations` solo existe como preview. */
const API_POLITICAS = 'api-version=7.1-preview.1'

/** Lo que se usa de la respuesta de la API de pull requests. */
export type PrApi = {
  pullRequestId: number
  title: string
  status: string
  isDraft?: boolean
  mergeStatus?: string
  creationDate: string
  sourceRefName: string
  targetRefName: string
  createdBy: { id: string; displayName: string }
  repository: { id: string; name: string; project?: { id: string } }
}

/**
 * Lo que se usa de una evaluación de política (`policy/evaluations`). `context` no está documentado;
 * en las de build trae el build que la evaluó.
 */
export type EvaluacionApi = {
  status?: string
  configuration?: {
    isEnabled?: boolean
    isBlocking?: boolean
    type?: { id?: string; displayName?: string }
    settings?: { displayName?: string | null; buildDefinitionId?: number }
  }
  context?: { buildId?: number | null; buildDefinitionName?: string; isExpired?: boolean }
}

/** El tipo de política "Build" (build validation) de Azure DevOps. */
export const TIPO_BUILD = '0609b952-1397-4640-95ec-e00a01b2c241'

export type HiloApi = {
  status?: string
  isDeleted?: boolean
  comments?: { author?: { displayName?: string }; content?: string; commentType?: string; publishedDate?: string; isDeleted?: boolean }[]
}

const rama = (ref: string) => ref.replace(/^refs\/heads\//, '')

export const urlPr = (base: string, proyecto: string, repo: string, id: number) =>
  `${base}/${encodeURIComponent(proyecto)}/_git/${encodeURIComponent(repo)}/pullrequest/${id}`

/**
 * Los PR que están por delante del mío: activos, en el mismo repo, hacia la misma rama y creados antes,
 * sean de otras personas o míos (un PR mío anterior también se mergea primero). Del más antiguo al más
 * nuevo, que es el orden en que se suelen mergear. Los míos llevan "Yo" como autor.
 */
export function colaDe(mio: PrApi, activos: PrApi[], base: string, proyecto: string): PrAjeno[] {
  const creado = Date.parse(mio.creationDate)
  return activos
    .filter(pr => pr.repository.id === mio.repository.id
      && pr.targetRefName === mio.targetRefName
      && pr.pullRequestId !== mio.pullRequestId
      && Date.parse(pr.creationDate) < creado)
    .sort((a, b) => Date.parse(a.creationDate) - Date.parse(b.creationDate))
    .map(pr => ({
      id: pr.pullRequestId,
      titulo: pr.title,
      autor: pr.createdBy.id === mio.createdBy.id ? 'Yo' : pr.createdBy.displayName,
      creado: Date.parse(pr.creationDate),
      url: urlPr(base, proyecto, pr.repository.name, pr.pullRequestId),
    }))
}

/** Markdown y saltos de línea fuera, para que el extracto quepa en un tooltip. */
const extracto = (texto: string) => {
  const plano = texto.replace(/[`*_>#]/g, '').replace(/\s+/g, ' ').trim()
  return plano.length > 120 ? `${plano.slice(0, 117)}…` : plano
}

/**
 * Hilos de comentarios que siguen abiertos. Se descartan los del sistema (votos, actualizaciones,
 * cambios de revisores) y los borrados: solo quedan conversaciones de personas sin resolver.
 */
export function hilosPendientes(hilos: HiloApi[]): Hilo[] {
  return hilos.flatMap(h => {
    if (h.isDeleted || (h.status !== 'active' && h.status !== 'pending')) return []
    const comentarios = (h.comments ?? []).filter(c => !c.isDeleted && c.commentType !== 'system' && c.content?.trim())
    if (!comentarios.length) return []
    const primero = comentarios[0]
    const ultimo = comentarios[comentarios.length - 1]
    return [{
      autor: primero.author?.displayName ?? 'Alguien',
      extracto: extracto(primero.content!),
      respuestas: comentarios.length - 1,
      ultimoEn: Date.parse(ultimo.publishedDate ?? '') || null,
    }]
  })
}

export const urlBuild = (base: string, proyecto: string, buildId: number) =>
  `${base}/${encodeURIComponent(proyecto)}/_build/results?buildId=${buildId}`

const ESTADOS_BUILD: Record<string, EstadoBuild> = {
  queued: 'pendiente',
  running: 'en-curso',
  approved: 'exitoso',
  rejected: 'fallido',
  broken: 'fallido',
}

/** Primero lo que hay que mirar: fallidos, expirados, en curso, pendientes y al final los exitosos. */
const ORDEN_BUILD: EstadoBuild[] = ['fallido', 'expirado', 'en-curso', 'pendiente', 'exitoso']

/**
 * Las políticas de build validation del PR. Se descartan las de otros tipos (revisores, work items…),
 * las deshabilitadas y las que no aplican (p. ej. un filtro de rutas que el PR no toca).
 */
export function buildsDe(evaluaciones: EvaluacionApi[], base: string, proyecto: string): Build[] {
  return evaluaciones
    .flatMap((ev): Build[] => {
      const conf = ev.configuration
      const esBuild = conf?.type?.id === TIPO_BUILD || conf?.type?.displayName === 'Build'
      const estado = ESTADOS_BUILD[ev.status ?? '']
      if (!esBuild || conf?.isEnabled === false || !estado) return []
      const buildId = ev.context?.buildId
      const definicion = conf?.settings?.buildDefinitionId
      return [{
        nombre: conf?.settings?.displayName?.trim() || ev.context?.buildDefinitionName || (definicion ? `Pipeline ${definicion}` : 'Build'),
        estado: ev.context?.isExpired && estado !== 'en-curso' && estado !== 'fallido' ? 'expirado' : estado,
        obligatorio: conf?.isBlocking !== false,
        url: buildId ? urlBuild(base, proyecto, buildId) : null,
      }]
    })
    .sort((a, b) => ORDEN_BUILD.indexOf(a.estado) - ORDEN_BUILD.indexOf(b.estado) || a.nombre.localeCompare(b.nombre, 'es'))
}

/**
 * El build validation de un PR. Usa el mismo permiso que el resto de la sección (Code → Read); si
 * igual falla, el PR se muestra sin él y con el motivo, en vez de romper la sección.
 */
async function cargarBuilds(client: AzureClient, pr: PrApi): Promise<Pick<PrMio, 'builds' | 'errorBuilds'>> {
  const { base, proyecto } = client.proyecto
  const proyectoId = pr.repository.project?.id
  if (!proyectoId) return { builds: [], errorBuilds: 'Azure no indicó el proyecto del PR.' }
  const artefacto = encodeURIComponent(`vstfs:///CodeReview/CodeReviewId/${proyectoId}/${pr.pullRequestId}`)
  try {
    const { value } = await client.call<{ value: EvaluacionApi[] }>(
      `${encodeURIComponent(proyecto)}/_apis/policy/evaluations?artifactId=${artefacto}&${API_POLITICAS}`)
    return { builds: buildsDe(value ?? [], base, proyecto), errorBuilds: null }
  } catch (error) {
    const mensaje = (error as { message?: unknown } | null)?.message
    return { builds: [], errorBuilds: typeof mensaje === 'string' && mensaje ? mensaje : 'Error inesperado.' }
  }
}

export function armarMio(pr: PrApi, activos: PrApi[], hilos: HiloApi[], base: string, proyecto: string): PrMio {
  return {
    id: pr.pullRequestId,
    repo: pr.repository.name,
    titulo: pr.title,
    origen: rama(pr.sourceRefName),
    destino: rama(pr.targetRefName),
    creado: Date.parse(pr.creationDate),
    borrador: !!pr.isDraft,
    conflictos: pr.mergeStatus === 'conflicts',
    url: urlPr(base, proyecto, pr.repository.name, pr.pullRequestId),
    cola: colaDe(pr, activos, base, proyecto),
    pendientes: hilosPendientes(hilos),
  }
}

/** Mis PR activos del proyecto, del más nuevo al más antiguo, con su cola y sus comentarios. */
export async function cargarMios(client: AzureClient, yo: string): Promise<PrMio[]> {
  const { base, proyecto } = client.proyecto
  const p = encodeURIComponent(proyecto)
  return conPermiso(client, PERMISO_PRS, async () => {
    const { value: activos } = await client.call<{ value: PrApi[] }>(`${p}/_apis/git/pullrequests?searchCriteria.status=active&$top=500&${API}`)
    const mios = activos.filter(pr => pr.createdBy.id === yo)
    const conHilos = await Promise.all(mios.map(async pr => {
      const [{ value: hilos }, builds] = await Promise.all([
        client.call<{ value: HiloApi[] }>(`${p}/_apis/git/repositories/${pr.repository.id}/pullRequests/${pr.pullRequestId}/threads?${API}`)
          .catch(() => ({ value: [] as HiloApi[] })),
        cargarBuilds(client, pr),
      ])
      return { ...armarMio(pr, activos, hilos, base, proyecto), ...builds }
    }))
    return conHilos.sort((a, b) => b.creado - a.creado)
  })
}
