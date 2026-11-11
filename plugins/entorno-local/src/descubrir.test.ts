import { assert, test } from 'orca/testing'
import {
  aplicarAjuste, conContenedor, conModo, contenedorDeRepo, detectar, elegirModo, guardarElegidos, leerAjustes, limpiarAjuste, leerContenedores, leerElegidos, leerEnv, nombreCorto,
  puertoAngular, puertoDotnet, servicioCompose, visibles,
} from './descubrir'
import { cliCompose, comandoArranque, servicioDe } from './servicios'
import type { RepoDetectado } from './protocol'

test('toma el puerto http del primer perfil Project', () => {
  const launch = JSON.stringify({
    profiles: {
      IIS: { commandName: 'IISExpress' },
      http: { commandName: 'Project', applicationUrl: 'http://0.0.0.0:5177' },
      https: { commandName: 'Project', applicationUrl: 'https://localhost:7204;http://localhost:9999' },
    },
  })
  assert.equal(puertoDotnet(launch), 5177)
  assert.equal(puertoDotnet(JSON.stringify({ profiles: { https: { commandName: 'Project', applicationUrl: 'https://localhost:7176;http://localhost:5103' } } })), 5103)
  assert.equal(puertoDotnet('no es json'), null)
})

test('angular usa el puerto de serve o 4200', () => {
  assert.equal(puertoAngular(JSON.stringify({ projects: { web: { architect: { serve: { options: { port: 4300 } } } } } })), 4300)
  assert.equal(puertoAngular(JSON.stringify({ projects: { web: { architect: { serve: {} } } } })), 4200)
})

test('nombres cortos', () => {
  assert.equal(nombreCorto('Module-Users-Authentication'), 'Users')
  assert.equal(nombreCorto('Module-CRM'), 'CRM')
  assert.equal(nombreCorto('Angular-Frontend'), 'Front')
  assert.equal(nombreCorto('design-system-library'), 'design-system-library')
})

const archivos = (por: Record<string, Record<string, string>>) => ({
  leer: async (repo: string, ruta: string) => por[repo]?.[ruta] ?? null,
  existe: async (repo: string, ruta: string) => ruta in (por[repo] ?? {}),
})

test('clasifica carpetas de la raíz', async () => {
  const fs = archivos({
    'Module-CRM': { '.git': '', 'presentation\\Properties\\launchSettings.json': JSON.stringify({ profiles: { http: { commandName: 'Project', applicationUrl: 'http://localhost:5103' } } }) },
    'Angular-Frontend': { '.git': '', 'angular.json': '{}' },
    'design-system-library': { '.git': '' },
    Sync: {},
  })
  assert.deepEqual(await detectar('Module-CRM', fs), {
    carpeta: 'Module-CRM', nombre: 'CRM', tipo: 'dotnet', puerto: 5103, local: 5103, docker: null, modo: 'local',
  })
  assert.deepEqual(await detectar('Angular-Frontend', fs), {
    carpeta: 'Angular-Frontend', nombre: 'Front', tipo: 'angular', puerto: 4200, local: 4200, docker: null, modo: 'local',
  })
  assert.deepEqual(await detectar('design-system-library', fs), {
    carpeta: 'design-system-library', nombre: 'design-system-library', tipo: null, puerto: null, local: null, docker: null, modo: null,
  })
  assert.equal(await detectar('Sync', fs), null)
})

const COMPOSE = [
  '# Servicio RRHH',
  'services:',
  '  postgres-rrhh:',
  '    image: postgres:16',
  '    ports:',
  '      - "${POSTGRES_PORT:-5437}:5432"',
  '  rrhh-service:',
  '    build:',
  '      context: .',
  '    ports:',
  '      - "${SERVICE_PORT:-5004}:5004"',
  'networks:',
  '  rrhh-net:',
].join('\n')

test('sin launchSettings.json detecta el backend por su docker-compose', async () => {
  const fs = archivos({ 'Module-RRHH': { '.git': '', 'docker-compose.yml': COMPOSE, presentation: '' } })
  assert.deepEqual(await detectar('Module-RRHH', fs), {
    carpeta: 'Module-RRHH', nombre: 'RRHH', tipo: 'dotnet', puerto: 5004, local: null,
    docker: { servicio: 'rrhh-service', puerto: 5004, proyecto: null, archivos: [] }, modo: 'docker',
  })
})

