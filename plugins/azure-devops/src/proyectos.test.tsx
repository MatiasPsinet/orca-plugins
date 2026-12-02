// Selector de proyecto con el worker simulado (requests): elegir otro guarda el ajuste y recarga las
// dos secciones con el equipo por defecto y el sprint actual del proyecto nuevo.
import { afterEach, assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import type { EstadoPrs, ListaProyectos, Result, SprintData, SprintQuery } from './protocol'
import * as panelModule from './panel'

let panel: TestPanel | undefined
afterEach(async () => {
  await panel?.unmount()
  panel = undefined
})

const ORG = 'https://dev.azure.com/psinet-ti'
const PROYECTOS = [
  { nombre: 'App Móvil', url: `${ORG}/App%20M%C3%B3vil` },
  { nombre: 'Datos BI', url: `${ORG}/Datos%20BI` },
  { nombre: 'Psinet-core-app', url: `${ORG}/Psinet-core-app` }
]

const sprintData = (project: string): SprintData => ({
  me: { id: 'me-id', name: 'Yo', email: '' },
  project,
  teams: [{ id: `${project}-team`, name: `${project} Team` }],
  teamId: `${project}-team`,
  iterations: [{ id: `${project}-it`, name: `Sprint de ${project}`, path: `${project}\\S`, timeFrame: 'current', startDate: null, finishDate: null }],
  iterationId: `${project}-it`,
  items: [],
  fetchedAt: Date.now()
})

const prsOk: EstadoPrs = { estado: 'ok', mios: [], actualizadoEn: Date.now(), error: null, actualizando: false }

/** Un worker simulado que responde según el ajuste "proyecto" guardado, como el real. */
function hostCon(lista: (actual: string) => Result<ListaProyectos>, proyecto = `${ORG}/Psinet-core-app`) {
  const nombre = (): string => decodeURIComponent(String(host.data().settings.proyecto ?? proyecto).split('/').pop() ?? '')
  const host = mockHost({
    settings: { proyecto },
    requests: {
      'sprint.load': (): Result<SprintData> => ({ ok: true, value: sprintData(nombre()) }),
      'prs.get': () => prsOk,
      'prs.actualizar': () => ({ iniciado: true }),
      'proyectos.listar': () => lista(nombre())
    }
  })
  return host
}

const todos = (actual: string): Result<ListaProyectos> => ({ ok: true, value: { actual, proyectos: PROYECTOS, aviso: null } })

const pedidos = (host: ReturnType<typeof mockHost>, nombre: string): unknown[] =>
  (host.callsOf('plugin.request') as { name: string; input: unknown }[]).filter((c) => c.name === nombre).map((c) => c.input)

test('con varios proyectos muestra el selector con el actual elegido', async () => {
  const host = hostCon(todos)
  panel = await mount(panelModule, { host })
  const selector = panel.find({ label: 'Proyecto' })
  assert.ok(selector, 'aparece el selector')
  assert.equal(selector.props.value, 'Psinet-core-app')
  assert.deepEqual(
    (selector.props.options as { label: string }[]).map((o) => o.label),
    ['App Móvil', 'Datos BI', 'Psinet-core-app']
  )
  assert.deepEqual(panel.errors, [])
  assert.deepEqual(panel.refusals, [])
})

test('con un solo proyecto y sin aviso no muestra el selector', async () => {
  const host = hostCon((actual) => ({ ok: true, value: { actual, proyectos: [PROYECTOS[2]], aviso: null } }))
  panel = await mount(panelModule, { host })
  assert.equal(panel.find({ label: 'Proyecto' }), null)
  assert.ok(panel.find({ type: 'Button', text: 'Sprint de Psinet-core-app' }))
})

test('elegir otro proyecto guarda el ajuste y recarga el sprint y los PR desde el equipo por defecto', async () => {
  const host = hostCon(todos)
  panel = await mount(panelModule, {
    host,
    persisted: { plugin: { 'select.team': 'Psinet-core-app-team', 'select.iteration': 'Psinet-core-app-it' } }
  })
  const actualizacionesAntes = pedidos(host, 'prs.actualizar').length
  await panel.select({ label: 'Proyecto' }, 'Datos BI')

  assert.equal(host.data().settings.proyecto, `${ORG}/Datos%20BI`, 'la elección queda en el ajuste del plugin')
  assert.equal(panel.find({ label: 'Proyecto' })?.props.value, 'Datos BI')
  assert.equal(panel.persisted.plugin['select.team'], null)
  assert.equal(panel.persisted.plugin['select.iteration'], null)
  const sprints = pedidos(host, 'sprint.load') as SprintQuery[]
  assert.deepEqual(sprints[0], { teamId: 'Psinet-core-app-team', iterationId: 'Psinet-core-app-it' })
  assert.deepEqual(sprints[sprints.length - 1], { teamId: null, iterationId: null })
  assert.ok(panel.find({ type: 'Button', text: 'Sprint de Datos BI' }), 'muestra el sprint del proyecto nuevo')
  assert.ok(pedidos(host, 'prs.actualizar').length > actualizacionesAntes, 'vuelve a pedir los PR')
  assert.deepEqual(panel.errors, [])
  assert.deepEqual(panel.refusals, [])
})

test('elegir el mismo proyecto no cambia nada', async () => {
  const host = hostCon(todos)
  panel = await mount(panelModule, { host, persisted: { plugin: { 'select.team': 'Psinet-core-app-team' } } })
  await panel.select({ label: 'Proyecto' }, 'Psinet-core-app')
  assert.equal(host.data().settings.proyecto, `${ORG}/Psinet-core-app`)
  assert.equal(panel.persisted.plugin['select.team'], 'Psinet-core-app-team')
})

test('si al token le falta el permiso para listar proyectos, avisa y el panel sigue funcionando', async () => {
  const aviso =
    'Para cambiar de proyecto desde el panel, al token le falta el permiso Project and Team → Read.'
  const host = hostCon((actual) => ({ ok: true, value: { actual, proyectos: [PROYECTOS[2]], aviso } }))
  panel = await mount(panelModule, { host })
  assert.equal(panel.find({ label: 'Proyecto' }), null, 'sin lista no hay selector')
  const callout = panel.find({ type: 'Callout' })
  assert.ok(callout)
  assert.match(callout.text, /Project and Team → Read/)
  assert.ok(panel.find({ type: 'Button', text: 'Sprint de Psinet-core-app' }), 'el sprint sigue')
  assert.deepEqual(panel.errors, [])
})

test('si el worker no responde la lista, el panel se ve como antes', async () => {
  const host = hostCon(() => ({ ok: false, code: 'azure_error', message: 'x' }))
  panel = await mount(panelModule, { host })
  assert.equal(panel.find({ label: 'Proyecto' }), null)
  assert.equal(panel.find({ type: 'Callout' }), null)
  assert.deepEqual(panel.errors, [])
})
