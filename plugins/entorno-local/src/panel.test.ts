import { assert, test } from 'orca/testing'
import {
  ajusteDesdeBorrador, etiquetaRama, paraTraer, pasosMigrar, resumenRamas, resumenRepos, resumenServicios, textoTrabajo, tooltipCorto,
} from './panel'

test('selector de rama marca la actual y las que tienen cambios guardados', () => {
  const info = { actual: 'HU-695', conStash: ['B-191'] }
  assert.equal(etiquetaRama('HU-695', info), 'HU-695 (actual)')
  assert.equal(etiquetaRama('B-191', info), 'B-191 · con cambios guardados')
  assert.equal(etiquetaRama('dev', info), 'dev')
})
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
  migrar: null,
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
  revisandoRepos: [],
  errores: {},
  versionRepos: 0,
  avisoServicios: null,
  avisoRepos: null,
}

test('resumen de servicios plegado', () => {
  assert.equal(resumenServicios(base), '2/2 arriba')
  assert.equal(resumenServicios({ ...base, resultados: [base.resultados[0], { name: 'RRHH', up: false, detail: 'no responde' }] }), '1/2 · RRHH caído')
  assert.equal(resumenServicios({ ...base, errores: { CRM: { total: 3, firma: '1:3:3' } } }), '2/2 arriba · CRM con errores')
  assert.equal(resumenServicios({ ...base, trabajos: [{ servicio: 'CRM', tipo: 'traerDev' }] }), 'Trayendo dev a CRM…')
})

test('resumen de ramas: solo nombra los repos fuera de dev', () => {
  const enRama = (repo: string, rama: string) => ({ ...fila(repo, false), rama })
  assert.equal(resumenRamas([fila('CRM', false), fila('RRHH', false)]), 'todos en dev')
  assert.equal(resumenRamas([enRama('CRM', 'HU-695'), fila('RRHH', false)]), 'CRM en HU-695 · resto en dev')
  assert.equal(resumenRamas([enRama('CRM', 'HU-695'), enRama('Front', 'HU-695')]), 'CRM en HU-695, Front en HU-695')
  assert.equal(
    resumenRamas(['A', 'B', 'C', 'D', 'E'].map(r => enRama(r, 'x')).concat(fila('RRHH', false))),
    'A en x, B en x, C en x, 2 más fuera de dev · resto en dev',
  )
})

test('migraciones: texto de los trabajos y pasos a mostrar', () => {
  assert.equal(textoTrabajo({ tipo: 'migrar' }), 'Migrando')
  assert.equal(resumenServicios({ ...base, trabajos: [{ servicio: 'CRM', tipo: 'migrar' }] }), 'Migrando CRM…')
  assert.ok(pasosMigrar('CRM', 2).startsWith('2 migraciones pendientes en tu BD de CRM.'))
})

test('relanzar se nombra según si el servicio estaba abajo', () => {
  assert.equal(textoTrabajo({ tipo: 'relanzar', estabaAbajo: true }), 'Iniciando')
  assert.equal(textoTrabajo({ tipo: 'relanzar', estabaAbajo: false }), 'Reiniciando')
  assert.equal(
    resumenServicios({ ...base, trabajos: [{ servicio: 'CRM', tipo: 'relanzar', estabaAbajo: true }] }),
    'Iniciando CRM…',
  )
})

test('detener se muestra como «Deteniendo»', () => {
  assert.equal(textoTrabajo({ tipo: 'detener' }), 'Deteniendo')
  assert.equal(resumenServicios({ ...base, trabajos: [{ servicio: 'CRM', tipo: 'detener' }] }), 'Deteniendo CRM…')
})

test('resumen de repos plegado', () => {
  const datos = { actualizadoEn: 1, avisos: [], filas: [fila('CRM', true), fila('RRHH', false), { ...fila('Users', true), pendientesBd: 2 }] }
  assert.equal(resumenRepos(datos, base), 'Todos en dev · 2 atrasados · 1 con BD pendiente')
  assert.equal(resumenRepos({ ...datos, filas: [fila('RRHH', false)] }, base), 'En dev · al día')
  assert.equal(resumenRepos(datos, { ...base, lote: { total: 2, hechos: 1, actual: 'CRM' } }), 'Trayendo dev 2/2: CRM…')
  assert.equal(resumenRepos(datos, { ...base, carpetaRaiz: '' }), 'Falta la carpeta raíz')
})

const detectado = { modo: 'local' as const, puerto: 5103, health: '/health', arranque: 'dotnet run --project presentation' }
const sinCambios = {
  modo: 'auto' as const,
  puerto: { estado: 'detectado' as const, valor: '' },
  health: { estado: 'detectado' as const, valor: '' },
  arranque: { estado: 'detectado' as const, valor: '' },
}

test('configurar guarda solo lo que se cambió y difiere de lo detectado', () => {
  assert.deepEqual(ajusteDesdeBorrador(sinCambios, detectado), { modo: undefined, puerto: undefined, health: undefined, arranque: undefined })
  const cambiado = ajusteDesdeBorrador({
    ...sinCambios,
    modo: 'docker',
    puerto: { estado: 'editando', valor: ' 5200 ' },
    health: { estado: 'fijado', valor: '/healthz' },
  }, detectado)
  assert.deepEqual(cambiado, { modo: 'docker', puerto: 5200, health: '/healthz', arranque: undefined })
})

test('escribir el mismo valor detectado no lo deja fijado', () => {
  const igual = ajusteDesdeBorrador({ ...sinCambios, puerto: { estado: 'editando', valor: '5103' } }, detectado)
  assert.equal(igual.puerto, undefined)
  const vacio = ajusteDesdeBorrador({ ...sinCambios, arranque: { estado: 'editando', valor: '  ' } }, detectado)
  assert.equal(vacio.arranque, undefined)
})

test('el tooltip queda en pocas líneas cortas y avisa que hay más', () => {
  assert.equal(tooltipCorto('Línea corta\nOtra'), 'Línea corta\nOtra')
  const largo = Array.from({ length: 10 }, (_, i) => `• commit ${i}`).join('\n')
  const corto = tooltipCorto(largo).split('\n')
  assert.equal(corto.length, 6)
  assert.equal(corto[5], '…y 5 líneas más (clic para ver todo)')
  const ancho = tooltipCorto('x'.repeat(100)).split('\n')
  assert.equal(ancho[0].length, 64)
  assert.ok(ancho[0].endsWith('…'))
  assert.equal(ancho[1], '(clic para ver todo)')
})