test('el compose toma el servicio con build y respeta el puerto del .env', () => {
  assert.deepEqual(servicioCompose(COMPOSE, {}), { servicio: 'rrhh-service', puerto: 5004 })
  assert.deepEqual(servicioCompose(COMPOSE, leerEnv('# local\nSERVICE_PORT=6004\n')), { servicio: 'rrhh-service', puerto: 6004 })
  assert.equal(servicioCompose('services:\n  db:\n    image: postgres\n', {}), null)
})

test('cambiar de modo usa el puerto de ese modo, si existe', () => {
  const r: RepoDetectado = {
    carpeta: 'Module-CRM', nombre: 'CRM', tipo: 'dotnet', puerto: 5103, local: 5103,
    docker: { servicio: 'crm-service', puerto: 5001, proyecto: null, archivos: [] }, modo: 'local',
  }
  assert.equal(conModo(r, 'docker').puerto, 5001)
  assert.equal(conModo(conModo(r, 'docker'), 'local').puerto, 5103)
  assert.equal(conModo({ ...r, docker: null }, 'docker').modo, 'local')
})

const repos: RepoDetectado[] = [
  { carpeta: 'Module-CRM', nombre: 'CRM', tipo: 'dotnet', puerto: 5103, local: 5103, docker: null, modo: 'local' },
  { carpeta: 'design-system-library', nombre: 'design-system-library', tipo: null, puerto: null, local: null, docker: null, modo: null },
]

test('sin elección se muestran solo los servicios; con elección, lo elegido', () => {
  assert.deepEqual(visibles(repos, null).map(r => r.carpeta), ['Module-CRM'])
  assert.deepEqual(visibles(repos, ['design-system-library']).map(r => r.carpeta), ['design-system-library'])
  assert.deepEqual(visibles(repos, []), [])
})

test('el ajuste distingue "nunca elegido" de "nada elegido"', () => {
  assert.equal(leerElegidos(''), null)
  assert.equal(leerElegidos(undefined), null)
  assert.deepEqual(leerElegidos(guardarElegidos([])), [])
  assert.deepEqual(leerElegidos(guardarElegidos(['Module-CRM', 'Api-gateway'])), ['Module-CRM', 'Api-gateway'])
})

// Como lo devuelve docker inspect con FORMATO_INSPECT: un compose general del equipo (servicios
// "notifications", "users"…, puertos de dotnet run hacia el 8080 del contenedor) y sus bases.
const INSPECT = [
  'notifications|psinet|C:/compose/docker-compose.yml|true|{"8080/tcp":[{"HostIp":"","HostPort":"5158"}]}',
  'users|psinet|C:/compose/docker-compose.yml|true|{"8080/tcp":[{"HostIp":"","HostPort":"5267"}]}',
  'users-module-postgres|psinet|C:/compose/docker-compose.yml|true|{"5432/tcp":[{"HostIp":"","HostPort":"5432"}]}',
  'rrhh|psinet|C:/compose/docker-compose.yml|false|{"8080/tcp":[{"HostIp":"","HostPort":"5104"}]}',
  'redis|psinet|C:/compose/docker-compose.yml|true|null',
].join('\n')

const enDocker = (carpeta: string, nombre: string, servicioRepo: string, puertoRepo: number): RepoDetectado => ({
  carpeta, nombre, tipo: 'dotnet', puerto: puertoRepo, local: null,
  docker: { servicio: servicioRepo, puerto: puertoRepo, proyecto: null, archivos: [] }, modo: 'docker',
})

test('lee los contenedores con su compose y su puerto publicado', () => {
  const c = leerContenedores(INSPECT)
  assert.deepEqual(c[0], { servicio: 'notifications', proyecto: 'psinet', archivos: ['C:/compose/docker-compose.yml'], corriendo: true, puerto: 5158 })
  assert.equal(c.find(x => x.servicio === 'redis')?.puerto, null)
})

