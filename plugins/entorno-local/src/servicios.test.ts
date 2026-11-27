import { assert, test } from 'orca/testing'
import { fijarRaiz } from './repos'
import { conModo } from './descubrir'
import type { RepoDetectado } from './protocol'
import {
  carpeta, comandoArranque, comandoMigrar, comandoTraerDev, elegirTerminalDelRepo, encadenar, enPrompt, esTerminalDelServicio, leerMarca, marcaFin,
  panelesDelLayout, servicioDe, terminalDelRepo, tituloTerminal,
  ultimoError,
} from './servicios'

fijarRaiz('C:\\Users\\usuario\\Dev\\')

const repoCrm: RepoDetectado = {
  carpeta: 'Module-CRM', nombre: 'CRM', tipo: 'dotnet', puerto: 5103, local: 5103,
  docker: { servicio: 'crm-service', puerto: 5001, proyecto: null, archivos: [] }, modo: 'local',
}
const crm = servicioDe(repoCrm)!
const crmDocker = servicioDe(conModo(repoCrm, 'docker'))!
const front = servicioDe({
  carpeta: 'Angular-Frontend', nombre: 'Front', tipo: 'angular', puerto: 4200, local: 4200, docker: null, modo: 'local',
})!

test('la carpeta raíz se normaliza y arma la ruta de cada repo', () => {
  assert.equal(carpeta(crm), 'C:\\Users\\usuario\\Dev\\Module-CRM')
})

test('un repo detectado arma su servicio según el tipo', () => {
  assert.equal(crm.url, 'http://localhost:5103/health')
  assert.equal(front.url, 'http://localhost:4200/')
  assert.equal(servicioDe({
    carpeta: 'design-system-library', nombre: 'design-system-library', tipo: null, puerto: null, local: null, docker: null, modo: null,
  }), null)
})

test('en Docker usa el puerto del compose y lo recrea sin tocar la BD', () => {
  assert.equal(crmDocker.url, 'http://localhost:5001/health')
  assert.equal(comandoArranque(crmDocker), 'docker compose up -d --force-recreate --no-deps crm-service')
  assert.equal(tituloTerminal(crmDocker), 'CRM · :5001')
})

const cadena = (...pasos: string[]) => encadenar(pasos)

test('encadenar sin && para que corra también en Windows PowerShell 5.1', () => {
  assert.equal(encadenar(['a']), 'a')
  assert.equal(encadenar(['a', 'b', 'c']), 'a; if ($LASTEXITCODE -eq 0) { b; if ($LASTEXITCODE -eq 0) { c } }')
  assert.ok(!marcaFin('x').includes('&&'))
})

test('aplicar migraciones con el servicio abajo y volver a levantarlo', () => {
  const ef = 'dotnet ef database update --project infrastructure --startup-project presentation'
  assert.equal(
    comandoMigrar(crmDocker, ef),
    cadena('docker compose stop crm-service', ef, 'docker compose up -d --build --no-deps crm-service'),
  )
  const local = comandoMigrar(servicioDe(repoCrm)!, ef)
  assert.ok(local.endsWith(`; ${cadena(ef, 'dotnet run --project presentation')}`))
  assert.ok(local.startsWith('Set-Item Env:Logging__LogLevel__'))
})

test('traer dev en Docker: baja la app solo si hay que migrar y reconstruye la imagen', () => {
  const ef = 'dotnet ef database update --project infrastructure --startup-project presentation'
  const sinNada = { restore: true, npm: false, migraciones: null, configuracion: false, cambiosLocales: 0 }
  assert.equal(comandoTraerDev(crmDocker, sinNada), cadena('git pull --ff-only origin dev', 'docker compose up -d --build --no-deps crm-service'))
  assert.equal(
    comandoTraerDev(crmDocker, { ...sinNada, migraciones: ef }),
    cadena('git pull --ff-only origin dev', 'docker compose stop crm-service', ef, 'docker compose up -d --build --no-deps crm-service'),
  )
})

