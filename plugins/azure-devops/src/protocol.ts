// Contrato paneles ↔ worker: src/sprint.tsx, src/prs.tsx y src/worker.ts lo leen.
// Los errores del sprint viajan dentro de la respuesta (`ok: false`), no como rechazo: Orca convierte
// el `code` propio de un handler que lanza en `action_failed`.
//   no_token       → no hay PAT guardado
//   token_invalid  → Azure respondió 401/203 (PAT inválido o vencido)
//   azure_error    → cualquier otra falla de Azure, de red o del ajuste del proyecto
export {}

export type ErrorCode = 'no_token' | 'token_invalid' | 'azure_error'
export type Result<T> = { ok: true; value: T } | { ok: false; code: ErrorCode; message: string }

// --- Sprint ---

export type WorkItemType = 'User Story' | 'Bug' | 'Spike'

export interface Identity {
  id: string
  name: string
  email: string
}

export interface WorkItem {
  id: number
  title: string
  type: WorkItemType
  state: string
  assignedTo: Identity | null
  /** Página del work item en Azure DevOps. */
  url: string
  /** Detalle que se ve al expandir la card (fechas ISO; puede faltar si Azure no lo trae). */
  detalle?: DetalleWorkItem
}

export interface DetalleWorkItem {
  creado?: string
  creadoPor?: string
  modificado?: string
  modificadoPor?: string
  /** Desde cuándo está en el estado actual. */
  enEstadoDesde?: string
  prioridad?: number
  tags?: string[]
}

export interface Team {
  id: string
  name: string
}

export interface Iteration {
  id: string
  name: string
  path: string
  timeFrame: 'past' | 'current' | 'future' | null
  startDate: string | null
  finishDate: string | null
}

export interface SprintData {
  me: Identity
  /** Nombre del proyecto de Azure DevOps (del ajuste). */
  project: string
  teams: Team[]
  teamId: string
  iterations: Iteration[]
  /** Sprint mostrado; null si el equipo no tiene sprints. */
  iterationId: string | null
  items: WorkItem[]
  fetchedAt: number
}

export interface SprintQuery {
  /** Id del equipo elegido; null usa el equipo por defecto del proyecto. */
  teamId: string | null
  /** Id del sprint elegido; null usa el sprint actual. */
  iterationId: string | null
}

// --- Pull requests ---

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
  /**
   * sin-token: falta el PAT; token-invalido: Azure lo rechazó (vencido o revocado);
   * error: no se pudo consultar (ver `error`).
   */
  estado: 'cargando' | 'sin-token' | 'token-invalido' | 'ok' | 'error'
  mios: PrMio[]
  actualizadoEn: number | null
  error: string | null
  actualizando: boolean
}

declare module 'orca' {
  interface PluginRequests {
    /** Trae equipos, sprints y work items del sprint pedido. */
    'sprint.load': { input: SprintQuery; output: Result<SprintData> }
    /** El último estado de los PR que consultó el worker (consulta solo cada 2 minutos). */
    'prs.get': { input: Record<string, never>; output: EstadoPrs }
    /** Vuelve a consultar los PR ahora; responde al tiro y el panel sigue `prs.get`. */
    'prs.actualizar': { input: Record<string, never>; output: { iniciado: boolean } }
    /** Valida el PAT contra Azure y lo guarda en secrets. Sirve para las dos secciones del panel. */
    'token.save': { input: { token: string }; output: Result<null> }
    /** Borra el PAT guardado. */
    'token.clear': { input: {}; output: { ok: true } }
  }
}
