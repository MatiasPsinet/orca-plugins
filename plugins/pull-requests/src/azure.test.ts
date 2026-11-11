import { assert, test } from 'orca/testing'
import { armarMio, colaDe, hilosPendientes, leerCredencial, leerProyecto, urlPr } from './azure'
import type { HiloApi, PrApi } from './azure'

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

test('lee la URL del proyecto aunque venga con comillas o barra final', () => {
  assert.deepEqual(leerProyecto('"https://dev.azure.com/psinet-ti/Psinet-core-app/"'), {
    base: 'https://dev.azure.com/psinet-ti', org: 'psinet-ti', proyecto: 'Psinet-core-app',
  })
  assert.equal(leerProyecto('https://github.com/x/y'), null)
  assert.equal(leerProyecto(''), null)
})

test('lee la credencial que entrega git credential fill', () => {
  assert.deepEqual(leerCredencial('protocol=https\nhost=dev.azure.com\nusername=PersonalAccessToken\npassword=abc=def\n'), {
    usuario: 'PersonalAccessToken', secreto: 'abc=def',
  })
  assert.equal(leerCredencial('protocol=https\nhost=dev.azure.com\n'), null)
})

test('la cola son los PR de otros, mismo repo y destino, creados antes que el mío', () => {
  const mio = pr(10, 'yo', 'Module-CRM', '2026-11-10T12:00:00Z')
  const activos = [
    mio,
    pr(8, 'b', 'Module-CRM', '2026-11-10T10:00:00Z'),
    pr(7, 'a', 'Module-CRM', '2026-11-09T10:00:00Z'),
    pr(11, 'c', 'Module-CRM', '2026-11-10T13:00:00Z'), // después del mío
    pr(9, 'd', 'Module-RRHH', '2026-11-10T09:00:00Z'), // otro repo
    pr(6, 'e', 'Module-CRM', '2026-11-08T09:00:00Z', 'refs/heads/main'), // otra rama destino
    pr(5, 'yo', 'Module-CRM', '2026-11-08T09:00:00Z'), // otro mío
  ]
  assert.deepEqual(colaDe(mio, activos, BASE, 'P').map(p => p.id), [7, 8])
  assert.equal(colaDe(mio, activos, BASE, 'P')[0].url, `${BASE}/P/_git/Module-CRM/pullrequest/7`)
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

test('arma mi PR con ramas sin refs/heads, conflictos y su URL', () => {
  const mio = { ...pr(10, 'yo', 'Angular-Frontend', '2026-11-10T12:00:00Z'), mergeStatus: 'conflicts', isDraft: true }
  const r = armarMio(mio, [mio], [], BASE, 'Psinet core')
  assert.equal(r.origen, 'HU-10')
  assert.equal(r.destino, 'dev')
  assert.ok(r.conflictos && r.borrador)
  assert.equal(r.url, urlPr(BASE, 'Psinet core', 'Angular-Frontend', 10))
  assert.equal(r.url, `${BASE}/Psinet%20core/_git/Angular-Frontend/pullrequest/10`)
})
