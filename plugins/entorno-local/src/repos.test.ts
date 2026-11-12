import { assert, test } from 'orca/testing'
import {
  archivosDeStatus, archivosQuePisa, listaRamas, mensajeStash, normalizarRaiz, parseSnapshot, resumenErrorBd, stashDeRama,
} from './repos'

test('migrar: el comando de ef solo cuando la BD tiene pendientes', () => {
  const con = (pendientes: string[]) => parseSnapshot(estado([{
    repo: 'Module-CRM', fetchOk: true, rama: 'HU-695', bdLeida: true, migracionesPendientesEnBd: pendientes,
    comandoAplicar: 'cd C:\\Dev\\Module-CRM; dotnet ef database update --project infrastructure --startup-project presentation',
  }]), 1).filas[0].migrar
  assert.equal(con(['20261111_AddX']), 'dotnet ef database update --project infrastructure --startup-project presentation')
  assert.equal(con([]), null)
})

test('ramas: las locales más recientes y dev siempre, aunque no exista en local', () => {
  assert.deepEqual(listaRamas('HU-695\nB-191\ndev\n', true), ['HU-695', 'B-191', 'dev'])
  assert.deepEqual(listaRamas('HU-695\n', true), ['HU-695', 'dev'])
  assert.deepEqual(listaRamas('main\n', false), ['main'])
  assert.deepEqual(listaRamas('a\nb\nc\ndev', true, 2), ['a', 'b', 'dev'])
})

test('stash del plugin: se encuentra por rama y no confunde prefijos', () => {
  const lista = `stash@{0}\tOn HU-6951: ${mensajeStash('HU-6951')}\nstash@{1}\tOn HU-695: ${mensajeStash('HU-695')}\nstash@{2}\tWIP on dev: abc`
  assert.equal(stashDeRama(lista, 'HU-695'), 'stash@{1}')
  assert.equal(stashDeRama(lista, 'dev'), null)
})

test('status porcelain y archivos que git no quiere pisar', () => {
  assert.deepEqual(archivosDeStatus(' M src/a.cs\n?? nuevo.txt\nR  viejo.cs -> nuevo.cs\n'), ['src/a.cs', 'nuevo.txt', 'nuevo.cs'])
  const error = 'Command failed: git switch dev: error: Your local changes to the following files would be overwritten by checkout:\n\tsrc/a.cs\n\tsrc/b.cs\nPlease commit your changes or stash them before you switch branches.\nAborting'
  assert.deepEqual(archivosQuePisa(error), ['src/a.cs', 'src/b.cs'])
  assert.deepEqual(archivosQuePisa('fatal: invalid reference: x'), [])
})
import type { RepoRow } from './protocol'

const estado = (repos: unknown) => '﻿' + JSON.stringify({ repos })
const sinDetalle = (filas: RepoRow[]) =>
  filas.map(({ repo, rama, sinCommit, atraso, pendientesBd }) => ({ repo, rama, sinCommit, atraso, pendientesBd }))

const EF = 'dotnet ef database update --project infrastructure --startup-project presentation'
const crmEnDev = (extra: object) => estado([{
  repo: 'Module-CRM', fetchOk: true, rama: 'dev', cambiosSinCommit: 0, devLocalAtrasado: 2,
  bdLeida: true, migracionesPendientesEnBd: [], comandoAplicar: `cd C:\\Users\\usuario\\Dev\\Module-CRM; ${EF}`,
  ...extra,
}])

test('traer dev solo en dev, limpio y atrasado', () => {
  assert.deepEqual(parseSnapshot(crmEnDev({}), 1).filas[0].traerDev, {
    restore: false, npm: false, migraciones: null, configuracion: false, cambiosLocales: 0,
  })
  assert.equal(parseSnapshot(crmEnDev({ devLocalAtrasado: 0 }), 1).filas[0].traerDev, null)
  assert.equal(parseSnapshot(crmEnDev({ cambiosSinCommit: 1 }), 1).filas[0].traerDev, null)
  assert.equal(parseSnapshot(crmEnDev({ rama: 'HU-601' }), 1).filas[0].traerDev, null)
  assert.equal(parseSnapshot(crmEnDev({}), 1).filas[0].carpeta, 'Module-CRM')
})

