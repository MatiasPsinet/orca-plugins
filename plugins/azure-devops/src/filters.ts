// Lógica pura de filtros: la usa el panel y la prueban los tests.
import type { Identity, WorkItem, WorkItemType } from './protocol'

export type Assignment = 'mine' | 'unassigned' | 'others'

export const ALL_TYPES: readonly WorkItemType[] = ['User Story', 'Bug', 'Spike']
export const ALL_ASSIGNMENTS: readonly Assignment[] = ['mine', 'unassigned', 'others']

export const DEFAULT_TYPES: WorkItemType[] = ['User Story', 'Bug', 'Spike']
export const DEFAULT_ASSIGNMENTS: Assignment[] = ['mine', 'unassigned']
/** Filtro de estado vacío = "Todos". */
export const ALL_STATES: string[] = []

export const ASSIGNMENT_LABELS: Record<Assignment, string> = {
  mine: 'Mías',
  unassigned: 'Sin asignar',
  others: 'Otros'
}

export interface Filters {
  types: readonly string[]
  assignments: readonly string[]
  /** Estados elegidos; vacío = todos. */
  states: readonly string[]
}

const same = (a: string, b: string): boolean => a !== '' && a.toLowerCase() === b.toLowerCase()

/** "Mías" compara el id de identidad del PAT y, si falta, el correo. */
export function classifyAssignment(item: Pick<WorkItem, 'assignedTo'>, me: Identity): Assignment {
  const who = item.assignedTo
  if (!who) return 'unassigned'
  return same(who.id, me.id) || same(who.email, me.email) ? 'mine' : 'others'
}

export function matches(item: WorkItem, filters: Filters, me: Identity): boolean {
  return (
    filters.types.includes(item.type) &&
    filters.assignments.includes(classifyAssignment(item, me)) &&
    stateMatches(item, filters)
  )
}

export function filterItems(items: readonly WorkItem[], filters: Filters, me: Identity): WorkItem[] {
  return items.filter((item) => matches(item, filters, me))
}

/** Cómo se ordena la lista de work items. */
export type Orden = 'id' | 'enEstado' | 'modificado' | 'estado' | 'asignado' | 'titulo' | 'tipo'

export const ORDEN_POR_DEFECTO: Orden = 'id'

export const ORDENES: ReadonlyArray<{ value: Orden; label: string }> = [
  { value: 'id', label: 'Número' },
  { value: 'enEstado', label: 'Cambio de estado' },
  { value: 'modificado', label: 'Última modificación' },
  { value: 'estado', label: 'Estado' },
  { value: 'asignado', label: 'Asignado' },
  { value: 'titulo', label: 'Título' },
  { value: 'tipo', label: 'Tipo' }
]

const texto = (a: string, b: string) => a.localeCompare(b, 'es', { sensitivity: 'base' })

/**
 * Ordena una copia de los items. Lo más reciente primero en "Cambio de estado" (el tiempo en el estado
 * que muestra cada item) y en "Última modificación" (cualquier edición, también las masivas); sin fecha
 * al final. En el resto, de la A a la Z ("Sin asignar" al final). Los empates se ordenan por número.
 */
export function sortItems(items: readonly WorkItem[], orden: Orden): WorkItem[] {
  const porId = (a: WorkItem, b: WorkItem) => a.id - b.id
  const criterio: Record<Orden, (a: WorkItem, b: WorkItem) => number> = {
    id: () => 0,
    enEstado: (a, b) => (b.enEstadoDesde ?? -Infinity) - (a.enEstadoDesde ?? -Infinity) || 0,
    modificado: (a, b) => (b.modificado ?? -Infinity) - (a.modificado ?? -Infinity) || 0,
    estado: (a, b) => texto(a.state, b.state),
    asignado: (a, b) =>
      a.assignedTo && b.assignedTo ? texto(a.assignedTo.name, b.assignedTo.name) : a.assignedTo ? -1 : b.assignedTo ? 1 : 0,
    titulo: (a, b) => texto(a.title, b.title),
    tipo: (a, b) => texto(a.type, b.type)
  }
  const cmp = criterio[orden] ?? criterio.id
  return [...items].sort((a, b) => cmp(a, b) || porId(a, b))
}

/** Prende o apaga un valor en un filtro de chips. */
export function toggle<T extends string>(values: readonly T[], value: T): T[] {
  return values.includes(value) ? values.filter((v) => v !== value) : [...values, value]
}

const stateMatches = (item: WorkItem, filters: Filters): boolean =>
  filters.states.length === 0 || filters.states.includes(item.state)

/** Estados presentes en los items, ordenados, más los elegidos aunque ya no aparezcan. */
export function stateOptions(items: readonly WorkItem[], selected: readonly string[]): string[] {
  const states = new Set([...items.map((item) => item.state), ...selected])
  return [...states].sort((a, b) => a.localeCompare(b, 'es'))
}

/** Cuántos items hay en cada estado (respetando tipo y asignación). */
export function stateCounts(items: readonly WorkItem[], filters: Filters, me: Identity): Record<string, number> {
  return items
    .filter((item) => filters.types.includes(item.type) && filters.assignments.includes(classifyAssignment(item, me)))
    .reduce<Record<string, number>>((acc, item) => ({ ...acc, [item.state]: (acc[item.state] ?? 0) + 1 }), {})
}

/** Cuántos items hay de cada tipo (respetando asignación y estado). */
export function typeCounts(items: readonly WorkItem[], filters: Filters, me: Identity): Record<WorkItemType, number> {
  const base = items.filter(
    (item) => filters.assignments.includes(classifyAssignment(item, me)) && stateMatches(item, filters)
  )
  return {
    'User Story': base.filter((item) => item.type === 'User Story').length,
    Bug: base.filter((item) => item.type === 'Bug').length,
    Spike: base.filter((item) => item.type === 'Spike').length
  }
}

/** Cuántos items caen en cada chip de asignación (respetando tipo y estado). */
export function assignmentCounts(
  items: readonly WorkItem[],
  filters: Filters,
  me: Identity
): Record<Assignment, number> {
  const base = items.filter(
    (item) => filters.types.includes(item.type) && stateMatches(item, filters)
  )
  return {
    mine: base.filter((item) => classifyAssignment(item, me) === 'mine').length,
    unassigned: base.filter((item) => classifyAssignment(item, me) === 'unassigned').length,
    others: base.filter((item) => classifyAssignment(item, me) === 'others').length
  }
}
