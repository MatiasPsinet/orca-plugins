// Contrato paneles ↔ worker: src/sprint.tsx, src/prs.tsx, src/proyectos.tsx y src/worker.ts lo leen.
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
  /** Última modificación en Azure (ms desde epoch); null si Azure no la trajo. */
  modificado: number | null
  /** Desde cuándo está en el estado actual (ms desde epoch); null si Azure no lo trajo. */
  enEstadoDesde?: number | null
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

// --- Proyectos ---

/** Un proyecto de la organización del ajuste, con la URL que se guarda en el ajuste al elegirlo. */
export interface ProyectoAzure {
  nombre: string
  url: string
}

export interface ListaProyectos {
  /** Nombre del proyecto que usa el panel ahora (el del ajuste). */
  actual: string
  /** Los proyectos que el token puede ver, ordenados; siempre incluye el actual. */
  proyectos: ProyectoAzure[]
  /** Por qué solo aparece el actual (p. ej. falta un permiso del token); null si la lista está completa. */
  aviso: string | null
}

// --- Pull requests ---

/** Un PR (de otra persona o mío) que está por delante del mío en el mismo repo y rama destino. */
export type PrAjeno = { id: number; titulo: string; autor: string; creado: number; url: string }

/** Un hilo de comentarios sin resolver. */
export type Hilo = { autor: string; extracto: string; respuestas: number; ultimoEn: number | null }

/**
 * Una política de build validation del PR. pendiente: aún no corre (o hay que volver a encolarla);
 * expirado: el build pasó pero quedó viejo (cambió la rama destino) y hay que volver a correrlo.
 */
export type EstadoBuild = 'pendiente' | 'en-curso' | 'exitoso' | 'fallido' | 'expirado'

export type Build = {
  /** El nombre del pipeline (o el que le dieron a la política). */
  nombre: string
  estado: EstadoBuild
  /** Si bloquea el merge (política requerida) o es opcional. */
  obligatorio: boolean
  /** La ejecución en Azure DevOps; null si todavía no hay una. */
  url: string | null
}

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
  /** Build validation del PR; vacío si no tiene. Opcional: un worker anterior no lo manda. */
  builds?: Build[]
  /** Por qué no se pudo leer el build validation (el resto del PR sí se muestra). */
  errorBuilds?: string | null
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
    /** Los proyectos de la organización para el selector del panel. */
    'proyectos.listar': { input: Record<string, never>; output: Result<ListaProyectos> }
    /** Valida el PAT contra Azure y lo guarda en secrets. Sirve para las dos secciones del panel. */
    'token.save': { input: { token: string }; output: Result<null> }
    /** Borra el PAT guardado. */
    'token.clear': { input: {}; output: { ok: true } }
  }
}