test('la marca de fin no aparece en el eco del comando', () => {
  const eco = `PS C:\\Dev\\Module-CRM> docker compose up -d crm-service${marcaFin('abc')}`
  assert.equal(leerMarca([eco], 'abc'), null)
  assert.equal(leerMarca([eco, '[entorno] ok abc'], 'abc'), 'ok')
  assert.equal(leerMarca([eco, 'error x', '[entorno] error abc'], 'abc'), 'error')
  assert.equal(leerMarca(['[entorno] ok otro'], 'abc'), null)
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

test('la terminal del repo nunca es la de un agente abierto en ese workspace', () => {
  assert.equal(terminalDelRepo([
    { handle: 'agente', worktreePath: 'C:/Users/usuario/Dev/Module-CRM', agentIdentity: 'claude' },
    { handle: 'crm', worktreePath: 'C:/Users/usuario/Dev/Module-CRM' },
  ], crm), 'crm')
})

// Misma forma que `terminal list --include-visual-layouts --json`.
const layout = [{
  worktreePath: 'C:/Users/usuario/Dev/Module-CRM',
  root: {
    type: 'group',
    tabs: [
      { tabId: 'a', title: 'Claude', panes: { type: 'terminal', handle: 'agente', title: 'Claude', connected: true } },
      { tabId: 'b', title: 'CRM · :5103', panes: { type: 'split', children: [{ type: 'terminal', handle: 'guardada', title: 'pwsh.exe', connected: false }] } },
    ],
  },
}]

test('lee los paneles del layout con el título de su pestaña', () => {
  assert.deepEqual(panelesDelLayout(layout).map(p => `${p.handle}:${p.tabTitle}:${p.connected}`), ['agente:Claude:true', 'guardada:CRM · :5103:false'])
})

test('usa la pestaña guardada del repo aunque no esté viva, y nunca la del agente', () => {
  const vivas = [{ handle: 'agente', worktreePath: 'C:/Users/usuario/Dev/Module-CRM', agentIdentity: 'claude' }]
  assert.equal(elegirTerminalDelRepo(vivas, panelesDelLayout(layout), crm), 'guardada')
  assert.equal(elegirTerminalDelRepo(vivas, [], crm), null)
})

test('entre varias, prefiere la que lleva el título del servicio', () => {
  const vivas = [
    { handle: 'otra', worktreePath: 'C:/Users/usuario/Dev/Module-CRM', title: 'Terminal 2' },
    { handle: 'servicio', worktreePath: 'C:/Users/usuario/Dev/Module-CRM', title: 'CRM · :5103' },
  ]
  assert.equal(elegirTerminalDelRepo(vivas, [], crm), 'servicio')
  assert.equal(elegirTerminalDelRepo([vivas[0]], [], crm), 'otra')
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

const sinNada = { restore: false, npm: false, migraciones: null, configuracion: false, cambiosLocales: 0 }

test('traer dev encadena los pasos y deja las variables antes de la cadena', () => {
  const ef = 'dotnet ef database update --project infrastructure --startup-project presentation'
  const comando = comandoTraerDev(crm, { ...sinNada, restore: true, migraciones: ef })
  const pasos = cadena('git pull --ff-only origin dev', 'dotnet restore', ef, 'dotnet run --project presentation')
  assert.ok(comando.startsWith('Set-Item Env:'))
  assert.ok(comando.endsWith(`; ${pasos}`))
  assert.ok(!comando.includes('&&'))
})

test('traer dev en el front instala paquetes solo si cambiaron', () => {
  assert.equal(comandoTraerDev(front, sinNada), cadena('git pull --ff-only origin dev', 'npm run start'))
  assert.equal(comandoTraerDev(front, { ...sinNada, npm: true }), cadena('git pull --ff-only origin dev', 'npm install', 'npm run start'))
})

test('toma la última línea con error para explicar por qué no levantó', () => {
  assert.equal(ultimoError([
    'fail: Microsoft.EntityFrameworkCore.Migrations[1]',
    'error CS1002: ; expected',
    'PS C:\\Users\\usuario\\Dev\\Module-CRM> ',
  ]), 'error CS1002: ; expected')
  assert.equal(ultimoError(['Now listening on: http://localhost:5103']), null)
})

test('reconoce la terminal donde el dev ya levantó el servicio', () => {
  const ng = ['Application bundle generation complete.', '  ➜  Local:   http://localhost:4200/', '  ➜  press h + enter to show help']
  assert.ok(esTerminalDelServicio(ng, front))
  assert.ok(esTerminalDelServicio(['info: Microsoft.Hosting.Lifetime[14]', '      Now listening on: http://localhost:5103'], crm))
  // Libre, con el prompt en la carpeta del repo.
  assert.ok(esTerminalDelServicio(['PS C:\\Users\\usuario\\Dev\\Angular-Frontend> '], front))
})

test('no confunde la terminal de otro servicio que solo menciona el puerto', () => {
  const gateway = [
    '      Now listening on: http://0.0.0.0:5177',
    'info: Yarp.ReverseProxy[9] Proxying to http://localhost:5103/api/oportunidades',
  ]
  assert.ok(!esTerminalDelServicio(gateway, crm))
  assert.ok(!esTerminalDelServicio(['PS C:\\Users\\usuario\\Dev\\Angular-Frontend\\src> '], front))
  assert.ok(!esTerminalDelServicio(['PS C:\\Users\\usuario\\Dev> '], front))
})

test('la ruta de health y el comando fijados reemplazan los detectados', () => {
  const s = servicioDe(repoCrm, { health: '/healthz', arranque: 'dotnet watch --project presentation' })!
  assert.equal(s.url, 'http://localhost:5103/healthz')
  assert.ok(comandoArranque(s).endsWith('; dotnet watch --project presentation'))
  assert.equal(servicioDe(repoCrm, {})!.url, 'http://localhost:5103/health')
})
