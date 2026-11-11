import { assert, test } from 'orca/testing'
import { armarDiagnostico } from './diagnostico'
import type { Observacion } from './diagnostico'

const local: Observacion = {
  nombre: 'CRM',
  carpeta: 'C:\\Users\\usuario\\Dev\\Module-CRM',
  tipo: 'dotnet',
  local: 5103,
  composeRepo: { servicio: 'crm-service', puerto: 5001 },
  contenedor: null,
  localResponde: false,
  modo: 'local',
  puerto: 5103,
  url: 'http://localhost:5103/health',
  health: 'responde',
  terminal: { via: 'workspace', titulo: 'CRM · :5103' },
  repoEnOrca: true,
  workspaceRespaldo: 'el workspace «Dev»',
  procesoEnPuerto: null,
  reiniciar: 'dotnet run --project presentation',
  traerDev: null,
  porQueNoTraerDev: 'ya está al día con dev',
  fijados: [],
}

test('caso local: dice de dónde sacó el puerto, por qué es local y en qué terminal corre', () => {
  const texto = armarDiagnostico(local).join('\n')
  assert.ok(texto.startsWith('CRM: cómo lo detecté'))
  assert.ok(texto.includes('launchSettings.json (:5103) + docker-compose.yml del repo (crm-service :5001)'))
  assert.ok(texto.includes('local: no hay contenedor de este servicio'))
  assert.ok(texto.includes('«CRM · :5103», la del workspace del repo'))
  assert.ok(texto.includes('Traer dev   no disponible: ya está al día con dev'))
})

test('caso Docker con compose general y repo sin agregar en Orca', () => {
  const texto = armarDiagnostico({
    ...local,
    nombre: 'Notifications',
    carpeta: 'C:\\Users\\usuario\\git\\psinet\\Module-Notifications',
    local: null,
    composeRepo: { servicio: 'notifications-service', puerto: 5006 },
    contenedor: { servicio: 'notifications', proyecto: 'psinet', archivos: ['C:\\compose\\docker-compose.yml'], corriendo: true, puerto: 5158 },
    modo: 'docker',
    puerto: 5158,
    url: 'http://localhost:5158/health',
    health: 'no responde',
    terminal: null,
    repoEnOrca: false,
    reiniciar: "docker compose -p 'psinet' -f 'C:\\compose\\docker-compose.yml' up -d --force-recreate --no-deps notifications",
  }).join('\n')
  assert.ok(texto.includes('(sin launchSettings.json: está en el .gitignore)'))
  assert.ok(texto.includes('Docker: el contenedor "notifications" está corriendo'))
  assert.ok(texto.includes('compose: C:\\compose\\docker-compose.yml'))
  assert.ok(texto.includes('5158 (publicado por el contenedor)'))
  assert.ok(texto.includes('http://localhost:5158/health → no responde'))
  assert.ok(texto.includes('el repo no está agregado en Orca → la crearía en el workspace «Dev»'))
})

test('avisa si detendría un proceso que ocupa el puerto', () => {
  const texto = armarDiagnostico({ ...local, terminal: null, procesoEnPuerto: { pid: 41744, nombre: 'crm.api.exe' } }).join('\n')
  assert.ok(texto.includes('ya escucha crm.api.exe (pid 41744); lo detendría antes'))
})
