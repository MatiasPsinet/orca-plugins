// Ejecuta activate(orca) sobre un host simulado y reemplaza fetch: nunca llama a Azure de verdad.
import type { OrcaWorkerApi } from 'orca/worker'
import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import { pickIteration } from './azure'
import type { EstadoPrs, Iteration, Result } from './protocol'
import * as main from './worker'

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

type Route = { status?: number; body?: unknown }
const calls: { url: string; method: string; auth: string | null; body: any }[] = []

function fakeAzure(routes: (url: string, method: string) => Route): void {
  calls.length = 0
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const headers = (init?.headers ?? {}) as Record<string, string>
    calls.push({ url, method, auth: headers.Authorization ?? null, body: init?.body ? JSON.parse(String(init.body)) : null })
    const { status = 200, body = {} } = routes(url, method)
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
  }) as typeof fetch
}

const iterations = {
  value: [
    { id: 'it-1', name: 'Sprint 1', path: 'Psinet-core-app\\Sprint 1', attributes: { timeFrame: 'past', startDate: '2026-10-01T00:00:00Z' } },
    { id: 'it-2', name: 'Sprint 2', path: 'Psinet-core-app\\Sprint 2', attributes: { timeFrame: 'current', startDate: '2026-11-01T00:00:00Z' } },
    { id: 'it-3', name: "Sprint 3 'b'", path: "Psinet-core-app\\Sprint 3 'b'", attributes: { timeFrame: 'future' } }
  ]
}

function happyAzure(url: string, method: string): Route {
  if (url.includes('/_apis/connectionData'))
    return { body: { authenticatedUser: { id: 'me-id', providerDisplayName: 'Yo', properties: { Account: { $value: 'yo@psinet.test' } } } } }
  if (url.includes('/teams?')) return { body: { value: [{ id: 'team-b', name: 'Beta' }, { id: 'team-a', name: 'Alfa' }] } }
  if (url.includes('/_apis/projects/')) return { body: { defaultTeam: { id: 'team-b' } } }
  if (url.includes('/teamsettings/iterations')) return { body: iterations }
  if (url.includes('/wit/wiql') && method === 'POST') return { body: { workItems: [{ id: 10 }, { id: 11 }, { id: 12 }] } }
  if (url.includes('/wit/workitemsbatch'))
    return {
      body: {
        value: [
          { id: 10, fields: { 'System.Title': 'Historia', 'System.WorkItemType': 'Product Backlog Item', 'System.State': 'Active', 'System.AssignedTo': { id: 'me-id', displayName: 'Yo', uniqueName: 'yo@psinet.test' } } },
          { id: 11, fields: { 'System.Title': 'Bug', 'System.WorkItemType': 'Bug', 'System.State': 'New', 'System.ChangedDate': '2026-11-12T10:00:00Z', 'Microsoft.VSTS.Common.StateChangeDate': '2026-11-10T09:00:00Z' } },
          { id: 12, fields: { 'System.Title': 'Investigar', 'System.WorkItemType': 'Spike', 'System.State': 'New' } }
        ]
      }
    }
  if (url.includes('/_apis/projects?'))
    return { body: { count: 3, value: [{ name: 'Psinet-core-app' }, { name: 'Datos BI' }, { name: 'App Móvil' }] } }
  if (url.includes('/_apis/wit/workitemtypes?')) return { body: { value: [] } }
  if (url.includes('/_apis/git/repositories?')) return { body: { value: [] } }
  if (url.includes('/_apis/git/pullrequests?'))
    return {
      body: {
        value: [
          pr(20, 'me-id', '2026-11-10T12:00:00Z'),
          pr(18, 'otra-id', '2026-11-09T12:00:00Z'),
          pr(21, 'otra-id', '2026-11-10T13:00:00Z')
        ]
      }
    }
  if (url.includes('/pullRequests/20/threads'))
    return { body: { value: [{ status: 'active', comments: [{ author: { displayName: 'Ana' }, content: 'Falta un test', commentType: 'text' }] }] } }
  if (url.includes('/_apis/policy/evaluations?'))
    return {
      body: {
        value: [
          {
            status: 'rejected',
            configuration: { isEnabled: true, isBlocking: true, type: { id: '0609b952-1397-4640-95ec-e00a01b2c241', displayName: 'Build' }, settings: { buildDefinitionId: 3, displayName: null } },
            context: { buildId: 4521, buildDefinitionName: 'CI-Module-CRM' }
          },
          { status: 'approved', configuration: { isEnabled: true, isBlocking: true, type: { id: 'fa4e907d-c16b-4a4c-9dfa-4906e5d171dd', displayName: 'Minimum number of reviewers' } } }
        ]
      }
    }
  return { status: 404, body: { message: `ruta no simulada: ${url}` } }
}

