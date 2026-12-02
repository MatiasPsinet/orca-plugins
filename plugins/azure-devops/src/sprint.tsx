// Sección "Sprint" del panel (src/panel.tsx): work items (User Story, Bug y Spike) de un sprint de Azure DevOps.
// Todos los filtros y selecciones son atoms con `persist: 'plugin'`: sobreviven a cerrar el panel,
// a reiniciar Orca y a un token vencido. Los datos los trae el worker (src/worker.ts).
//
// No se usa `persist: 'storage'`: en Orca 1.4.251 un atom así solo conservaba su primera escritura
// (la relectura que sigue al aviso de cambio de storage pisaba las siguientes con el valor anterior).
import {
  atom,
  Button,
  Callout,
  EmptyState,
  Link,
  plugin,
  read,
  Row,
  Select,
  Separator,
  set,
  shell,
  Spinner,
  Stack,
  Text,
  update,
  type HostError,
  type PanelContext
} from 'orca'
import { settings } from 'orca'
import {
  ALL_ASSIGNMENTS,
  ALL_STATES,
  ALL_TYPES,
  ASSIGNMENT_LABELS,
  assignmentCounts,
  DEFAULT_ASSIGNMENTS,
  DEFAULT_TYPES,
  filterItems,
  ORDEN_POR_DEFECTO,
  ORDENES,
  sortItems,
  type Orden,
  stateCounts,
  stateOptions,
  toggle,
  typeCounts,
  type Assignment,
  type Filters
} from './filters'
import type { SprintData, WorkItem, WorkItemType } from './protocol'
import { Plegable } from './plegable'
import { ahoraAtom, CARGANDO, ERROR_CARGA, hace } from './texto'

// --- Estado persistido por Orca para el plugin ---
export const typesAtom = atom<string[]>('filter.types', DEFAULT_TYPES, { persist: 'plugin' })
export const assignmentsAtom = atom<string[]>('filter.assignments', DEFAULT_ASSIGNMENTS, { persist: 'plugin' })
/** Estados elegidos; vacío = todos. Reemplaza a 'filter.state' (un solo estado), que se migra en setup. */
export const statesAtom = atom<string[]>('filter.states', ALL_STATES, { persist: 'plugin' })
/** Cómo se ordena la lista. */
export const ordenAtom = atom<Orden>('sort.items', ORDEN_POR_DEFECTO, { persist: 'plugin' })
/** null = equipo por defecto del proyecto. */
export const teamAtom = atom<string | null>('select.team', null, { persist: 'plugin' })
/** null = sprint actual (timeframe current). */
export const iterationAtom = atom<string | null>('select.iteration', null, { persist: 'plugin' })
/** Sección de filtros desplegada o plegada (plegada por defecto: ocupa una línea). */
export const filtersOpenAtom = atom<boolean>('ui.filtersOpen', false, { persist: 'plugin' })

// --- Estado de esta apertura del panel ---
type Status = 'loading' | 'ready' | 'no_token' | 'token_invalid' | 'error'
const statusAtom = atom<Status>('loading')
const errorAtom = atom<string>('')
const dataAtom = atom<SprintData | null>(null)

/** Cuándo se trajo el sprint por última vez (para el reloj del panel). */
export const ultimaActualizacion = (): number | null => read(dataAtom)?.fetchedAt ?? null

const CURRENT = '__current__'
const TIMEOUT_MS = 60_000

let generation = 0
/** Entre `olvidarProyecto` y el `load` que sigue: el aviso de ajustes cambiados no vuelve a pedir. */
let cambiandoProyecto = false

/** Pide la data al worker. Solo el último pedido en vuelo escribe el resultado. */
export async function load(): Promise<void> {
  const mine = ++generation
  cambiandoProyecto = false
  set(statusAtom, 'loading')
  try {
    const result = await plugin.request(
      'sprint.load',
      { teamId: read(teamAtom), iterationId: read(iterationAtom) },
      { timeoutMs: TIMEOUT_MS }
    )
    if (mine !== generation) return
    if (result.ok) {
      set(dataAtom, result.value)
      set(errorAtom, '')
      set(statusAtom, 'ready')
    } else if (result.code === 'no_token') {
      set(dataAtom, null)
      set(statusAtom, 'no_token')
    } else if (result.code === 'token_invalid') {
      set(statusAtom, 'token_invalid')
    } else {
      fail(result.message)
    }
  } catch (error) {
    // El worker no respondió (timeout, no disponible...).
    if (mine === generation) fail((error as HostError).message)
  }
}

function fail(message: string): void {
  set(errorAtom, message || 'No se pudo cargar el sprint.')
  set(statusAtom, 'error')
}

/**
 * Antes de cambiar de proyecto: los equipos y sprints son de cada proyecto, así que se vuelve al
 * equipo por defecto y al sprint actual del nuevo, y se deja de mostrar el sprint del anterior.
 */
export function olvidarProyecto(): void {
  generation++
  cambiandoProyecto = true
  set(teamAtom, null)
  set(iterationAtom, null)
  set(dataAtom, null)
  set(errorAtom, '')
  set(statusAtom, 'loading')
}