test('el plan agrega restore, migraciones y avisa appsettings según lo que llegó', () => {
  const plan = parseSnapshot(crmEnDev({
    archivosQueRequierenAccion: [
      { tipo: 'paquetes-dotnet', archivo: 'domain/Domain.csproj' },
      { tipo: 'migracion', archivo: 'infrastructure/Migrations/20261110_AddX.cs' },
      { tipo: 'configuracion', archivo: 'presentation/appsettings.json' },
    ],
  }), 1).filas[0].traerDev
  assert.deepEqual(plan, { restore: true, npm: false, migraciones: EF, configuracion: true, cambiosLocales: 0 })
})

test('migraciones ya pendientes en la BD también se aplican al traer dev', () => {
  const plan = parseSnapshot(crmEnDev({ migracionesPendientesEnBd: ['20261101_Vieja'] }), 1).filas[0].traerDev
  assert.equal(plan?.migraciones, EF)
})

test('repo en dev al día y sin pendientes', () => {
  const s = parseSnapshot(estado([
    { repo: 'Module-CRM', fetchOk: true, rama: 'dev', cambiosSinCommit: 0, devLocalAtrasado: 0, bdLeida: true, migracionesPendientesEnBd: [] },
  ]), 1)
  assert.deepEqual(sinDetalle(s.filas), [{ repo: 'CRM', rama: 'dev', sinCommit: 0, atraso: 0, pendientesBd: 0 }])
  assert.deepEqual(s.avisos, [])
  assert.deepEqual(s.filas[0].detalle, {
    sinCommit: 'Sin cambios sin commit en dev.',
    atraso: 'dev local al día con origin/dev.',
    bd: 'BD al día: todas las migraciones aplicadas.',
  })
})

test('frontend sin BD queda en null', () => {
  const s = parseSnapshot(estado({ repo: 'Angular-Frontend', fetchOk: true, rama: 'dev', cambiosSinCommit: 2, devLocalAtrasado: 3 }), 1)
  assert.deepEqual(sinDetalle(s.filas), [{ repo: 'Front', rama: 'dev', sinCommit: 2, atraso: 3, pendientesBd: null }])
  assert.equal(s.filas[0].detalle.bd, 'Este repo no tiene base de datos.')
  assert.ok(s.filas[0].detalle.sinCommit.startsWith('2 archivos con cambios sin commit en dev:'))
  // Un estado viejo, sin la lista de archivos, no permite saber si chocan: no se ofrece traer dev.
  assert.equal(s.filas[0].traerDev, null)
})

test('con cambios locales que no tocan lo que llega se puede traer dev; si chocan, no', () => {
  const base = {
    repo: 'Api-gateway', fetchOk: true, rama: 'dev', cambiosSinCommit: 1, devLocalAtrasado: 2,
    archivosModificados: 'presentation/appsettings.Development.json',
  }
  const libre = parseSnapshot(estado([{ ...base, archivosEntrantes: ['application/Rutas.cs'] }]), 1).filas[0]
  assert.equal(libre.traerDev?.cambiosLocales, 1)
  assert.ok(libre.detalle.sinCommit.includes('al traer dev se conservan'))

  const choca = parseSnapshot(estado([{ ...base, archivosEntrantes: ['Presentation/appsettings.Development.json'] }]), 1).filas[0]
  assert.equal(choca.traerDev, null)
  assert.ok(choca.detalle.sinCommit.includes('no se puede traer dev'))
  assert.ok(choca.detalle.sinCommit.includes('• presentation/appsettings.Development.json'))
})

test('el error de dotnet ef muestra solo la causa', () => {
  const log = 'An error occurred while accessing the Microsoft.Extensions.Hosting services. Continuing without the application service provider. Error: Falta la variable WebhookSecrets__CvProcessorKey: RRHH no puede validar el procesador de CV. | Unable to create a DbContext'
  assert.equal(resumenErrorBd(log), 'dotnet ef no pudo iniciar la app: Falta la variable WebhookSecrets__CvProcessorKey: RRHH no puede validar el procesador de CV.')
  assert.equal(resumenErrorBd("Unable to create a 'DbContext' of type 'X' | otra cosa"), "dotnet ef no pudo iniciar la app: Unable to create a 'DbContext' of type 'X'")
})