function pr(id: number, autor: string, creado: string) {
  return {
    pullRequestId: id,
    title: `PR ${id}`,
    status: 'active',
    creationDate: creado,
    sourceRefName: `refs/heads/HU-${id}`,
    targetRefName: 'refs/heads/dev',
    createdBy: { id: autor, displayName: autor === 'me-id' ? 'Yo' : 'Otra' },
    repository: { id: 'repo-1', name: 'Module CRM', project: { id: 'proj-1' } }
  }
}

type Worker = Awaited<ReturnType<typeof mountWorker>>

/** El worker real, guardando el `orca` que recibe para cambiar sus ajustes desde el test. */
let orcaDelWorker: OrcaWorkerApi | null = null
const conOrca = {
  default(orca: OrcaWorkerApi) {
    orcaDelWorker = orca
    return main.default(orca)
  }
}

/** El estado de los PR cuando el worker termina de consultar (consulta solo al activarse y cada 2 min). */
async function prsListos(worker: Worker): Promise<EstadoPrs> {
  for (let i = 0; i < 200; i++) {
    const estado = await worker.request('prs.get', {})
    if (estado.estado !== 'cargando' && !estado.actualizando) return estado
    await new Promise((r) => setTimeout(r, 5))
  }
  throw new Error('el worker no terminó de consultar los PR')
}

/** El valor de una respuesta que tiene que ser ok. */
function value<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(`se esperaba ok y llegó ${result.code}: ${result.message}`)
  return result.value
}

async function errorCode(promise: Promise<{ ok: boolean; code?: string }>): Promise<string> {
  const result = await promise
  return result.ok ? 'ok' : String(result.code)
}