function chooseTeam(value: string): void {
  set(teamAtom, value)
  // Otro equipo tiene otros sprints: vuelve al actual.
  set(iterationAtom, null)
  void load()
}

function chooseIteration(value: string): void {
  set(iterationAtom, value === CURRENT ? null : value)
  void load()
}

/** Abre el work item en el navegador; el press del link cuenta como clic real para Orca. */
function openItem(item: WorkItem): void {
  shell.openExternal(item.url).catch(() => {
    // La persona canceló o Orca estaba oculto: no hay nada que hacer.
  })
}

/** Si se está pidiendo el sprint. */
export const cargando = (): boolean => read(statusAtom) === 'loading'

/**
 * Pide el sprint al abrir el panel, y otra vez si cambian los ajustes (por si cambió el proyecto).
 * La actualización periódica la programa el panel (src/panel.tsx), junto con la de los PR.
 */
export function setup(_ctx: PanelContext): () => void {
  void load()
  // Si el cambio lo hizo el selector de proyecto, el sprint lo pide él al terminar de guardar.
  const cambios = settings.onDidChange(() => {
    if (!cambiandoProyecto) void load()
  })
  return () => cambios.dispose()
}

/** Para la actualización periódica: no se pisa un pedido en vuelo ni se pide sin token. */
export function loadSiCorresponde(): Promise<void> {
  const status = read(statusAtom)
  return status === 'no_token' || status === 'token_invalid' || status === 'loading' ? Promise.resolve() : load()
}

// --- Vista ---

function Chip({ active, label, onPress }: { active: boolean; label: string; onPress: () => void }) {
  return (
    <Button size="xs" variant={active ? 'solid' : 'outline'} tone={active ? 'accent' : 'neutral'} onPress={onPress}>
      {label}
    </Button>
  )
}

const currentFilters = (): Filters => ({
  types: read(typesAtom),
  assignments: read(assignmentsAtom),
  states: read(statesAtom)
})

/** Una línea que resume los filtros, visible con la sección plegada. */
export function filtersSummary(filters: Filters, orden: Orden = ORDEN_POR_DEFECTO): string {
  const types = ALL_TYPES.filter((t) => filters.types.includes(t))
  const assignments = ALL_ASSIGNMENTS.filter((a) => filters.assignments.includes(a)).map((a) => ASSIGNMENT_LABELS[a])
  return [
    types.length ? types.map((t) => TYPE_EMOJI[t]).join('') : 'Ningún tipo',
    assignments.length ? assignments.join(' + ') : 'Nadie',
    filters.states.length === 0 ? 'Todos los estados' : filters.states.join(', '),
    // El orden solo aparece si no es el de siempre.
    orden === ORDEN_POR_DEFECTO ? null : `↕ ${ORDENES.find((o) => o.value === orden)?.label ?? orden}`
  ]
    .filter(Boolean)
    .join(' · ')
}

function FiltersSection({ data }: { data: SprintData }) {
  const filters = currentFilters()
  const counts = assignmentCounts(data.items, filters, data.me)
  const perType = typeCounts(data.items, filters, data.me)
  const states = stateOptions(data.items, filters.states)
  const perState = stateCounts(data.items, filters, data.me)
  const iteration = read(iterationAtom)
  const current = data.iterations.find((it) => it.timeFrame === 'current')
  const sprintOptions = [
    { value: CURRENT, label: current ? `Seguir el sprint actual (${current.name})` : 'Seguir el sprint actual' },
    ...[...data.iterations].reverse().map((it) => ({
      value: it.id,
      label: it.timeFrame === 'current' ? `${it.name} · actual` : it.name
    }))
  ]
  const open = read(filtersOpenAtom)
  return (
    <Plegable
      titulo="Filtros"
      resumen={open ? '' : filtersSummary(filters, read(ordenAtom))}
      abierta={open}
      alternar={(o) => set(filtersOpenAtom, o)}
    >
        <Stack gap="sm">
          <Row gap="xs" wrap align="center">
            <Text size="xs" muted>
              Tipo
            </Text>
            {ALL_TYPES.map((type: WorkItemType) => (
              <Chip
                key={type}
                label={`${type} (${perType[type]})`}
                active={filters.types.includes(type)}
                onPress={() => update(typesAtom, (v) => toggle(v, type))}
              />
            ))}
          </Row>
          <Row gap="xs" wrap align="center">
            <Text size="xs" muted>
              Asignado
            </Text>
            {ALL_ASSIGNMENTS.map((a: Assignment) => (
              <Chip
                key={a}
                label={`${ASSIGNMENT_LABELS[a]} (${counts[a]})`}
                active={filters.assignments.includes(a)}
                onPress={() => update(assignmentsAtom, (v) => toggle(v, a))}
              />
            ))}
          </Row>
          <Row gap="xs" wrap align="center">
            <Text size="xs" muted>
              Estado
            </Text>
            <Chip label="Todos" active={filters.states.length === 0} onPress={() => set(statesAtom, [])} />
            {states.map((state) => (
              <Chip
                key={state}
                label={`${state} (${perState[state] ?? 0})`}
                active={filters.states.includes(state)}
                onPress={() => update(statesAtom, (v) => toggle(v, state))}
              />
            ))}
          </Row>
          <Select
            label="Ordenar por"
            value={read(ordenAtom)}
            options={ORDENES.map((o) => ({ value: o.value, label: o.label }))}
            onChange={(value) => set(ordenAtom, value as Orden)}
          />
          <Select
            label="Sprint"
            value={iteration !== null && data.iterations.some((it) => it.id === iteration) ? iteration : CURRENT}
            options={sprintOptions}
            onChange={chooseIteration}
          />
          {data.teams.length > 1 ? (
            <Select
              label="Equipo"
              value={data.teamId}
              options={data.teams.map((t) => ({ value: t.id, label: t.name }))}
              onChange={chooseTeam}
            />
          ) : null}
        </Stack>
    </Plegable>
  )
}

