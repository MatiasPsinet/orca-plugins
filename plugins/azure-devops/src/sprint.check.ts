// `orca plugin check` dibuja el panel una vez por escenario. El worker real llamaría a Azure, así
// que cada escenario simula `sprint.load`.
import { defineCheck } from 'orca/testing'
import type { SprintData } from './protocol'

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
    { id: 4812, title: 'Exportar reporte de ventas a Excel', type: 'User Story', state: 'Active', assignedTo: { id: 'me', name: 'Yo', email: '' }, url: 'https://dev.azure.com/psinet-ti/Psinet-core-app/_workitems/edit/4812' },
    { id: 4820, title: 'Error al guardar cliente sin RUT', type: 'Bug', state: 'New', assignedTo: null, url: 'https://dev.azure.com/psinet-ti/Psinet-core-app/_workitems/edit/4820' },
    { id: 4799, title: 'Filtro por fecha en historial', type: 'User Story', state: 'Resolved', assignedTo: { id: 'me', name: 'Yo', email: '' }, url: 'https://dev.azure.com/psinet-ti/Psinet-core-app/_workitems/edit/4799' },
    { id: 4831, title: 'Timeout en sincronización nocturna', type: 'Bug', state: 'Active', assignedTo: { id: 'ana', name: 'Ana Pérez', email: 'ana@x' }, url: 'https://dev.azure.com/psinet-ti/Psinet-core-app/_workitems/edit/4831' }
  ],
  fetchedAt: Date.now() - 120_000
}

export default defineCheck({
  conDatos: { requests: { 'sprint.load': () => ({ ok: true, value: data }) } },
  sinToken: {
    requests: {
      'sprint.load': () => {
        return { ok: false, code: 'no_token', message: 'Falta el token' }
      }
    }
  },
  tokenVencido: {
    persisted: { plugin: { 'filter.assignments': ['others'] } },
    requests: {
      'sprint.load': () => {
        return { ok: false, code: 'token_invalid', message: 'El token es inválido o venció.' }
      }
    }
  },
  errorAzure: {
    requests: {
      'sprint.load': () => {
        return { ok: false, code: 'azure_error', message: 'Azure DevOps respondió 500: servicio no disponible' }
      }
    }
  }
})