test('sin token responde no_token y no llama a Azure', async () => {
  fakeAzure(happyAzure)
  const worker = await mountWorker(main, { host: mockHost() })
  assert.equal(await errorCode(worker.request('sprint.load', { teamId: null, iterationId: null })), 'no_token')
  assert.equal((await prsListos(worker)).estado, 'sin-token')
  assert.equal(calls.length, 0)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('carga el sprint actual del equipo por defecto con Basic auth de usuario vacío', async () => {
  fakeAzure(happyAzure)
  const worker = await mountWorker(main, { host: mockHost({ secrets: { [main.TOKEN_KEY]: 'pat123' } }) })
  const data = value(await worker.request('sprint.load', { teamId: null, iterationId: null }))
  // Orca rechaza una respuesta que no sea JSON puro (p. ej. con propiedades undefined).
  assert.deepEqual(JSON.parse(JSON.stringify(data)), data)
  assert.deepEqual(data.items.map((i) => i.modificado), [null, Date.parse('2026-11-12T10:00:00Z'), null])
  assert.deepEqual(data.items.map((i) => i.enEstadoDesde), [null, Date.parse('2026-11-10T09:00:00Z'), null])
  assert.equal(data.teamId, 'team-b')
  assert.equal(data.iterationId, 'it-2')
  assert.deepEqual(data.teams.map((t: { name: string }) => t.name), ['Alfa', 'Beta'])
  assert.deepEqual(data.me, { id: 'me-id', name: 'Yo', email: 'yo@psinet.test' })
  assert.equal(data.project, 'Psinet-core-app')
  assert.deepEqual(
    data.items.map((i) => [i.id, i.type, i.assignedTo === null, i.url]),
    [
      [10, 'User Story', false, 'https://dev.azure.com/psinet-ti/Psinet-core-app/_workitems/edit/10'],
      [11, 'Bug', true, 'https://dev.azure.com/psinet-ti/Psinet-core-app/_workitems/edit/11'],
      [12, 'Spike', true, 'https://dev.azure.com/psinet-ti/Psinet-core-app/_workitems/edit/12']
    ]
  )
  assert.ok(calls.every((c) => c.auth === `Basic ${btoa(':pat123')}`))
  assert.ok(calls.every((c) => c.url.startsWith('https://dev.azure.com/psinet-ti/')))
  const wiql = calls.find((c) => c.url.includes('/wit/wiql'))
  assert.match(wiql?.body.query, /\[System\.IterationPath\] = 'Psinet-core-app\\Sprint 2'/)
  assert.match(wiql?.body.query, /IN \('Product Backlog Item', 'User Story', 'Bug', 'Spike'\)/)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('respeta el equipo y el sprint elegidos y escapa comillas en WIQL', async () => {
  fakeAzure(happyAzure)
  const worker = await mountWorker(main, { host: mockHost({ secrets: { [main.TOKEN_KEY]: 'pat' } }) })
  const data = value(await worker.request('sprint.load', { teamId: 'team-a', iterationId: 'it-3' }))
  assert.equal(data.teamId, 'team-a')
  assert.equal(data.iterationId, 'it-3')
  assert.ok(calls.some((c) => c.url.includes('/team-a/_apis/work/teamsettings/iterations')))
  assert.match(calls.find((c) => c.url.includes('/wit/wiql'))?.body.query, /Sprint 3 ''b'''/)
  await worker.deactivate()
})

for (const status of [401, 203]) {
  test(`un ${status} de Azure se informa como token_invalid`, async () => {
    fakeAzure((url, method) => (url.includes('connectionData') ? { status, body: '<html>login</html>' } : happyAzure(url, method)))
    const worker = await mountWorker(main, { host: mockHost({ secrets: { [main.TOKEN_KEY]: 'vencido' } }) })
    assert.equal(await errorCode(worker.request('sprint.load', { teamId: null, iterationId: null })), 'token_invalid')
    await worker.deactivate()
  })
}

test('token.save valida contra Azure antes de guardar', async () => {
  fakeAzure((url, method) => (url.includes('connectionData') ? { status: 401 } : happyAzure(url, method)))
  const host = mockHost()
  const worker = await mountWorker(main, { host })
  assert.equal(await errorCode(worker.request('token.save', { token: 'malo' })), 'token_invalid')
  assert.deepEqual(host.data().secrets, {})

  fakeAzure(happyAzure)
  assert.deepEqual(await worker.request('token.save', { token: '  bueno  ' }), { ok: true, value: null })
  assert.deepEqual(host.data().secrets, { [main.TOKEN_KEY]: 'bueno' })
  assert.equal((await prsListos(worker)).estado, 'ok', 'guardar el token también carga los PR')

  assert.deepEqual(await worker.request('token.clear', {}), { ok: true })
  assert.deepEqual(host.data().secrets, {})
  assert.equal((await worker.request('prs.get', {})).estado, 'sin-token')
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('otros errores de Azure llegan como azure_error', async () => {
  fakeAzure((url, method) => (url.includes('/teams?') ? { status: 500, body: { message: 'caído' } } : happyAzure(url, method)))
  const worker = await mountWorker(main, { host: mockHost({ secrets: { [main.TOKEN_KEY]: 'pat' } }) })
  assert.equal(await errorCode(worker.request('sprint.load', { teamId: null, iterationId: null })), 'azure_error')
  await worker.deactivate()
})

test('sin sprint current usa el último que ya empezó', () => {
  const its: Iteration[] = [
    { id: 'a', name: 'A', path: 'A', timeFrame: 'past', startDate: '2026-01-01', finishDate: null },
    { id: 'b', name: 'B', path: 'B', timeFrame: 'past', startDate: '2026-02-01', finishDate: null },
    { id: 'c', name: 'C', path: 'C', timeFrame: 'future', startDate: '2027-01-01', finishDate: null }
  ]
  assert.equal(pickIteration(its, null, Date.parse('2026-06-01'))?.id, 'b')
  assert.equal(pickIteration(its, 'c')?.id, 'c')
  assert.equal(pickIteration(its, 'no-existe', Date.parse('2026-06-01'))?.id, 'b')
  assert.equal(pickIteration([], null), null)
})

test('usa el proyecto del ajuste para el sprint y los PR', async () => {
  fakeAzure(happyAzure)
  const host = mockHost({ secrets: { [main.TOKEN_KEY]: 'pat' }, settings: { proyecto: 'https://dev.azure.com/otra-org/Otro Proyecto/' } })
  const worker = await mountWorker(main, { host })
  const data = value(await worker.request('sprint.load', { teamId: null, iterationId: null }))
  assert.equal(data.project, 'Otro Proyecto')
  assert.equal(data.items[0].url, 'https://dev.azure.com/otra-org/Otro%20Proyecto/_workitems/edit/10')
  assert.equal((await prsListos(worker)).estado, 'ok')
  assert.ok(calls.every((c) => c.url.startsWith('https://dev.azure.com/otra-org/')))
  assert.ok(calls.some((c) => c.url.includes('/otra-org/Otro%20Proyecto/_apis/git/pullrequests?')))
  await worker.deactivate()
})

test('un ajuste de proyecto inválido se explica en el sprint y en los PR', async () => {
  fakeAzure(happyAzure)
  const worker = await mountWorker(main, { host: mockHost({ secrets: { [main.TOKEN_KEY]: 'pat' }, settings: { proyecto: 'psinet-ti' } }) })
  const sprint = await worker.request('sprint.load', { teamId: null, iterationId: null })
  assert.ok(!sprint.ok && /Settings → Plugins → Azure DevOps/.test(sprint.message))
  const prs = await prsListos(worker)
  assert.equal(prs.estado, 'error')
  assert.match(prs.error ?? '', /Settings → Plugins → Azure DevOps/)
  assert.equal(calls.length, 0)
  await worker.deactivate()
})

test('los PR: solo los míos, con su cola y sus comentarios sin resolver', async () => {
  fakeAzure(happyAzure)
  const worker = await mountWorker(main, { host: mockHost({ secrets: { [main.TOKEN_KEY]: 'pat' } }) })
  const prs = await prsListos(worker)
  assert.equal(prs.estado, 'ok')
  assert.deepEqual(prs.mios.map((p) => [p.id, p.repo, p.origen, p.destino]), [[20, 'Module CRM', 'HU-20', 'dev']])
  assert.deepEqual(prs.mios[0].cola.map((p) => p.id), [18])
  assert.deepEqual(prs.mios[0].pendientes.map((h) => [h.autor, h.extracto]), [['Ana', 'Falta un test']])
  assert.equal(prs.mios[0].url, 'https://dev.azure.com/psinet-ti/Psinet-core-app/_git/Module%20CRM/pullrequest/20')
  assert.ok(calls.every((c) => c.auth === `Basic ${btoa(':pat')}`))
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('los PR traen su build validation desde las evaluaciones de políticas', async () => {
  fakeAzure(happyAzure)
  const worker = await mountWorker(main, { host: mockHost({ secrets: { [main.TOKEN_KEY]: 'pat' } }) })
  const [mio] = (await prsListos(worker)).mios
  assert.deepEqual(mio.builds, [
    { nombre: 'CI-Module-CRM', estado: 'fallido', obligatorio: true, url: 'https://dev.azure.com/psinet-ti/Psinet-core-app/_build/results?buildId=4521' }
  ])
  assert.equal(mio.errorBuilds, null)
  const evaluaciones = calls.find((c) => c.url.includes('/_apis/policy/evaluations?'))
  assert.ok(evaluaciones)
  assert.equal(
    new URL(evaluaciones.url).searchParams.get('artifactId'),
    'vstfs:///CodeReview/CodeReviewId/proj-1/20'
  )
  await worker.deactivate()
})

test('si no se puede leer el build validation, los PR se muestran igual con el motivo', async () => {
  fakeAzure((url, method) => (url.includes('/_apis/policy/') ? { status: 403, body: { message: 'TF401027' } } : happyAzure(url, method)))
  const worker = await mountWorker(main, { host: mockHost({ secrets: { [main.TOKEN_KEY]: 'pat' } }) })
  const prs = await prsListos(worker)
  assert.equal(prs.estado, 'ok')
  assert.deepEqual(prs.mios[0].builds, [])
  assert.match(prs.mios[0].errorBuilds ?? '', /403/)
  assert.deepEqual(prs.mios[0].pendientes.map((h) => h.autor), ['Ana'])
  await worker.deactivate()
})

test('PR con token vencido piden uno nuevo', async () => {
  fakeAzure(() => ({ status: 401 }))
  const worker = await mountWorker(main, { host: mockHost({ secrets: { [main.TOKEN_KEY]: 'vencido' } }) })
  assert.equal((await prsListos(worker)).estado, 'token-invalido')
  await worker.deactivate()
})

test('si el token sirve pero le falta Code → Read, lo dice en vez de darlo por vencido', async () => {
  fakeAzure((url, method) => (url.includes('/_apis/git/') ? { status: 401 } : happyAzure(url, method)))
  const worker = await mountWorker(main, { host: mockHost({ secrets: { [main.TOKEN_KEY]: 'solo-work-items' } }) })
  const prs = await prsListos(worker)
  assert.equal(prs.estado, 'error')
  assert.match(prs.error ?? '', /Code → Read/)
  // El sprint sigue funcionando con el mismo token.
  assert.ok((await worker.request('sprint.load', { teamId: null, iterationId: null })).ok)
  await worker.deactivate()
})

test('si al token le falta Work Items → Read, el sprint lo dice', async () => {
  fakeAzure((url, method) => (url.includes('/_apis/wit/') ? { status: 401 } : happyAzure(url, method)))
  const worker = await mountWorker(main, { host: mockHost({ secrets: { [main.TOKEN_KEY]: 'solo-code' } }) })
  const result = await worker.request('sprint.load', { teamId: null, iterationId: null })
  assert.ok(!result.ok && result.code === 'azure_error' && /Work Items → Read/.test(result.message))
  await worker.deactivate()
})

test('token.save no guarda un token sin los permisos y dice cuál falta', async () => {
  const host = mockHost()
  const worker = await mountWorker(main, { host })

  fakeAzure((url, method) => (url.includes('/_apis/git/') ? { status: 401 } : happyAzure(url, method)))
  const sinCode = await worker.request('token.save', { token: 'solo-work-items' })
  assert.ok(!sinCode.ok && /le falta el permiso Code → Read\./.test(sinCode.message), JSON.stringify(sinCode))
  assert.ok(!sinCode.ok && /editarlo no cambia su valor/.test(sinCode.message))

  fakeAzure((url, method) => (url.includes('/_apis/wit/') ? { status: 403, body: { message: 'TF400813' } } : happyAzure(url, method)))
  const sinWork = await worker.request('token.save', { token: 'solo-code' })
  assert.ok(!sinWork.ok && /le falta el permiso Work Items → Read\./.test(sinWork.message), JSON.stringify(sinWork))

  fakeAzure((url, method) => (url.includes('/_apis/wit/') || url.includes('/_apis/git/') ? { status: 401 } : happyAzure(url, method)))
  const sinNada = await worker.request('token.save', { token: 'sin-permisos' })
  assert.ok(!sinNada.ok && /Work Items → Read y Code → Read/.test(sinNada.message), JSON.stringify(sinNada))

  assert.deepEqual(host.data().secrets, {})
  await worker.deactivate()
})

test('proyectos.listar trae los proyectos de la organización, ordenados y con su URL', async () => {
  fakeAzure(happyAzure)
  const worker = await mountWorker(main, { host: mockHost({ secrets: { [main.TOKEN_KEY]: 'pat' } }) })
  const lista = value(await worker.request('proyectos.listar', {}))
  assert.deepEqual(lista, {
    actual: 'Psinet-core-app',
    proyectos: [
      { nombre: 'App Móvil', url: 'https://dev.azure.com/psinet-ti/App%20M%C3%B3vil' },
      { nombre: 'Datos BI', url: 'https://dev.azure.com/psinet-ti/Datos%20BI' },
      { nombre: 'Psinet-core-app', url: 'https://dev.azure.com/psinet-ti/Psinet-core-app' }
    ],
    aviso: null
  })
  const listado = calls.find((c) => c.url.includes('/_apis/projects?'))
  assert.equal(listado?.url, 'https://dev.azure.com/psinet-ti/_apis/projects?$top=500&api-version=7.1')
  await worker.deactivate()
})

test('proyectos.listar reconoce el proyecto del ajuste aunque esté escrito con otras mayúsculas', async () => {
  fakeAzure(happyAzure)
  const host = mockHost({ secrets: { [main.TOKEN_KEY]: 'pat' }, settings: { proyecto: 'https://dev.azure.com/psinet-ti/datos%20bi' } })
  const worker = await mountWorker(main, { host })
  const lista = value(await worker.request('proyectos.listar', {}))
  assert.equal(lista.actual, 'Datos BI')
  assert.equal(lista.proyectos.length, 3)
  await worker.deactivate()
})

test('sin el permiso para listar proyectos sigue con el actual y dice qué permiso falta', async () => {
  for (const status of [401, 403]) {
    fakeAzure((url, method) => (url.includes('/_apis/projects?') ? { status } : happyAzure(url, method)))
    const worker = await mountWorker(main, { host: mockHost({ secrets: { [main.TOKEN_KEY]: 'pat' } }) })
    const lista = value(await worker.request('proyectos.listar', {}))
    assert.deepEqual(lista.proyectos, [{ nombre: 'Psinet-core-app', url: 'https://dev.azure.com/psinet-ti/Psinet-core-app' }])
    assert.match(lista.aviso ?? '', /le falta el permiso Project and Team → Read/)
    // El sprint y los PR siguen funcionando con el mismo token.
    assert.ok((await worker.request('sprint.load', { teamId: null, iterationId: null })).ok)
    assert.equal((await prsListos(worker)).estado, 'ok')
    await worker.deactivate()
  }
})

test('proyectos.listar: un error de Azure no rompe el selector y un token vencido se informa', async () => {
  fakeAzure((url, method) => (url.includes('/_apis/projects?') ? { status: 500, body: { message: 'caído' } } : happyAzure(url, method)))
  const worker = await mountWorker(main, { host: mockHost({ secrets: { [main.TOKEN_KEY]: 'pat' } }) })
  const lista = value(await worker.request('proyectos.listar', {}))
  assert.equal(lista.proyectos.length, 1)
  assert.match(lista.aviso ?? '', /No se pudo traer la lista de proyectos: Azure DevOps respondió 500: caído/)

  fakeAzure(() => ({ status: 401 }))
  assert.equal(await errorCode(worker.request('proyectos.listar', {})), 'token_invalid')
  await worker.deactivate()

  const sinToken = await mountWorker(main, { host: mockHost() })
  assert.equal(await errorCode(sinToken.request('proyectos.listar', {})), 'no_token')
  await sinToken.deactivate()
})

test('al cambiar el proyecto del ajuste, los PR se vuelven a consultar en el proyecto nuevo', async () => {
  fakeAzure(happyAzure)
  const host = mockHost({ secrets: { [main.TOKEN_KEY]: 'pat' } })
  const worker = await mountWorker(conOrca, { host })
  assert.equal((await prsListos(worker)).mios.length, 1)

  // El proyecto nuevo no tiene PR míos: no deben quedar los del anterior.
  fakeAzure((url, method) =>
    url.includes('/Datos%20BI/_apis/git/pullrequests?') ? { body: { value: [] } } : happyAzure(url, method)
  )
  // Lo mismo que hace el selector del panel: guardar el ajuste (el host avisa el cambio al worker).
  await orcaDelWorker!.settings.set('proyecto', 'https://dev.azure.com/psinet-ti/Datos%20BI')
  await new Promise((r) => setTimeout(r, 0))
  const durante = await worker.request('prs.get', {})
  assert.deepEqual(durante.mios, [], 'mientras consulta el proyecto nuevo no muestra los PR del anterior')
  const prs = await prsListos(worker)
  assert.equal(prs.estado, 'ok')
  assert.deepEqual(prs.mios, [])
  assert.ok(calls.some((c) => c.url.includes('/psinet-ti/Datos%20BI/_apis/git/pullrequests?')))
  // El sprint también usa el proyecto nuevo (equipo por defecto del nuevo, porque no se pide otro).
  const sprint = value(await worker.request('sprint.load', { teamId: null, iterationId: null }))
  assert.equal(sprint.project, 'Datos BI')
  assert.ok(calls.some((c) => c.url.includes('/_apis/projects/Datos%20BI?')))
  await worker.deactivate()
})

test('un 403 al leer los PR también se explica como permiso faltante', async () => {
  fakeAzure((url, method) => (url.includes('/_apis/git/') ? { status: 403 } : happyAzure(url, method)))
  const worker = await mountWorker(main, { host: mockHost({ secrets: { [main.TOKEN_KEY]: 'pat' } }) })
  const prs = await prsListos(worker)
  assert.equal(prs.estado, 'error')
  assert.match(prs.error ?? '', /le falta el permiso Code → Read.*basta con ⟳/)
  await worker.deactivate()
})
