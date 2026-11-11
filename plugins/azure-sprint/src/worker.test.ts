// Ejecuta activate(orca) sobre un host simulado y reemplaza fetch: nunca llama a Azure de verdad.
import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import { pickIteration } from './azure'
import type { Iteration, Result } from './protocol'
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
  if (url.includes('/wit/wiql') && method === 'POST') return { body: { workItems: [{ id: 10 }, { id: 11 }] } }
  if (url.includes('/wit/workitemsbatch'))
    return {
      body: {
        value: [
          { id: 10, fields: { 'System.Title': 'Historia', 'System.WorkItemType': 'Product Backlog Item', 'System.State': 'Active', 'System.AssignedTo': { id: 'me-id', displayName: 'Yo', uniqueName: 'yo@psinet.test' } } },
          { id: 11, fields: { 'System.Title': 'Bug', 'System.WorkItemType': 'Bug', 'System.State': 'New' } }
        ]
      }
    }
  return { status: 404, body: { message: `ruta no simulada: ${url}` } }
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
  assert.equal(calls.length, 0)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('carga el sprint actual del equipo por defecto con Basic auth de usuario vacío', async () => {
  fakeAzure(happyAzure)
  const worker = await mountWorker(main, { host: mockHost({ secrets: { [main.TOKEN_KEY]: 'pat123' } }) })
  const data = value(await worker.request('sprint.load', { teamId: null, iterationId: null }))
  assert.equal(data.teamId, 'team-b')
  assert.equal(data.iterationId, 'it-2')
  assert.deepEqual(data.teams.map((t: { name: string }) => t.name), ['Alfa', 'Beta'])
  assert.deepEqual(data.me, { id: 'me-id', name: 'Yo', email: 'yo@psinet.test' })
  assert.deepEqual(
    data.items.map((i: { id: number; type: string; assignedTo: unknown }) => [i.id, i.type, i.assignedTo === null]),
    [[10, 'User Story', false], [11, 'Bug', true]]
  )
  assert.ok(calls.every((c) => c.auth === `Basic ${btoa(':pat123')}`))
  const wiql = calls.find((c) => c.url.includes('/wit/wiql'))
  assert.match(wiql?.body.query, /\[System\.IterationPath\] = 'Psinet-core-app\\Sprint 2'/)
  assert.match(wiql?.body.query, /IN \('Product Backlog Item', 'User Story', 'Bug'\)/)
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

  assert.deepEqual(await worker.request('token.clear', {}), { ok: true })
  assert.deepEqual(host.data().secrets, {})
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
