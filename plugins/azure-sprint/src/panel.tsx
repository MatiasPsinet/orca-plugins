// Panel "Azure Sprint": work items (User Story y Bug) de un sprint de Azure DevOps.
// Todos los filtros y selecciones son atoms con `persist: 'plugin'`: sobreviven a cerrar el panel,
// a reiniciar Orca y a un token vencido. Los datos los trae el worker (src/worker.ts).
//
// No se usa `persist: 'storage'`: en Orca 1.4.251 un atom así solo conservaba su primera escritura
// (la relectura que sigue al aviso de cambio de storage pisaba las siguientes con el valor anterior).
import {
  atom,
  Badge,
  Button,
  Callout,
  Collapsible,
  EmptyState,
  Heading,
  IconButton,
  Input,
  List,
  ListItem,
  plugin,
  read,
  RelativeTime,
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
  workItemUrl,
  type Assignment,
  type Filters
} from './filters'
import type { SprintData, WorkItem, WorkItemType } from './protocol'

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

// --- Estado de esta apertura del panel ---
type Status = 'loading' | 'ready' | 'no_token' | 'token_invalid' | 'error'
const statusAtom = atom<Status>('loading')
const errorAtom = atom<string>('')
const dataAtom = atom<SprintData | null>(null)
const tokenDraft = atom<string>('')
const savingToken = atom<boolean>(false)
const tokenError = atom<string>('')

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

async function saveToken(): Promise<void> {
  const token = read(tokenDraft).trim()
  if (!token) {
    set(tokenError, 'Pega un token antes de guardar.')
    return
  }
  set(savingToken, true)
  set(tokenError, '')
  try {
    const result = await plugin.request('token.save', { token }, { timeoutMs: TIMEOUT_MS })
    if (result.ok) {
      set(tokenDraft, '')
      await load()
    } else {
      set(
        tokenError,
        result.code === 'token_invalid' ? 'Azure rechazó el token: es inválido o está vencido.' : result.message
      )
    }
  } catch (error) {
    set(tokenError, (error as HostError).message || 'No se pudo guardar.')
  } finally {
    set(savingToken, false)
  }
}

async function clearToken(): Promise<void> {
  await plugin.request('token.clear', {})
  generation++
  set(dataAtom, null)
  set(tokenError, '')
  set(statusAtom, 'no_token')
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


/** Abre el work item en el navegador; el press del ListItem cuenta como clic real para Orca. */
function openItem(id: number): void {
  shell.openExternal(workItemUrl(id)).catch(() => {
    // La persona canceló o Orca estaba oculto: no hay nada que hacer.
  })
}

export function setup(_ctx: PanelContext): void {
  void load()
}

// --- Vista ---

function TokenForm({ invalid }: { invalid: boolean }) {
  const saving = read(savingToken)
  const problem = read(tokenError)
  return (
    <Stack gap="sm">
      {invalid ? (
        <Callout tone="danger" icon="error" title="Token inválido o vencido">
          Azure DevOps rechazó el Personal Access Token guardado. Pega uno nuevo; tus filtros se mantienen.
        </Callout>
      ) : (
        <Callout tone="accent" icon="info" title="Conecta Azure DevOps">
          Pega un Personal Access Token de psinet-ti con permiso de lectura de Work Items. Se guarda cifrado en
          Orca.
        </Callout>
      )}
      <Input
        label="Personal Access Token"
        type="password"
        placeholder="Pega aquí el PAT"
        value={read(tokenDraft)}
        invalid={problem !== ''}
        disabled={saving}
        onChange={(value) => set(tokenDraft, value)}
        onSubmit={() => void saveToken()}
      />
      {problem ? <Text tone="danger" size="sm">{problem}</Text> : null}
      <Row gap="xs">
        <Button tone="accent" icon="check" disabled={saving} onPress={saveToken}>
          {saving ? 'Validando…' : 'Guardar token'}
        </Button>
        {invalid ? (
          <Button variant="ghost" tone="danger" icon="delete" disabled={saving} onPress={clearToken}>
            Borrar token
          </Button>
        ) : null}
      </Row>
    </Stack>
  )
}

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
          {ALL_TYPES.map((type: WorkItemType) => (
            <Chip
              key={type}
              label={type}
              active={filters.types.includes(type)}
              onPress={() => update(typesAtom, (v) => toggle(v, type))}
            />
          ))}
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

function ItemsList({ data }: { data: SprintData }) {
  if (data.iterationId === null) {
    return <EmptyState icon="calendar" title="Sin sprints" description="El equipo no tiene iteraciones configuradas." />
  }
  const items = filterItems(data.items, currentFilters(), data.me)
  return (
    <Stack gap="xs">
      <Text size="xs" muted>
        {`${items.length} de ${data.items.length} work items`}
      </Text>
      {items.length === 0 ? (
        <EmptyState icon="filter" title="Nada que mostrar" description="Ningún work item coincide con los filtros." />
      ) : (
        <List label="Work items del sprint">
          {items.map((item) => (
            <ListItem
              key={String(item.id)}
              icon={item.type === 'Bug' ? 'bug' : 'book'}
              title={item.title}
              description={itemDetail(item)}
              onPress={() => openItem(item.id)}
            />
          ))}
        </List>
      )}
    </Stack>
  )
}

export default function Panel() {
  const status = read(statusAtom)
  const data = read(dataAtom)
  const loading = status === 'loading'
  const needsToken = status === 'no_token' || status === 'token_invalid'
  const sprint = data?.iterations.find((it) => it.id === data.iterationId)
  const team = data?.teams.find((t) => t.id === data.teamId)
  return (
    <Stack gap="sm">
      <Row justify="between" align="center">
        <Heading level={2}>{sprint && !needsToken ? sprint.name : 'Azure Sprint'}</Heading>
        <Row gap="none" align="center">
          <IconButton
            icon="refresh"
            label="Actualizar"
            tooltip="Volver a traer la data de Azure DevOps"
            size="sm"
            variant="ghost"
            disabled={loading || needsToken}
            onPress={load}
          />
          {!needsToken && data ? (
            <IconButton
              icon="delete"
              label="Borrar token"
              tooltip="Borrar el token guardado"
              size="sm"
              variant="ghost"
              onPress={clearToken}
            />
          ) : null}
        </Row>
      </Row>

      <Row gap="xs" align="center">
        {loading ? (
          <Spinner label="Cargando desde Azure DevOps…" />
        ) : data && !needsToken ? (
          <Text size="xs" muted truncate>
            {`${team?.name ?? 'Psinet-core-app'} · actualizado `}
            <RelativeTime at={data.fetchedAt} />
          </Text>
        ) : null}
        {status === 'error' ? <Badge tone="danger">Error</Badge> : null}
      </Row>

      {status === 'error' ? (
        <Callout tone="danger" icon="warning" title="No se pudo cargar el sprint">
          {read(errorAtom)}
        </Callout>
      ) : null}

      {needsToken ? <TokenForm invalid={status === 'token_invalid'} /> : null}

      {!needsToken && data ? (
        <Stack gap="sm">
          <FiltersSection data={data} />
          <ItemsList data={data} />
        </Stack>
      ) : null}
    </Stack>
  )
}
