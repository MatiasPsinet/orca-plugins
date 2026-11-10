import { carpetaRaiz } from './repos'
import type { PlanTraerDev, RepoDetectado } from './protocol'

export type Service = {
  name: string
  repo: string
  port: number
  url: string
  /** Variables de la sesión; van antes de la cadena con && porque `;` la cortaría. */
  entorno: string | null
  run: string
}

// Mismos niveles que start-orca.ps1: Set-Item porque las claves llevan puntos.
const LOGS_SILENCIOSOS = [
  'Default Information',
  'Microsoft.AspNetCore Warning',
  'Microsoft.EntityFrameworkCore Warning',
  'Microsoft.EntityFrameworkCore.Database.Command Warning',
  'Microsoft.Extensions.Http Warning',
  'System.Net.Http.HttpClient Warning',
].map(par => `Set-Item Env:Logging__LogLevel__${par}`).join('; ')

/** Un repo detectado que se puede levantar; null si es solo repo. */
export function servicioDe(r: RepoDetectado): Service | null {
  if (!r.tipo || !r.puerto) return null
  return r.tipo === 'dotnet'
    ? {
      name: r.nombre,
      repo: r.carpeta,
      port: r.puerto,
      url: `http://localhost:${r.puerto}/health`,
      entorno: LOGS_SILENCIOSOS,
      run: 'dotnet run --project presentation',
    }
    : { name: r.nombre, repo: r.carpeta, port: r.puerto, url: `http://localhost:${r.puerto}/`, entorno: null, run: 'npm run start' }
}

const conEntorno = (s: Service, cadena: string) => (s.entorno ? `${s.entorno}; ${cadena}` : cadena)

export const comandoArranque = (s: Service) => conEntorno(s, s.run)

/** Pull, dependencias y migraciones encadenados con &&: si un paso falla, el servicio no se relanza. */
export function comandoTraerDev(s: Service, plan: PlanTraerDev): string {
  const pasos = ['git pull --ff-only origin dev']
  if (plan.restore) pasos.push('dotnet restore')
  if (plan.npm) pasos.push('npm install')
  if (plan.migraciones) pasos.push(plan.migraciones)
  pasos.push(s.run)
  return conEntorno(s, pasos.join(' && '))
}

export const tituloTerminal = (s: Service) => `${s.name} · :${s.port}`
export const carpeta = (s: Service) => `${carpetaRaiz()}\\${s.repo}`

const normalizar = (ruta: string) => ruta.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

export type TerminalListada = { handle: string; worktreePath?: string }

export function terminalDelRepo(terminales: TerminalListada[], service: Service): string | null {
  const objetivo = normalizar(carpeta(service))
  return terminales.find(t => t.worktreePath && normalizar(t.worktreePath) === objetivo)?.handle ?? null
}

/** El servicio terminó y PowerShell volvió a mostrar su prompt. */
export function enPrompt(lineas: string[]): boolean {
  const ultima = [...lineas].reverse().find(l => l.trim() !== '')
  return ultima !== undefined && /^PS [^>]*>\s*$/.test(ultima)
}

/** La última línea que parece un error, para explicar por qué no levantó. */
export function ultimoError(lineas: string[]): string | null {
  const error = [...lineas].reverse().find(l => /\b(error|fatal|fail|exception)\b/i.test(l))
  return error?.trim().slice(0, 200) ?? null
}
