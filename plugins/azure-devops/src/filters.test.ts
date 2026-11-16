import { assert, test } from 'orca/testing'
import {
  ALL_STATES,
  assignmentCounts,
  classifyAssignment,
  DEFAULT_ASSIGNMENTS,
  DEFAULT_TYPES,
  filterItems,
  sortItems,
  stateCounts,
  stateOptions,
  toggle,
  typeCounts
} from './filters'
import type { Identity, WorkItem } from './protocol'

const me: Identity = { id: 'me-id', name: 'Yo', email: 'yo@psinet.test' }
const otro: Identity = { id: 'otro-id', name: 'Otro', email: 'otro@psinet.test' }

const items: WorkItem[] = ([
  { id: 1, title: 'Mía por id', type: 'User Story', state: 'Active', assignedTo: { ...me, email: '' } },
  { id: 2, title: 'Mía por correo', type: 'Bug', state: 'New', assignedTo: { id: '', name: 'Yo', email: 'YO@psinet.test' } },
  { id: 3, title: 'Sin asignar', type: 'User Story', state: 'New', assignedTo: null },
  { id: 4, title: 'De otro', type: 'Bug', state: 'Active', assignedTo: otro },
  { id: 5, title: 'Otra de otro', type: 'User Story', state: 'Closed', assignedTo: otro }
] as Omit<WorkItem, 'url' | 'modificado'>[]).map((item) => ({ ...item, url: '', modificado: null }))

const ids = (list: WorkItem[]) => list.map((i) => i.id)

test('clasifica mías por id o correo, sin asignar y otros', () => {
  assert.deepEqual(
    items.map((i) => classifyAssignment(i, me)),
    ['mine', 'mine', 'unassigned', 'others', 'others']
  )
})

test('una identidad vacía nunca cuenta como mía', () => {
  const blank: Identity = { id: '', name: '', email: '' }
  assert.equal(classifyAssignment({ assignedTo: { id: '', name: 'X', email: '' } }, blank), 'others')
})

test('los filtros por defecto muestran mías y sin asignar de ambos tipos', () => {
  const filters = { types: DEFAULT_TYPES, assignments: DEFAULT_ASSIGNMENTS, states: ALL_STATES }
  assert.deepEqual(ids(filterItems(items, filters, me)), [1, 2, 3])
})

test('"Otros" solo muestra lo asignado a otras personas', () => {
  assert.deepEqual(ids(filterItems(items, { types: DEFAULT_TYPES, assignments: ['others'], states: ALL_STATES }, me)), [4, 5])
})

test('combina tipo, asignación y estado', () => {
  const filters = { types: ['Bug'], assignments: ['mine', 'unassigned', 'others'], states: ['Active'] }
  assert.deepEqual(ids(filterItems(items, filters, me)), [4])
})

test('el estado admite varios valores a la vez', () => {
  const filters = { types: DEFAULT_TYPES, assignments: ['mine', 'unassigned', 'others'], states: ['New', 'Closed'] }
  assert.deepEqual(ids(filterItems(items, filters, me)), [2, 3, 5])
})

test('sin chips activos no muestra nada', () => {
  assert.deepEqual(filterItems(items, { types: [], assignments: DEFAULT_ASSIGNMENTS, states: ALL_STATES }, me), [])
  assert.deepEqual(filterItems(items, { types: DEFAULT_TYPES, assignments: [], states: ALL_STATES }, me), [])
})

test('toggle prende y apaga chips', () => {
  assert.deepEqual(toggle(['mine', 'unassigned'], 'mine'), ['unassigned'])
  assert.deepEqual(toggle(['unassigned'], 'others'), ['unassigned', 'others'])
})

test('los estados salen ordenados y conservan el elegido aunque ya no esté', () => {
  assert.deepEqual(stateOptions(items, ALL_STATES), ['Active', 'Closed', 'New'])
  assert.deepEqual(stateOptions(items, ['Resolved', 'New']), ['Active', 'Closed', 'New', 'Resolved'])
})

test('cuenta por estado respetando tipo y asignación', () => {
  const filters = { types: DEFAULT_TYPES, assignments: DEFAULT_ASSIGNMENTS, states: ['New'] }
  assert.deepEqual(stateCounts(items, filters, me), { Active: 1, New: 2 })
})

test('cuenta por tipo respetando asignación y estado', () => {
  const filters = { types: [], assignments: DEFAULT_ASSIGNMENTS, states: ALL_STATES }
  assert.deepEqual(typeCounts(items, filters, me), { 'User Story': 2, Bug: 1, Spike: 0 })
  assert.deepEqual(typeCounts(items, { ...filters, states: ['New'] }, me), { 'User Story': 1, Bug: 1, Spike: 0 })
})

test('cuenta por chip respetando tipo y estado', () => {
  assert.deepEqual(assignmentCounts(items, { types: ['User Story'], assignments: [], states: ALL_STATES }, me), {
    mine: 1,
    unassigned: 1,
    others: 1
  })
})

test('ordenar: por número, más reciente primero, de la A a la Z y "Sin asignar" al final', () => {
  const base = { type: 'User Story' as const, url: '' }
  const ana = { id: 'a', name: 'Ana', email: '' }
  const beto = { id: 'b', name: 'beto', email: '' }
  const items = [
    { ...base, id: 3, title: 'Zeta', state: 'New', assignedTo: null, modificado: 300, enEstadoDesde: 100 },
    { ...base, id: 1, title: 'alfa', state: 'Active', assignedTo: beto, modificado: null, enEstadoDesde: 200 },
    { ...base, id: 2, title: 'Beta', state: 'Active', assignedTo: ana, modificado: 500, type: 'Bug' as const }
  ]
  const ids = (orden: Parameters<typeof sortItems>[1]) => sortItems(items, orden).map((i) => i.id)
  assert.deepEqual(ids('id'), [1, 2, 3])
  assert.deepEqual(ids('modificado'), [2, 3, 1])
  assert.deepEqual(ids('enEstado'), [1, 3, 2])
  assert.deepEqual(ids('titulo'), [1, 2, 3])
  assert.deepEqual(ids('estado'), [1, 2, 3])
  assert.deepEqual(ids('asignado'), [2, 1, 3])
  assert.deepEqual(ids('tipo'), [2, 1, 3])
  assert.deepEqual(items.map((i) => i.id), [3, 1, 2], 'no cambia el arreglo original')
})