/** Segunda línea de cada item: id, estado, asignado y hace cuánto se modificó en Azure. */
/**
 * Lo que sigue al número en la segunda línea (el número es el link que abre el item): el estado con
 * cuánto lleva en él y el asignado.
 */
export const itemDetail = (item: WorkItem, ahora: number = Date.now()): string =>
  [
    item.enEstadoDesde != null ? `${item.state} (${hace(item.enEstadoDesde, ahora)})` : item.state,
    item.assignedTo?.name ?? 'Sin asignar'
  ]
    .filter(Boolean)
    .join(' · ')

/** Marca de tipo delante del título (el título es texto, así que no lleva ícono de Orca). */
export const TYPE_EMOJI: Record<WorkItemType, string> = { 'User Story': '📖', Bug: '🐞', Spike: '🔍' }

function ItemsList({ data }: { data: SprintData }) {
  if (data.iterationId === null) {
    return <EmptyState icon="calendar" title="Sin sprints" description="El equipo no tiene iteraciones configuradas." />
  }
  const items = sortItems(filterItems(data.items, currentFilters(), data.me), read(ordenAtom))
  const ahora = read(ahoraAtom)
  return (
    <Stack gap="xs">
      {items.length === 0 ? (
        <EmptyState icon="filter" title="Nada que mostrar" description="Ningún work item coincide con los filtros." />
      ) : (
        <Stack gap="xs">
          {items.map((item, i) => (
            <Stack key={String(item.id)} gap="xs">
              {i > 0 ? <Separator /> : null}
              <Stack gap="none" align="start">
                <Text size="sm" weight="medium">
                  {`${TYPE_EMOJI[item.type]} ${item.title}`}
                </Text>
                {/* El link es el número: es corto, así que nunca salta de línea (Orca centra el texto de un link largo). */}
                <Text size="xs" muted>
                  <Link key={String(item.id)} onPress={() => openItem(item)}>
                    {`#${item.id}`}
                  </Link>
                  {` · ${itemDetail(item, ahora)}`}
                </Text>
              </Stack>
            </Stack>
          ))}
        </Stack>
      )}
    </Stack>
  )
}

/** Si falta el token o Azure lo rechazó; null si no se sabe o está bien. */
export function tokenState(): 'missing' | 'invalid' | null {
  const status = read(statusAtom)
  return status === 'no_token' ? 'missing' : status === 'token_invalid' ? 'invalid' : null
}

/** Título de la sección: el nombre del sprint mostrado. */
export function sprintTitle(): string {
  const data = read(dataAtom)
  return data?.iterations.find((it) => it.id === data.iterationId)?.name ?? 'Sprint'
}

/** Una línea bajo el título: equipo, cuántos items se ven de cuántos hay y hace cuánto se actualizó. */
export function sprintSummary(): string {
  const status = read(statusAtom)
  const data = read(dataAtom)
  if (status === 'loading' && !data) return CARGANDO
  if (status === 'error') return ERROR_CARGA
  if (!data) return ''
  // Azure les pone " Team" a los equipos por defecto ("Psinet-core-app Team"): no aporta.
  const team = (data.teams.find((t) => t.id === data.teamId)?.name ?? data.project).replace(/ Team$/, '')
  const shown = filterItems(data.items, currentFilters(), data.me).length
  return [`👥 ${team}`, `📋 ${shown}/${data.items.length}`].join(' · ')
}

export function SprintBody() {
  const status = read(statusAtom)
  const data = read(dataAtom)
  return (
    <Stack gap="sm">
      {status === 'loading' && !data ? <Spinner label="Cargando el sprint…" /> : null}

      {status === 'error' ? (
        <Callout tone="danger" icon="warning" title="No se pudo cargar el sprint">
          {read(errorAtom)}
        </Callout>
      ) : null}

      {data ? (
        <Stack gap="sm">
          <FiltersSection data={data} />
          <ItemsList data={data} />
        </Stack>
      ) : null}
    </Stack>
  )
}
