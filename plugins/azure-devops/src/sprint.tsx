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
  Card,
  Collapsible,
  EmptyState,
  IconButton,
  List,
  ListItem,
  plugin,
  read,
  Row,
  Select,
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
  stateCounts,
  stateOptions,
  toggle,
  type Assignment,
  type Filters
} from './filters'
import type { SprintData, WorkItem, WorkItemType } from './protocol'
import { intervaloMs } from './intervalo'
import { ahoraAtom, CARGANDO, ERROR_CARGA, estadoActualizacion, haceCuanto } from './texto'

// --- Estado persistido por Orca para el plugin ---
export const typesAtom = atom<string[]>('filter.types', DEFAULT_TYPES, { persist: 'plugin' })
export const assignmentsAtom = atom<string[]>('filter.assignments', DEFAULT_ASSIGNMENTS, { persist: 'plugin' })
/** Estados elegidos; vacío = todos. Reemplaza a 'filter.state' (un solo estado), que se migra en setup. */
export const statesAtom = atom<string[]>('filter.states', ALL_STATES, { persist: 'plugin' })
/** null = equipo por defecto del proyecto. */
export const teamAtom = atom<string | null>('select.team', null, { persist: 'plugin' })
/** null = sprint actual (timeframe current). */
export const iterationAtom = atom<string | null>('select.iteration', null, { persist: 'plugin' })
/** Sección de filtros desplegada o plegada (plegada por defecto: ocupa una línea). */
export const filtersOpenAtom = atom<boolean>('ui.filtersOpen', false, { persist: 'plugin' })
/** El work item expandido en la lista (uno a la vez); no se guarda entre aperturas. */
export const expandedAtom = atom<number | null>('ui.expandedItem', null)

// --- Estado de esta apertura del panel ---
type Status = 'loading' | 'ready' | 'no_token' | 'token_invalid' | 'error'
const statusAtom = atom<Status>('loading')
const errorAtom = atom<string>('')
const dataAtom = atom<SprintData | null>(null)

const CURRENT = '__current__'
const TIMEOUT_MS = 60_000

let generation = 0