test('el hover del atraso en dev lista los commits y lo que requiere acción', () => {
  const s = parseSnapshot(estado([{
    repo: 'Module-CRM', fetchOk: true, rama: 'dev', devLocalAtrasado: 1,
    commitsNuevos: 'abc1234|2026-11-10|Ana|Merged PR 1: cambio',
    archivosQueRequierenAccion: { tipo: 'migracion', archivo: 'infrastructure/Migrations/20261110_AddX.cs' },
  }]), 1)
  assert.equal(s.filas[0].detalle.atraso, [
    'dev local está 1 commit detrás de origin/dev:',
    '• Merged PR 1: cambio (Ana, 2026-11-10)',
    '',
    'Después del pull requieren acción:',
    '• migracion: 20261110_AddX.cs',
    '',
    'Se trae con: git pull --ff-only origin dev',
  ].join('\n'))
})

test('la lista de commits se corta en 8', () => {
  const commits = Array.from({ length: 10 }, (_, i) => `sha${i}|2026-11-10|Ana|cambio ${i}`)
  const s = parseSnapshot(estado([{ repo: 'Module-CRM', rama: 'dev', devLocalAtrasado: 10, commitsNuevos: commits }]), 1)
  const lineas = s.filas[0].detalle.atraso.split('\n')
  assert.ok(lineas.includes('• cambio 7 (Ana, 2026-11-10)'))
  assert.ok(!lineas.includes('• cambio 8 (Ana, 2026-11-10)'))
  assert.ok(lineas.includes('…y 2 más'))
})

test('rama de historia usa su atraso y avisa conflictos y migraciones que chocan', () => {
  const s = parseSnapshot(estado([
    {
      repo: 'Module-CRM', fetchOk: true, rama: 'HU-601', cambiosSinCommit: 1, devLocalAtrasado: 9,
      ramaAtrasadaRespectoDev: 4, ramaConConflictos: true, archivosEnConflicto: 'Op.cs',
      migracionesDeMiRama: ['a.cs'], migracionesNuevasEnDev: ['infrastructure/Migrations/b.cs'],
      bdLeida: true, migracionesPendientesEnBd: 'X',
    },
  ]), 1)
  assert.equal(s.filas[0].atraso, 4)
  assert.equal(s.filas[0].pendientesBd, 1)
  assert.deepEqual(s.avisos, [
    'CRM: la rama HU-601 chocaría con dev en Op.cs',
    'CRM: llegaron migraciones nuevas a dev; regenera la migración de HU-601 antes del PR',
    'CRM: 1 migración(es) pendiente(s) en tu BD',
  ])
  const atraso = s.filas[0].detalle.atraso
  assert.ok(atraso.startsWith('La rama HU-601 está 4 commits detrás de origin/dev.'))
  assert.ok(atraso.includes('Chocaría con dev en:\n• Op.cs'))
  assert.ok(atraso.includes('• b.cs'))
  assert.equal(s.filas[0].detalle.bd, '1 migración pendiente en tu BD:\n• X\n\nSe aplica con: dotnet ef database update')
})

test('errores de fetch y de BD aparecen como avisos', () => {
  const s = parseSnapshot(estado([{ repo: 'Module-RRHH', fetchOk: false, rama: 'dev', bdLeida: false, errorBd: 'conexión rechazada' }]), 1)
  assert.equal(s.filas[0].pendientesBd, null)
  assert.deepEqual(s.avisos, ['RRHH: no se pudo hacer fetch de origin/dev', 'RRHH: no se pudo leer el estado de la BD'])
  assert.ok(s.filas[0].detalle.atraso.startsWith('No se pudo hacer fetch'))
  assert.equal(s.filas[0].detalle.bd, 'No se pudo leer el estado de la BD.\ndotnet ef no pudo iniciar la app: conexión rechazada')
})

test('la carpeta raíz acepta comillas, espacios y barra final', () => {
  assert.equal(normalizarRaiz('"C:\\Users\\usuario\\Dev"'), 'C:\\Users\\usuario\\Dev')
  assert.equal(normalizarRaiz("  'C:/Dev/'  "), 'C:/Dev')
  assert.equal(normalizarRaiz('C:\\Dev\\'), 'C:\\Dev')
  assert.equal(normalizarRaiz(undefined), '')
})

test('un repo sin origin/dev no es un error ni ofrece traer dev', () => {
  const s = parseSnapshot(estado([{ repo: 'Module-Doc-Security-Layer', fetchOk: false, rama: 'main', cambiosSinCommit: 0, sinDev: true }]), 1)
  assert.deepEqual(s.avisos, [])
  assert.equal(s.filas[0].traerDev, null)
  assert.ok(s.filas[0].detalle.atraso.startsWith('Este repo no tiene rama dev'))
})
