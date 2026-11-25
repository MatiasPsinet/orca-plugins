import { assert, test } from 'orca/testing'
import { armarMio, buildsDe, colaDe, hilosPendientes, TIPO_BUILD, urlPr } from './pull-requests'
import type { EvaluacionApi, HiloApi, PrApi } from './pull-requests'

const BASE = 'https://dev.azure.com/org'

const pr = (id: number, autor: string, repo: string, creado: string, destino = 'refs/heads/dev'): PrApi => ({
  pullRequestId: id,
  title: `PR ${id}`,
  status: 'active',
  creationDate: creado,
  sourceRefName: `refs/heads/HU-${id}`,
  targetRefName: destino,
  createdBy: { id: autor, displayName: autor === 'yo' ? 'Yo' : `Persona ${autor}` },
  repository: { id: repo, name: repo },
})

test('la cola son los PR del mismo repo y destino creados antes que el mío, también los míos', () => {
  const mio = pr(10, 'yo', 'Module-CRM', '2026-11-10T12:00:00Z')
  const activos = [
    mio,
    pr(8, 'b', 'Module-CRM', '2026-11-10T10:00:00Z'),
    pr(7, 'a', 'Module-CRM', '2026-11-09T10:00:00Z'),
    pr(11, 'c', 'Module-CRM', '2026-11-10T13:00:00Z'), // después del mío
    pr(9, 'd', 'Module-RRHH', '2026-11-10T09:00:00Z'), // otro repo
    pr(6, 'e', 'Module-CRM', '2026-11-08T09:00:00Z', 'refs/heads/main'), // otra rama destino
    pr(5, 'yo', 'Module-CRM', '2026-11-08T09:00:00Z'), // otro mío, anterior: también va antes
    pr(12, 'yo', 'Module-CRM', '2026-11-10T14:00:00Z'), // otro mío, posterior
  ]
  assert.deepEqual(colaDe(mio, activos, BASE, 'P').map(p => p.id), [5, 7, 8])
  assert.deepEqual(colaDe(mio, activos, BASE, 'P').map(p => p.autor), ['Yo', 'Persona a', 'Persona b'])
  assert.equal(colaDe(mio, activos, BASE, 'P')[1].url, `${BASE}/P/_git/Module-CRM/pullrequest/7`)
})

test('solo cuentan los hilos de personas que siguen abiertos', () => {
  const hilos: HiloApi[] = [
    { status: 'active', comments: [{ author: { displayName: 'Ana' }, content: '**Revisa** el nombre\nde esta variable', commentType: 'text' }, { content: 'ok', commentType: 'text' }] },
    { status: 'fixed', comments: [{ content: 'resuelto', commentType: 'text' }] },
    { status: 'active', comments: [{ content: 'Ana votó aprobar', commentType: 'system' }] },
    { comments: [{ content: 'Actualización del PR', commentType: 'system' }] },
    { status: 'active', isDeleted: true, comments: [{ content: 'borrado', commentType: 'text' }] },
    { status: 'pending', comments: [{ author: { displayName: 'Luis' }, content: 'Falta test', commentType: 'text' }] },
  ]
  const pendientes = hilosPendientes(hilos)
  assert.deepEqual(pendientes.map(h => [h.autor, h.extracto, h.respuestas]), [
    ['Ana', 'Revisa el nombre de esta variable', 1],
    ['Luis', 'Falta test', 0],
  ])
})

const politica = (status: string, nombre: string, extra: Partial<EvaluacionApi['configuration']> = {}, context: EvaluacionApi['context'] = {}): EvaluacionApi => ({
  status,
  configuration: { isEnabled: true, isBlocking: true, type: { id: TIPO_BUILD, displayName: 'Build' }, settings: { buildDefinitionId: 9 }, ...extra },
  context: { buildDefinitionName: nombre, ...context },
})

test('el build validation: solo políticas de build, primero las fallidas y con link a la ejecución', () => {
  const builds = buildsDe([
    politica('approved', 'CI-Api', {}, { buildId: 100 }),
    politica('rejected', 'CI-Front', {}, { buildId: 101 }),
    politica('running', 'Lint', { isBlocking: false }, { buildId: 102 }),
    politica('queued', 'CI-Tests'),
    politica('approved', 'CI-Viejo', {}, { buildId: 99, isExpired: true }),
    politica('notApplicable', 'Solo docs'),
    politica('rejected', 'Deshabilitada', { isEnabled: false }),
    { status: 'rejected', configuration: { type: { id: 'otro', displayName: 'Minimum number of reviewers' } } },
  ], BASE, 'Psinet core')
  assert.deepEqual(builds.map(b => [b.nombre, b.estado, b.obligatorio]), [
    ['CI-Front', 'fallido', true],
    ['CI-Viejo', 'expirado', true],
    ['Lint', 'en-curso', false],
    ['CI-Tests', 'pendiente', true],
    ['CI-Api', 'exitoso', true],
  ])
  assert.equal(builds[0].url, `${BASE}/Psinet%20core/_build/results?buildId=101`)
  assert.equal(builds[3].url, null)
})

test('el nombre del build: el de la política, si no el del pipeline, si no su número', () => {
  const nombres = buildsDe([
    politica('approved', 'CI', { settings: { displayName: 'Compila el front', buildDefinitionId: 1 } }),
    { ...politica('approved', ''), context: {} },
  ], BASE, 'P').map(b => b.nombre)
  assert.deepEqual(nombres, ['Compila el front', 'Pipeline 9'])
})

test('arma mi PR con ramas sin refs/heads, conflictos y su URL', () => {
  const mio = { ...pr(10, 'yo', 'Angular-Frontend', '2026-11-10T12:00:00Z'), mergeStatus: 'conflicts', isDraft: true }
  const r = armarMio(mio, [mio], [], BASE, 'Psinet core')
  assert.equal(r.origen, 'HU-10')
  assert.equal(r.destino, 'dev')
  assert.ok(r.conflictos && r.borrador)
  assert.equal(r.url, urlPr(BASE, 'Psinet core', 'Angular-Frontend', 10))
  assert.equal(r.url, `${BASE}/Psinet%20core/_git/Angular-Frontend/pullrequest/10`)
})
