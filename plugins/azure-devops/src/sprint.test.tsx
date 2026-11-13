// Panel con el worker simulado (requests): filtros, persistencia y token vencido.
import { afterEach, assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import type { Result, SprintData } from './protocol'
import * as panelModule from './panel'

let panel: TestPanel | undefined
afterEach(async () => {
  await panel?.unmount()
  panel = undefined
})

const ITEM_URL = 'https://dev.azure.com/org/P/_workitems/edit'

const sprint = (over: Partial<SprintData> = {}): Result<SprintData> => ({ ok: true, value: sprintData(over) })

const sprintData = (over: Partial<SprintData> = {}): SprintData => ({
  me: { id: 'me-id', name: 'Yo', email: 'yo@psinet.test' },
  project: 'Psinet-core-app',
  teams: [{ id: 'team-a', name: 'Alfa' }],
  teamId: 'team-a',
  iterations: [
    { id: 'it-1', name: 'Sprint 1', path: 'P\\Sprint 1', timeFrame: 'past', startDate: null, finishDate: null },
    { id: 'it-2', name: 'Sprint 2', path: 'P\\Sprint 2', timeFrame: 'current', startDate: null, finishDate: null }
  ],
  iterationId: 'it-2',
  items: [
    { id: 1, title: 'Mía', type: 'User Story', state: 'Active', assignedTo: { id: 'me-id', name: 'Yo', email: '' }, url: `${ITEM_URL}/1`, modificado: Date.now() - 3 * 86_400_000 },
    { id: 2, title: 'Libre', type: 'Bug', state: 'New', assignedTo: null, url: `${ITEM_URL}/2`, modificado: null },
    { id: 3, title: 'Ajena', type: 'Bug', state: 'Active', assignedTo: { id: 'x', name: 'Otro', email: 'x@y' }, url: `${ITEM_URL}/3`, modificado: null }
  ],
  fetchedAt: Date.now(),
  ...over
})

const FILTERS = { type: 'Collapsible', label: 'Filtros' }
/** Lo que el panel le pidió al worker en cada `plugin.request`. */
const requestInputs = (host: ReturnType<typeof mockHost>): unknown[] =>
  (host.callsOf('plugin.request') as { input: unknown }[]).map((c) => c.input)

/** Ids de los work items que muestra la lista, en orden. */
const shown = (p: TestPanel): string[] => p.findAll({ type: 'ListItem' }).map((li) => String(li.key))
const openFilters = async (p: TestPanel) => {
  if (!p.find({ label: 'Sprint' })) await p.toggle(FILTERS)
}
/** Texto de los chips de estado activos. */
const activeStates = (p: TestPanel): string[] =>
  p.findAll({ type: 'Button' }).filter((b) => b.props.variant === 'solid' && /^(Todos|\w+ \(\d+\))$/.test(b.text) && !/^(Mías|Otros|Bug)/.test(b.text)).map((b) => b.text)

test('por defecto muestra Mías + Sin asignar de ambos tipos y todos los estados', async () => {
  const host = mockHost({ requests: { 'sprint.load': () => sprint() } })
  panel = await mount(panelModule, { host })
  assert.deepEqual(shown(panel), ['1', '2'])
  await openFilters(panel)
  assert.deepEqual(activeStates(panel), ['Todos'])
  assert.deepEqual(requestInputs(host)[0], { teamId: null, iterationId: null })
  assert.deepEqual(panel.errors, [])
  assert.deepEqual(panel.refusals, [])
})

test('los chips y el estado filtran y quedan guardados', async () => {
  const host = mockHost({ requests: { 'sprint.load': () => sprint() } })
  panel = await mount(panelModule, { host })
  await openFilters(panel)
  await panel.press({ text: /^Otros/ })
  assert.deepEqual(shown(panel), ['1', '2', '3'])
  await panel.press({ text: 'User Story' })
  await panel.press({ text: 'Spike' })
  assert.deepEqual(shown(panel), ['2', '3'])
  await panel.press({ text: /^Active \(\d/ })
  assert.deepEqual(shown(panel), ['3'])
  await panel.press({ text: /^New \(\d/ })
  assert.deepEqual(shown(panel), ['2', '3'])
  assert.deepEqual(panel.persisted.plugin['filter.states'], ['Active', 'New'])
  await panel.press({ text: 'Todos' })
  assert.deepEqual(shown(panel), ['2', '3'])
  await panel.press({ text: /^Active \(\d/ })
  assert.deepEqual(panel.persisted.plugin['filter.assignments'], ['mine', 'unassigned', 'others'])
  assert.deepEqual(panel.persisted.plugin['filter.types'], ['Bug'])
  assert.deepEqual(panel.persisted.plugin['filter.states'], ['Active'])
})

test('al reabrir restaura filtros, equipo y sprint guardados', async () => {
  const host = mockHost({ requests: { 'sprint.load': () => sprint({ iterationId: 'it-1' }) } })
  panel = await mount(panelModule, {
    host,
    persisted: {
      plugin: {
        'filter.types': ['Bug'],
        'filter.assignments': ['others'],
        'filter.states': ['Active'],
        'select.team': 'team-a',
        'select.iteration': 'it-1'
      }
    }
  })
  assert.deepEqual(requestInputs(host)[0], { teamId: 'team-a', iterationId: 'it-1' })
  assert.deepEqual(shown(panel), ['3'])
  await openFilters(panel)
  assert.equal(panel.valueOf({ label: 'Sprint' }), 'it-1')
})

test('elegir sprint lo recuerda y vuelve a pedir la data', async () => {
  const host = mockHost({ requests: { 'sprint.load': (input: { iterationId: string | null }) => sprint({ iterationId: input.iterationId ?? 'it-2' }) } })
  panel = await mount(panelModule, { host })
  await openFilters(panel)
  await panel.select({ label: 'Sprint' }, 'it-1')
  assert.equal(panel.persisted.plugin['select.iteration'], 'it-1')
  assert.deepEqual(requestInputs(host).at(-1), { teamId: null, iterationId: 'it-1' })
})

test('con varios equipos aparece el selector y cambiar de equipo vuelve al sprint actual', async () => {
  const host = mockHost({ requests: { 'sprint.load': () => sprint({ teams: [{ id: 'team-a', name: 'Alfa' }, { id: 'team-b', name: 'Beta' }] }) } })
  panel = await mount(panelModule, { host, persisted: { plugin: { 'select.iteration': 'it-1' } } })
  await openFilters(panel)
  await panel.select({ label: 'Equipo' }, 'team-b')
  assert.equal(panel.persisted.plugin['select.team'], 'team-b')
  assert.equal(panel.persisted.plugin['select.iteration'], null)
})

test('un solo equipo no muestra selector de equipo', async () => {
  panel = await mount(panelModule, { host: mockHost({ requests: { 'sprint.load': () => sprint() } }) })
  await openFilters(panel)
  assert.ok(panel.find({ label: 'Sprint' }))
  assert.equal(panel.find({ label: 'Equipo' }), null)
})

test('sin token pide pegarlo, lo guarda y carga', async () => {
  let saved = ''
  const host = mockHost({
    requests: {
      'sprint.load': () => {
        if (!saved) return { ok: false, code: 'no_token', message: 'Falta el token' }
        return sprint()
      },
      'token.save': ({ token }: { token: string }) => {
        saved = token
        return { ok: true, value: null }
      }
    }
  })
  panel = await mount(panelModule, { host })
  assert.ok(panel.find({ label: 'Personal Access Token' }))
  await panel.type({ label: 'Personal Access Token' }, 'mi-pat')
  await panel.press({ text: 'Guardar token' })
  assert.equal(saved, 'mi-pat')
  assert.equal(panel.find({ label: 'Personal Access Token' }), null)
  assert.deepEqual(shown(panel), ['1', '2'])
})

test('token vencido (401/203): avisa, vuelve a pedir el token y no toca los filtros', async () => {
  let expired = false
  const PERSISTED = { 'filter.assignments': ['others'], 'filter.states': ['Active'] }
  const host = mockHost({
    requests: {
      'sprint.load': () => {
        if (expired) return { ok: false, code: 'token_invalid', message: 'El token es inválido o venció.' }
        return sprint()
      }
    }
  })
  panel = await mount(panelModule, { host, persisted: { plugin: PERSISTED } })
  assert.deepEqual(shown(panel), ['3'])
  expired = true
  await panel.press({ label: 'Actualizar' })
  assert.ok(panel.find({ type: 'Callout', label: 'Token inválido o vencido' }))
  assert.ok(panel.find({ label: 'Personal Access Token' }))
  assert.equal(panel.find({ type: 'List' }), null)
  assert.deepEqual(panel.persisted.plugin['filter.assignments'], ['others'])
  assert.deepEqual(panel.persisted.plugin['filter.states'], ['Active'])
})

test('Borrar token vuelve al formulario', async () => {
  let borrado = false
  const host = mockHost({
    requests: {
      'sprint.load': () => (borrado ? { ok: false, code: 'no_token', message: 'Falta el token' } : sprint()),
      'token.clear': () => {
        borrado = true
        return { ok: true }
      }
    }
  })
  panel = await mount(panelModule, { host })
  await panel.press({ label: 'Borrar token' })
  assert.ok(panel.find({ label: 'Personal Access Token' }))
})

test('un error de Azure se muestra sin perder la tabla anterior', async () => {
  let fail = false
  const host = mockHost({
    requests: {
      'sprint.load': () => {
        if (fail) return { ok: false, code: 'azure_error', message: 'Azure DevOps respondió 500' }
        return sprint()
      }
    }
  })
  panel = await mount(panelModule, { host })
  fail = true
  await panel.press({ label: 'Actualizar' })
  assert.ok(panel.find({ type: 'Callout', label: 'No se pudo cargar el sprint' }))
  assert.deepEqual(shown(panel), ['1', '2'])
})

test('clic en un work item lo abre en Azure DevOps', async () => {
  const host = mockHost({ requests: { 'sprint.load': () => sprint() } })
  panel = await mount(panelModule, { host })
  await panel.press({ type: 'ListItem', label: 'Libre' })
  assert.deepEqual((host.callsOf('shell.openExternal') as { url: string }[]).map((c) => c.url), [`${ITEM_URL}/2`])
  assert.deepEqual(panel.refusals, [])
  assert.deepEqual(panel.errors, [])
})

test('cada item muestra id, estado, asignado y hace cuánto se modificó en su segunda línea', async () => {
  panel = await mount(panelModule, { host: mockHost({ requests: { 'sprint.load': () => sprint() } }) })
  const items = panel.findAll({ type: 'ListItem' })
  assert.deepEqual(
    items.map((li) => [li.props.icon, li.props.title, li.props.description]),
    [
      ['book', 'Mía', '#1 · Active · Yo · hace 3 días'],
      ['bug', 'Libre', '#2 · New · Sin asignar']
    ]
  )
})

test('los filtros arrancan plegados con un resumen, y abrirlos queda recordado', async () => {
  const host = mockHost({ requests: { 'sprint.load': () => sprint() } })
  panel = await mount(panelModule, { host })
  const section = panel.find(FILTERS)
  assert.equal(section?.props.description, 'Todos los tipos · Mías + Sin asignar · Todos los estados')
  assert.equal(panel.find({ label: 'Sprint' }), null)
  await panel.toggle(FILTERS)
  assert.ok(panel.find({ label: 'Sprint' }))
  assert.equal(panel.persisted.plugin['ui.filtersOpen'], true)
})

test('el resumen refleja filtros guardados', async () => {
  const host = mockHost({ requests: { 'sprint.load': () => sprint() } })
  panel = await mount(panelModule, { host, persisted: { plugin: { 'filter.types': ['Bug'], 'filter.assignments': ['others'], 'filter.states': ['Active', 'New'] } } })
  assert.equal(panel.find(FILTERS)?.props.description, 'Bug · Otros · Active, New')
})

test('la sección del sprint se titula con el sprint y resume equipo y cantidad', async () => {
  panel = await mount(panelModule, { host: mockHost({ requests: { 'sprint.load': () => sprint() } }) })
  assert.ok(panel.find({ type: 'Button', text: '▾ Sprint 2' }))
  assert.ok(panel.find({ type: 'Text', text: 'Alfa · 2 de 3 work items · actualizado recién' }))
})

test('las dos secciones se pliegan y queda recordado', async () => {
  panel = await mount(panelModule, { host: mockHost({ requests: { 'sprint.load': () => sprint() } }) })
  await panel.press({ type: 'Button', text: '▾ Sprint 2' })
  assert.equal(panel.find({ type: 'ListItem' }), null)
  assert.ok(panel.find({ type: 'Text', text: /^Alfa · 2 de 3 work items/ }), 'plegada sigue mostrando el resumen')
  assert.equal(panel.persisted.plugin['ui.sprintOpen'], false)
  await panel.press({ type: 'Button', text: /^▾ Mis PR/ })
  assert.equal(panel.persisted.plugin['ui.prsOpen'], false)
  await panel.press({ type: 'Button', text: '▸ Sprint 2' })
  assert.equal(panel.find({ type: 'ListItem', label: 'Libre' })?.props.title, 'Libre')
})

test('sin coincidencias muestra un estado vacío', async () => {
  const host = mockHost({ requests: { 'sprint.load': () => sprint() } })
  panel = await mount(panelModule, { host, persisted: { plugin: { 'filter.types': [] } } })
  assert.ok(panel.find({ type: 'EmptyState', label: 'Nada que mostrar' }))
})

test('varios clics seguidos sobre el mismo filtro se aplican todos', async () => {
  const host = mockHost({ requests: { 'sprint.load': () => sprint() } })
  panel = await mount(panelModule, { host })
  await openFilters(panel)
  await panel.press({ text: 'Bug' })
  await panel.press({ text: 'User Story' })
  await panel.press({ text: 'Spike' })
  assert.deepEqual(panel.persisted.plugin['filter.types'], [])
  await panel.press({ text: 'Bug' })
  assert.deepEqual(panel.persisted.plugin['filter.types'], ['Bug'])
  await panel.press({ text: /^Active \(\d/ })
  await panel.press({ text: /^New \(\d/ })
  assert.deepEqual(panel.persisted.plugin['filter.states'], ['Active', 'New'])
})