test('asocia el repo con el contenedor de un compose general, sin confundirlo con su base', () => {
  const c = leerContenedores(INSPECT)
  const users = enDocker('Module-Users-Authentication', 'Users', 'users-service', 5003)
  assert.equal(contenedorDeRepo(users, c)?.servicio, 'users')
  assert.equal(contenedorDeRepo(enDocker('Module-Notifications', 'Notifications', 'notifications-service', 5006), c)?.puerto, 5158)
  assert.equal(contenedorDeRepo(enDocker('Module-CRM', 'CRM', 'crm-service', 5001), c), null)
  // Detenido igual sirve: dice de qué compose sale.
  assert.equal(contenedorDeRepo(enDocker('Module-RRHH', 'RRHH', 'rrhh-service', 5004), c)?.corriendo, false)
})

test('con el contenedor real, reinicia con ese compose y revisa su puerto', () => {
  const c = leerContenedores(INSPECT)
  const notif = conContenedor(enDocker('Module-Notifications', 'Notifications', 'notifications-service', 5006), c[0])
  const s = servicioDe(conModo(notif, 'docker'))!
  assert.equal(s.url, 'http://localhost:5158/health')
  assert.equal(cliCompose(notif.docker!), "docker compose -p 'psinet' -f 'C:/compose/docker-compose.yml'")
  assert.equal(comandoArranque(s), "docker compose -p 'psinet' -f 'C:/compose/docker-compose.yml' up -d --force-recreate --no-deps notifications")
})

test('un contenedor detenido indica Docker, salvo que el servicio ya responda en local', () => {
  const m = (contenedor: 'corriendo' | 'detenido' | 'ninguno', tieneLocal: boolean, localResponde = false) =>
    elegirModo({ contenedor, tieneLocal, localResponde })
  assert.equal(m('corriendo', true), 'docker')
  // El caso del reporte: detuvo Users en Docker y tenía launchSettings.json.
  assert.equal(m('detenido', true), 'docker')
  assert.equal(m('detenido', true, true), 'local')
  assert.equal(m('detenido', false), 'docker')
  assert.equal(m('ninguno', true), 'local')
  assert.equal(m('ninguno', false), 'docker')
})

test('los ajustes guardados se leen sin romper el plugin si están mal', () => {
  assert.deepEqual(leerAjustes(''), {})
  assert.deepEqual(leerAjustes('{roto'), {})
  assert.deepEqual(leerAjustes('[1]'), {})
  assert.deepEqual(leerAjustes('{"Module-CRM":{"puerto":5200}}'), { 'Module-CRM': { puerto: 5200 } })
})

test('limpiar deja solo lo que se escribió y normaliza la ruta de health', () => {
  assert.equal(limpiarAjuste({ health: '  ', arranque: '' }), null)
  assert.deepEqual(limpiarAjuste({ modo: 'docker', puerto: 5158, health: 'healthz', arranque: ' npm run dev ' }), {
    modo: 'docker', puerto: 5158, health: '/healthz', arranque: 'npm run dev',
  })
  assert.equal(limpiarAjuste({ puerto: 70000 }), null)
})

test('el modo y el puerto fijados se aplican sobre lo detectado', () => {
  const r: RepoDetectado = {
    carpeta: 'Module-CRM', nombre: 'CRM', tipo: 'dotnet', puerto: 5103, local: 5103,
    docker: { servicio: 'crm', puerto: 5001, proyecto: 'psinet', archivos: [] }, modo: 'local',
  }
  assert.equal(aplicarAjuste(r, { modo: 'docker' }).puerto, 5001)
  assert.equal(aplicarAjuste(r, { modo: 'docker', puerto: 6001 }).docker?.puerto, 6001)
  assert.equal(aplicarAjuste(r, { puerto: 5200 }).puerto, 5200)
  // Local sin launchSettings: el puerto fijado es el que hace posible el modo local.
  const soloDocker = { ...r, local: null, modo: 'docker' as const, puerto: 5001 }
  const forzado = aplicarAjuste(soloDocker, { modo: 'local', puerto: 5103 })
  assert.equal(forzado.modo, 'local')
  assert.equal(forzado.puerto, 5103)
  assert.equal(aplicarAjuste(r, undefined), r)
})
