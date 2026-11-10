import { assert, test } from 'orca/testing'
import { fijarRaiz } from './repos'
import {
  carpeta, comandoArranque, comandoTraerDev, enPrompt, servicioDe, terminalDelRepo, tituloTerminal, ultimoError,
} from './servicios'

fijarRaiz('C:\\Users\\usuario\\Dev\\')

const crm = servicioDe({ carpeta: 'Module-CRM', nombre: 'CRM', tipo: 'dotnet', puerto: 5103 })!
const front = servicioDe({ carpeta: 'Angular-Frontend', nombre: 'Front', tipo: 'angular', puerto: 4200 })!

test('la carpeta raíz se normaliza y arma la ruta de cada repo', () => {
  assert.equal(carpeta(crm), 'C:\\Users\\usuario\\Dev\\Module-CRM')
})

test('un repo detectado arma su servicio según el tipo', () => {
  assert.equal(crm.url, 'http://localhost:5103/health')
  assert.equal(front.url, 'http://localhost:4200/')
  assert.equal(servicioDe({ carpeta: 'design-system-library', nombre: 'design-system-library', tipo: null, puerto: null }), null)
})

test('ubica la terminal del repo aunque cambien barras y mayúsculas', () => {
  const handle = terminalDelRepo([
    { handle: 'chat', worktreePath: '' },
    { handle: 'rrhh', worktreePath: 'C:/Users/usuario/Dev/Module-RRHH' },
    { handle: 'crm', worktreePath: 'c:/users/usuario/dev/module-crm/' },
  ], crm)
  assert.equal(handle, 'crm')
})

test('sin terminal en el repo devuelve null', () => {
  assert.equal(terminalDelRepo([{ handle: 'chat', worktreePath: 'C:\\Users\\usuario\\Dev' }], crm), null)
})

test('detecta el prompt de PowerShell al final', () => {
  assert.ok(enPrompt(['info: Application is shutting down...', 'PS C:\\Users\\usuario\\Dev\\Module-CRM> ', '']))
})

test('un servicio corriendo no es prompt', () => {
  assert.ok(!enPrompt(['info: Microsoft.Hosting.Lifetime[0]', '      Now listening on: http://localhost:5103']))
  assert.ok(!enPrompt([]))
})

test('backends arrancan con logs silenciosos y el front con npm', () => {
  assert.ok(comandoArranque(crm).endsWith('; dotnet run --project presentation'))
  assert.ok(comandoArranque(crm).includes('Set-Item Env:Logging__LogLevel__Microsoft.AspNetCore Warning'))
  assert.equal(comandoArranque(front), 'npm run start')
  assert.equal(tituloTerminal(crm), 'CRM · :5103')
})

const sinNada = { restore: false, npm: false, migraciones: null, configuracion: false }

test('traer dev encadena con && y deja las variables antes de la cadena', () => {
  const ef = 'dotnet ef database update --project infrastructure --startup-project presentation'
  const comando = comandoTraerDev(crm, { ...sinNada, restore: true, migraciones: ef })
  const [variables, cadena] = [comando.slice(0, comando.lastIndexOf('; ')), comando.slice(comando.lastIndexOf('; ') + 2)]
  assert.ok(variables.startsWith('Set-Item Env:'))
  assert.ok(!cadena.includes(';'))
  assert.equal(cadena, `git pull --ff-only origin dev && dotnet restore && ${ef} && dotnet run --project presentation`)
})

test('traer dev en el front instala paquetes solo si cambiaron', () => {
  assert.equal(comandoTraerDev(front, sinNada), 'git pull --ff-only origin dev && npm run start')
  assert.equal(comandoTraerDev(front, { ...sinNada, npm: true }), 'git pull --ff-only origin dev && npm install && npm run start')
})

test('toma la última línea con error para explicar por qué no levantó', () => {
  assert.equal(ultimoError([
    'fail: Microsoft.EntityFrameworkCore.Migrations[1]',
    'error CS1002: ; expected',
    'PS C:\\Users\\usuario\\Dev\\Module-CRM> ',
  ]), 'error CS1002: ; expected')
  assert.equal(ultimoError(['Now listening on: http://localhost:5103']), null)
})
