import type { Hilo, PrAjeno, PrMio } from './protocol'

/** "https://dev.azure.com/<org>/<proyecto>" (con o sin barra final o espacios); null si no se reconoce. */
export function leerProyecto(url: unknown): { base: string; org: string; proyecto: string } | null {
  if (typeof url !== 'string') return null
  const m = url.trim().replace(/^["']|["']$/g, '').match(/^https:\/\/dev\.azure\.com\/([^/\s]+)\/([^/\s?#]+)/i)
  if (!m) return null
  return { base: `https://dev.azure.com/${m[1]}`, org: m[1], proyecto: decodeURIComponent(m[2]) }
}

/** La salida de `git credential fill`: líneas clave=valor. */
export function leerCredencial(salida: string): { usuario: string; secreto: string } | null {
  const datos: Record<string, string> = {}
  for (const linea of salida.split(/\r?\n/)) {
    const i = linea.indexOf('=')
    if (i > 0) datos[linea.slice(0, i)] = linea.slice(i + 1)
  }
  return datos.password ? { usuario: datos.username ?? '', secreto: datos.password } : null
}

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
  repository: { id: string; name: string }
}

export type HiloApi = {
  status?: string
  isDeleted?: boolean
  comments?: { author?: { displayName?: string }; content?: string; commentType?: string; publishedDate?: string; isDeleted?: boolean }[]
}

const rama = (ref: string) => ref.replace(/^refs\/heads\//, '')

export const urlPr = (base: string, proyecto: string, repo: string, id: number) =>
  `${base}/${encodeURIComponent(proyecto)}/_git/${encodeURIComponent(repo)}/pullrequest/${id}`

/**
 * Los PR de otras personas que están por delante del mío: activos, en el mismo repo, hacia la misma
 * rama y creados antes. Del más antiguo al más nuevo, que es el orden en que se suelen mergear.
 */
export function colaDe(mio: PrApi, activos: PrApi[], base: string, proyecto: string): PrAjeno[] {
  const creado = Date.parse(mio.creationDate)
  return activos
    .filter(pr => pr.repository.id === mio.repository.id
      && pr.targetRefName === mio.targetRefName
      && pr.createdBy.id !== mio.createdBy.id
      && Date.parse(pr.creationDate) < creado)
    .sort((a, b) => Date.parse(a.creationDate) - Date.parse(b.creationDate))
    .map(pr => ({
      id: pr.pullRequestId,
      titulo: pr.title,
      autor: pr.createdBy.displayName,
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
