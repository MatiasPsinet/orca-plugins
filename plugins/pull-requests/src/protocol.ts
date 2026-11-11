/** Un PR de otra persona que está por delante del mío en el mismo repo y rama destino. */
export type PrAjeno = { id: number; titulo: string; autor: string; creado: number; url: string }

/** Un hilo de comentarios sin resolver. */
export type Hilo = { autor: string; extracto: string; respuestas: number; ultimoEn: number | null }

export type PrMio = {
  id: number
  repo: string
  titulo: string
  origen: string
  destino: string
  creado: number
  borrador: boolean
  conflictos: boolean
  url: string
  cola: PrAjeno[]
  pendientes: Hilo[]
}

export type EstadoPrs = {
  /** sin-proyecto: falta el ajuste; error: no se pudo consultar (ver `error`). */
  estado: 'cargando' | 'sin-proyecto' | 'ok' | 'error'
  mios: PrMio[]
  actualizadoEn: number | null
  error: string | null
  actualizando: boolean
}

declare module 'orca' {
  interface PluginRequests {
    'prs.get': { input: Record<string, never>; output: EstadoPrs }
    /** Vuelve a consultar ahora; responde al tiro y el panel sigue `prs.get`. */
    'prs.actualizar': { input: Record<string, never>; output: { iniciado: boolean } }
    'pr.abrir': { input: { url: string }; output: { abierto: boolean } }
  }
}
