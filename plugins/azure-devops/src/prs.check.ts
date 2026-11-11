// `orca plugin check` dibuja el panel PRs una vez por escenario, con el worker simulado.
import { defineCheck } from 'orca/testing'
import type { EstadoPrs } from './protocol'

const BASE = 'https://dev.azure.com/psinet-ti/Psinet-core-app/_git'

const conPrs: EstadoPrs = {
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
      url: `${BASE}/Module-CRM/pullrequest/812`,
      cola: [{ id: 805, titulo: 'Ajustes de clientes', autor: 'Ana Pérez', creado: Date.now() - 86_400_000, url: `${BASE}/Module-CRM/pullrequest/805` }],
      pendientes: [{ autor: 'Ana Pérez', extracto: 'Falta un test para el caso sin RUT', respuestas: 1, ultimoEn: Date.now() - 600_000 }]
    }
  ]
}

const estado = (e: Partial<EstadoPrs>): EstadoPrs => ({ estado: 'ok', mios: [], actualizadoEn: null, error: null, actualizando: false, ...e })

export default defineCheck({
  conPrs: { requests: { 'prs.get': () => conPrs } },
  sinPrs: { requests: { 'prs.get': () => estado({ actualizadoEn: Date.now() }) } },
  sinToken: { requests: { 'prs.get': () => estado({ estado: 'sin-token' }) } },
  tokenVencido: { requests: { 'prs.get': () => estado({ estado: 'token-invalido' }) } },
  faltaPermiso: {
    requests: {
      'prs.get': () => estado({ estado: 'error', error: 'El token no tiene permiso Code → Read. Crea uno con Work Items → Read y Code → Read y pégalo con 🗑 → Guardar token.' })
    }
  }
})
