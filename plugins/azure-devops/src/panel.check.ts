// `orca plugin check` dibuja el panel una vez por escenario. El worker real llamaría a Azure, así
// que cada escenario simula `sprint.load` y `prs.get`.
import { defineCheck } from 'orca/testing'
import type { EstadoPrs, ListaProyectos, Result, SprintData } from './protocol'

const WI = 'https://dev.azure.com/psinet-ti/Psinet-core-app/_workitems/edit'
const GIT = 'https://dev.azure.com/psinet-ti/Psinet-core-app/_git'

const data: SprintData = {
  me: { id: 'me', name: 'Yo', email: 'yo@psinet.test' },
  project: 'Psinet-core-app',
  teams: [
    { id: 'core', name: 'Psinet-core-app Team' },
    { id: 'mobile', name: 'Mobile' }
  ],
  teamId: 'core',
  iterations: [
    { id: 's23', name: 'Sprint 23', path: 'Psinet-core-app\\Sprint 23', timeFrame: 'past', startDate: null, finishDate: null },
    { id: 's24', name: 'Sprint 24', path: 'Psinet-core-app\\Sprint 24', timeFrame: 'current', startDate: null, finishDate: null }
  ],
  iterationId: 's24',
  items: [
    { id: 4812, title: 'Exportar reporte de ventas a Excel', type: 'User Story', state: 'Active', assignedTo: { id: 'me', name: 'Yo', email: '' }, url: `${WI}/4812`, modificado: Date.now() - 2 * 3_600_000, enEstadoDesde: Date.now() - 4 * 86_400_000 },
    { id: 4820, title: 'Error al guardar cliente sin RUT', type: 'Bug', state: 'New', assignedTo: null, url: `${WI}/4820`, modificado: Date.now() - 2 * 3_600_000 },
    { id: 4799, title: 'Filtro por fecha en historial', type: 'User Story', state: 'Resolved', assignedTo: { id: 'me', name: 'Yo', email: '' }, url: `${WI}/4799`, modificado: null },
    { id: 4831, title: 'Timeout en sincronización nocturna', type: 'Bug', state: 'Active', assignedTo: { id: 'ana', name: 'Ana Pérez', email: 'ana@x' }, url: `${WI}/4831`, modificado: null }
  ],
  fetchedAt: Date.now() - 120_000
}

const prs = (e: Partial<EstadoPrs> = {}): EstadoPrs => ({
  estado: 'ok',
  actualizadoEn: Date.now() - 60_000,
  error: null,
  actualizando: false,
  mios: [
    {
      id: 812,
      repo: 'Module-CRM',
      titulo: 'Exportar reporte de ventas a Excel',
      origen: 'HU-694',
      destino: 'dev',
      creado: Date.now() - 3 * 3_600_000,
      borrador: false,
      conflictos: true,
      url: `${GIT}/Module-CRM/pullrequest/812`,
      cola: [{ id: 805, titulo: 'Ajustes de clientes', autor: 'Ana Pérez', creado: Date.now() - 86_400_000, url: `${GIT}/Module-CRM/pullrequest/805` }],
      pendientes: [{ autor: 'Ana Pérez', extracto: 'Falta un test para el caso sin RUT', respuestas: 1, ultimoEn: Date.now() - 600_000 }],
      builds: [
        { nombre: 'CI-Module-CRM', estado: 'fallido', obligatorio: true, url: 'https://dev.azure.com/psinet-ti/Psinet-core-app/_build/results?buildId=4521' },
        { nombre: 'Lint', estado: 'exitoso', obligatorio: false, url: 'https://dev.azure.com/psinet-ti/Psinet-core-app/_build/results?buildId=4520' }
      ]
    },
    {
      id: 815,
      repo: 'Angular-Frontend',
      titulo: 'Filtro por fecha en historial',
      origen: 'HU-701',
      destino: 'dev',
      creado: Date.now() - 40 * 60_000,
      borrador: false,
      conflictos: false,
      url: `${GIT}/Angular-Frontend/pullrequest/815`,
      cola: [],
      pendientes: [],
      builds: [{ nombre: 'CI-Angular-Frontend', estado: 'en-curso', obligatorio: true, url: 'https://dev.azure.com/psinet-ti/Psinet-core-app/_build/results?buildId=4530' }]
    }
  ],
  ...e
})

const sprintOk = (): Result<SprintData> => ({ ok: true, value: data })

const ORG = 'https://dev.azure.com/psinet-ti'
const proyectos = (aviso: string | null = null): Result<ListaProyectos> => ({
  ok: true,
  value: {
    actual: 'Psinet-core-app',
    proyectos: aviso
      ? [{ nombre: 'Psinet-core-app', url: `${ORG}/Psinet-core-app` }]
      : [
          { nombre: 'Datos BI', url: `${ORG}/Datos%20BI` },
          { nombre: 'Integraciones', url: `${ORG}/Integraciones` },
          { nombre: 'Psinet-core-app', url: `${ORG}/Psinet-core-app` }
        ],
    aviso
  }
})

export default defineCheck({
  conDatos: { requests: { 'sprint.load': sprintOk, 'prs.get': () => prs() } },
  selectorProyecto: {
    persisted: { plugin: { 'ui.sprintOpen': false } },
    requests: { 'sprint.load': sprintOk, 'prs.get': () => prs(), 'proyectos.listar': () => proyectos() }
  },
  faltaPermisoProyectos: {
    persisted: { plugin: { 'ui.sprintOpen': false } },
    requests: {
      'sprint.load': sprintOk,
      'prs.get': () => prs(),
      'proyectos.listar': () =>
        proyectos(
          'Para cambiar de proyecto desde el panel, al token le falta el permiso Project and Team → Read. En Azure DevOps (User settings → Personal access tokens), edita el token y márcalo; editarlo no cambia su valor, así que después basta con ⟳. Mientras tanto el panel sigue con este proyecto.'
        )
    }
  },
  filtrosAbiertos: {
    persisted: { plugin: { 'ui.filtersOpen': true } },
    requests: { 'sprint.load': sprintOk, 'prs.get': () => prs() }
  },
  sinPrs: { requests: { 'sprint.load': sprintOk, 'prs.get': () => prs({ mios: [] }) } },
  seccionesPlegadas: {
    persisted: { plugin: { 'ui.sprintOpen': false, 'ui.prsOpen': false } },
    requests: { 'sprint.load': sprintOk, 'prs.get': () => prs() }
  },
  sinToken: {
    requests: {
      'sprint.load': () => ({ ok: false, code: 'no_token', message: 'Falta el token' }),
      'prs.get': () => prs({ estado: 'sin-token', mios: [] })
    }
  },
  tokenVencido: {
    persisted: { plugin: { 'filter.assignments': ['others'] } },
    requests: {
      'sprint.load': () => ({ ok: false, code: 'token_invalid', message: 'El token es inválido o venció.' }),
      'prs.get': () => prs({ estado: 'token-invalido', mios: [] })
    }
  },
  faltaPermisoCode: {
    requests: {
      'sprint.load': sprintOk,
      'prs.get': () => prs({ estado: 'error', mios: [], error: 'Al token le falta el permiso Code → Read. En Azure DevOps (User settings → Personal access tokens), edita el token y márcalo; editarlo no cambia su valor, así que después basta con ⟳.' })
    }
  },
  errorAzure: {
    requests: {
      'sprint.load': () => ({ ok: false, code: 'azure_error', message: 'Azure DevOps respondió 500: servicio no disponible' }),
      'prs.get': () => prs()
    }
  }
})
