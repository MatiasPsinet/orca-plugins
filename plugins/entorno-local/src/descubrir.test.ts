import { assert, test } from 'orca/testing'
import {
  conModo, detectar, guardarElegidos, leerElegidos, leerEnv, nombreCorto, puertoAngular, puertoDotnet, servicioCompose, visibles,
} from './descubrir'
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
    docker: { servicio: 'rrhh-service', puerto: 5004 }, modo: 'docker',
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
    docker: { servicio: 'crm-service', puerto: 5001 }, modo: 'local',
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
