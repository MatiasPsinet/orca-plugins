import { assert, test } from 'orca/testing'
import { paraTraer, resumenRepos, resumenServicios } from './panel'
import type { EstadoServicios, RepoRow } from './protocol'

const fila = (repo: string, traer: boolean): RepoRow => ({
  repo,
  carpeta: repo,
  rama: 'dev',
  sinCommit: 0,
  atraso: traer ? 1 : 0,
  pendientesBd: null,
  detalle: { sinCommit: '', atraso: '', bd: '' },
  traerDev: traer ? { restore: false, npm: false, migraciones: null, configuracion: false, cambiosLocales: 0 } : null,
})

test('traer todo solo toma los atrasados, con Users primero y el front al final', () => {
  const orden = paraTraer([
    fila('Front', true),
    fila('CRM', true),
    fila('Inventory', false),
    fila('Gateway', true),
    fila('Users', true),
  ]).map(f => f.repo)
  assert.deepEqual(orden, ['Users', 'CRM', 'Gateway', 'Front'])
})

const base: EstadoServicios = {
  resultados: [
    { name: 'CRM', up: true, detail: 'ok' },
    { name: 'RRHH', up: true, detail: 'ok' },
  ],
  totalServicios: 2,
  carpetaRaiz: 'C:/Dev',
  problemaRaiz: null,
  trabajos: [],
  lote: null,
  actualizandoRepos: false,
  versionRepos: 0,
  avisoServicios: null,
  avisoRepos: null,
}

test('resumen de servicios plegado', () => {
  assert.equal(resumenServicios(base), '2/2 arriba')
  assert.equal(resumenServicios({ ...base, resultados: [base.resultados[0], { name: 'RRHH', up: false, detail: 'no responde' }] }), '1/2 · RRHH caído')
  assert.equal(resumenServicios({ ...base, trabajos: [{ servicio: 'CRM', tipo: 'traerDev' }] }), 'Trayendo dev a CRM…')
})

test('resumen de repos plegado', () => {
  const datos = { actualizadoEn: 1, avisos: [], filas: [fila('CRM', true), fila('RRHH', false), { ...fila('Users', true), pendientesBd: 2 }] }
  assert.equal(resumenRepos(datos, base), '2 atrasados · 1 con BD pendiente')
  assert.equal(resumenRepos({ ...datos, filas: [fila('RRHH', false)] }, base), 'Al día')
  assert.equal(resumenRepos(datos, { ...base, lote: { total: 2, hechos: 1, actual: 'CRM' } }), 'Trayendo dev 2/2: CRM…')
  assert.equal(resumenRepos(datos, { ...base, carpetaRaiz: '' }), 'Falta la carpeta raíz')
})
