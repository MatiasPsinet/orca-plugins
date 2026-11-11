// Contrato panel ↔ worker: src/panel.tsx y src/worker.ts lo leen.
// Los errores viajan dentro de la respuesta (`ok: false`), no como rechazo: Orca convierte el
// `code` propio de un handler que lanza en `action_failed`.
//   no_token       → no hay PAT guardado
//   token_invalid  → Azure respondió 401/203 (PAT inválido o vencido)
//   azure_error    → cualquier otra falla de Azure o de red
export {}

export type ErrorCode = 'no_token' | 'token_invalid' | 'azure_error'
export type Result<T> = { ok: true; value: T } | { ok: false; code: ErrorCode; message: string }

export type WorkItemType = 'User Story' | 'Bug'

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

declare module 'orca' {
  interface PluginRequests {
    /** Trae equipos, sprints y work items del sprint pedido. */
    'sprint.load': { input: SprintQuery; output: Result<SprintData> }
    /** Valida el PAT contra Azure y lo guarda en secrets. */
    'token.save': { input: { token: string }; output: Result<null> }
    /** Borra el PAT guardado. */
    'token.clear': { input: {}; output: { ok: true } }
  }
}