/** Pide la data al worker. Solo el último pedido en vuelo escribe el resultado. */
export async function load(): Promise<void> {
  const mine = ++generation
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

/** Abre el work item en el navegador; el press del botón cuenta como clic real para Orca. */
function openItem(item: WorkItem): void {
  shell.openExternal(item.url).catch(() => {
    // La persona canceló o Orca estaba oculto: no hay nada que hacer.
  })
}

/**
 * Con el panel abierto, el sprint se vuelve a pedir cada tanto según el ajuste "Actualizar cada" (el
 * mismo que usan los PR en el worker). Un cambio en los ajustes reprograma y vuelve a pedir, por si
 * cambió el proyecto.
 */
export function setup(_ctx: PanelContext): () => void {
  let timer: ReturnType<typeof setInterval> | undefined
  let activo = true
  const tick = () => {
    // Sin token no hay nada que pedir; si está cargando, no se pisa el pedido en vuelo.
    const status = read(statusAtom)
    if (status !== 'no_token' && status !== 'token_invalid' && status !== 'loading') void load()
  }
  const programar = async () => {
    const ms = intervaloMs(await settings.get('intervalo').catch(() => undefined))
    if (!activo) return
    if (timer) clearInterval(timer)
    timer = setInterval(tick, ms)
  }
  void load()
  void programar()
  const cambios = settings.onDidChange(() => {
    void programar()
    void load()
  })
  return () => {
    activo = false
    if (timer) clearInterval(timer)
    cambios.dispose()
  }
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
export function filtersSummary(filters: Filters): string {
  const types = ALL_TYPES.filter((t) => filters.types.includes(t))
  const assignments = ALL_ASSIGNMENTS.filter((a) => filters.assignments.includes(a)).map((a) => ASSIGNMENT_LABELS[a])
  return [
    types.length === ALL_TYPES.length ? 'Todos los tipos' : types.length ? types.join(', ') : 'Ningún tipo',
    assignments.length ? assignments.join(' + ') : 'Nadie',
    filters.states.length === 0 ? 'Todos los estados' : filters.states.join(', ')
  ].join(' · ')
}

function FiltersSection({ data }: { data: SprintData }) {
  const filters = currentFilters()
  const counts = assignmentCounts(data.items, filters, data.me)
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
  return (
    <Collapsible
      title="Filtros"
      description={filtersSummary(filters)}
      open={read(filtersOpenAtom)}
      onChange={(open) => set(filtersOpenAtom, open)}
    >
      <Stack gap="sm">
        <Row gap="xs" wrap align="center">
          <Text size="xs" muted>
            Tipo
          </Text>
          {ALL_TYPES.map((type: WorkItemType) => (
            <Chip
              key={type}
              label={type}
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
    </Collapsible>
  )
}

/** Segunda línea de cada item: lo que antes eran columnas. */
export const itemDetail = (item: WorkItem): string =>
  `#${item.id} · ${item.state} · ${item.assignedTo?.name ?? 'Sin asignar'}`

const iconOf = (item: WorkItem) => (item.type === 'Bug' ? 'bug' : item.type === 'Spike' ? 'search' : 'book')

/** "hace 3 días por Ana Pérez"; null si Azure no trajo la fecha. */
function cuandoYQuien(fecha: string | undefined, quien: string | undefined, ahora: number): string | null {
  const at = fecha ? Date.parse(fecha) : NaN
  if (Number.isNaN(at)) return null
  return quien ? `${haceCuanto(at, ahora)} por ${quien}` : haceCuanto(at, ahora)
}

/** Las líneas del detalle de una card expandida (solo las que tienen dato). */
export function detalleLineas(item: WorkItem, ahora: number): string[] {
  const d = item.detalle ?? {}
  const enEstado = cuandoYQuien(d.enEstadoDesde, undefined, ahora)
  const lineas: Array<string | null> = [
    `${item.type} #${item.id} · ${item.assignedTo?.name ?? 'Sin asignar'}`,
    enEstado ? `${item.state} desde ${enEstado}` : `Estado: ${item.state}`,
    ((x) => (x ? `Última actualización ${x}` : null))(cuandoYQuien(d.modificado, d.modificadoPor, ahora)),
    ((x) => (x ? `Creado ${x}` : null))(cuandoYQuien(d.creado, d.creadoPor, ahora)),
    d.prioridad !== undefined ? `Prioridad ${d.prioridad}` : null,
    d.tags?.length ? `Etiquetas: ${d.tags.join(', ')}` : null
  ]
  return lineas.filter((l): l is string => l !== null)
}

/**
 * La card expandida: el título completo y el detalle. Tocarla la vuelve a plegar; abrir en Azure
 * DevOps es un botón aparte debajo, porque un ListItem que se toca no puede tener controles adentro.
 */
function ItemExpandido({ item }: { item: WorkItem }) {
  const ahora = read(ahoraAtom)
  return (
    <Card>
      <Stack gap="xs">
        <Row justify="between" align="start">
          <Text weight="semibold">{item.title}</Text>
          <IconButton icon="collapse" label="Plegar" size="sm" variant="ghost" onPress={() => set(expandedAtom, null)} />
        </Row>
        {detalleLineas(item, ahora).map((linea) => (
          <Text key={linea} size="xs" muted>
            {linea}
          </Text>
        ))}
        <Row>
          <Button size="sm" variant="outline" icon="open-external" onPress={() => openItem(item)}>
            Abrir en Azure DevOps
          </Button>
        </Row>
      </Stack>
    </Card>
  )
}

function ItemsList({ data }: { data: SprintData }) {
  if (data.iterationId === null) {
    return <EmptyState icon="calendar" title="Sin sprints" description="El equipo no tiene iteraciones configuradas." />
  }
  const items = filterItems(data.items, currentFilters(), data.me)
  if (items.length === 0) {
    return <EmptyState icon="filter" title="Nada que mostrar" description="Ningún work item coincide con los filtros." />
  }
  // La card expandida corta la lista en dos: lo de arriba, la card, y lo de abajo.
  const expanded = read(expandedAtom)
  const i = items.findIndex((it) => it.id === expanded)
  const lista = (parte: WorkItem[], label: string) =>
    parte.length ? (
      <List label={label}>
        {parte.map((item) => (
          <ListItem
            key={String(item.id)}
            icon={iconOf(item)}
            title={item.title}
            description={itemDetail(item)}
            onPress={() => set(expandedAtom, item.id)}
          />
        ))}
      </List>
    ) : null
  if (i < 0) return lista(items, 'Work items del sprint')
  return (
    <Stack gap="xs">
      {lista(items.slice(0, i), 'Work items del sprint')}
      <ItemExpandido item={items[i]} />
      {lista(items.slice(i + 1), 'Más work items del sprint')}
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
  const team = data.teams.find((t) => t.id === data.teamId)?.name ?? data.project
  const shown = filterItems(data.items, currentFilters(), data.me).length
  return [
    team,
    `${shown} de ${data.items.length} work items`,
    estadoActualizacion(status === 'loading', data.fetchedAt, read(ahoraAtom))
  ]
    .filter(Boolean)
    .join(' · ')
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
