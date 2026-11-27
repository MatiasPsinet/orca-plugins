import { carpetaRaiz } from './repos'
import type { PlanTraerDev, RepoDetectado } from './protocol'
import type { AjusteServicio } from './descubrir'

export type Service = {
  name: string
  repo: string
  port: number
  url: string
  /** Variables de la sesión; van antes de la cadena con && porque `;` la cortaría. */
  entorno: string | null
  run: string
  modo: 'local' | 'docker'
  /** `docker compose` con el proyecto y los archivos del contenedor, y el servicio; solo en modo Docker. */
  compose: { cli: string; servicio: string } | null
}

const comillas = (s: string) => `'${s.replace(/'/g, "''")}'`

/** `docker compose` apuntando al mismo proyecto y archivos de los que salió el contenedor. */
export function cliCompose(docker: NonNullable<RepoDetectado['docker']>): string {
  const partes = ['docker compose']
  if (docker.proyecto) partes.push(`-p ${comillas(docker.proyecto)}`)
  for (const archivo of docker.archivos) partes.push(`-f ${comillas(archivo)}`)
  return partes.join(' ')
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
/** Un repo detectado que se puede levantar; null si es solo repo. El ajuste cambia health y arranque. */
export function servicioDe(r: RepoDetectado, ajuste?: AjusteServicio): Service | null {
  if (!r.tipo || !r.puerto || !r.modo) return null
  const ruta = ajuste?.health ?? (r.tipo === 'dotnet' ? '/health' : '/')
  const base = {
    name: r.nombre,
    repo: r.carpeta,
    port: r.puerto,
    url: `http://localhost:${r.puerto}${ruta}`,
    compose: r.docker ? { cli: cliCompose(r.docker), servicio: r.docker.servicio } : null,
  }
  const servicio: Service = r.modo === 'docker' && base.compose
    // --no-deps: reiniciar la app no toca la base ni los demás contenedores del compose.
    ? { ...base, modo: 'docker', entorno: null, run: `${base.compose.cli} up -d --force-recreate --no-deps ${base.compose.servicio}` }
    : r.tipo === 'dotnet'
      ? { ...base, modo: 'local', entorno: LOGS_SILENCIOSOS, run: 'dotnet run --project presentation' }
      : { ...base, modo: 'local', entorno: null, run: 'npm run start' }
  return ajuste?.arranque ? { ...servicio, run: ajuste.arranque } : servicio
}

const conEntorno = (s: Service, cadena: string) => (s.entorno ? `${s.entorno}; ${cadena}` : cadena)

/**
 * Cada paso corre solo si el anterior terminó bien. No se usa `&&`: Windows PowerShell 5.1, la que
 * abre Windows por defecto, no lo acepta. Todos los pasos son programas (git, dotnet, docker, npm),
 * que dejan su resultado en $LASTEXITCODE.
 */
export function encadenar(pasos: string[]): string {
  return pasos.reduceRight((resto, paso) => (resto ? `${paso}; if ($LASTEXITCODE -eq 0) { ${resto} }` : paso), '')
}

export const comandoArranque = (s: Service) => conEntorno(s, s.run)

/** Pull, dependencias y migraciones encadenados: si un paso falla, el servicio no se relanza. */
export function comandoTraerDev(s: Service, plan: PlanTraerDev): string {
  if (s.modo === 'docker' && s.compose) {
    // Como se hace a mano: se baja la app, se migra desde el equipo contra la BD del contenedor y se
    // vuelve a levantar con la imagen reconstruida. Restore y npm install ocurren dentro del build.
    const { cli, servicio } = s.compose
    const pasos = ['git pull --ff-only origin dev']
    if (plan.migraciones) pasos.push(`${cli} stop ${servicio}`, plan.migraciones)
    pasos.push(`${cli} up -d --build --no-deps ${servicio}`)
    return encadenar(pasos)
  }
  const pasos = ['git pull --ff-only origin dev']
  if (plan.restore) pasos.push('dotnet restore')
  if (plan.npm) pasos.push('npm install')
  if (plan.migraciones) pasos.push(plan.migraciones)
  pasos.push(s.run)
  return conEntorno(s, encadenar(pasos))
}

/**
 * Aplicar las migraciones pendientes con el servicio abajo, para que no use la BD a medio migrar.
 * En Docker la imagen se reconstruye: si hay migraciones nuevas en el código, la app también cambió.
 */
export function comandoMigrar(s: Service, ef: string): string {
  if (s.modo === 'docker' && s.compose) {
    const { cli, servicio } = s.compose
    return encadenar([`${cli} stop ${servicio}`, ef, `${cli} up -d --build --no-deps ${servicio}`])
  }
  return conEntorno(s, encadenar([ef, s.run]))
}

/** Va antes del comando: sin esto, un $LASTEXITCODE de antes podría hacer ver como fallido lo que anduvo. */
export const INICIO_COMANDO = '$global:LASTEXITCODE = 0; '

/**
 * Lo que se agrega al final del comando para saber cómo terminó: falló si el último paso que corrió
 * dio error ($?) o si un programa terminó con código distinto de 0 (también cuando cortó la cadena).
 * El texto se arma con `+` para que el eco del comando no contenga la marca y se confunda con el resultado.
 */
export const marcaFin = (id: string) =>
  `; if ($? -and $LASTEXITCODE -eq 0) { Write-Host ('[entorno] ' + 'ok ${id}') } else { Write-Host ('[entorno] ' + 'error ${id}') }`

export function leerMarca(lineas: string[], id: string): 'ok' | 'error' | null {
  if (lineas.some(l => l.includes(`[entorno] error ${id}`))) return 'error'
  if (lineas.some(l => l.includes(`[entorno] ok ${id}`))) return 'ok'
  return null
}

export const tituloTerminal = (s: Service) => `${s.name} · :${s.port}`
export const carpeta = (s: Service) => `${carpetaRaiz()}\\${s.repo}`

const normalizar = (ruta: string) => ruta.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

export type TerminalListada = { handle: string; worktreePath?: string; agentIdentity?: string }

const escapar = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Si estas líneas son de la terminal donde corre (o corrió) el servicio: la línea con que anuncia en
 * qué puerto escucha ("Now listening on: …:5103", "Local: http://localhost:4200/") o un prompt en la
 * carpeta del repo. No sirve cualquier mención del puerto: el log del gateway nombra a los demás.
 */
export function esTerminalDelServicio(lineas: string[], service: Service): boolean {
  const anuncia = new RegExp(`(Now listening on|Local):\\s*https?://[^\\s/]+:${service.port}\\b`, 'i')
  const prompt = new RegExp(`^PS ${escapar(carpeta(service))}\\\\?>`, 'i')
  return lineas.some(l => anuncia.test(l) || prompt.test(l.trim()))
}

/** La terminal del workspace del repo; nunca la de un agente abierto ahí. */
export function terminalDelRepo(terminales: TerminalListada[], service: Service): string | null {
  const objetivo = normalizar(carpeta(service))
  return terminales.find(t => !t.agentIdentity && t.worktreePath && normalizar(t.worktreePath) === objetivo)?.handle ?? null
}

/** Un panel de terminal del layout guardado de un workspace (puede no estar conectado todavía). */
export type PanelLayout = { handle?: string; title?: string; tabTitle?: string; connected?: boolean }

/** Recorre el árbol de `--include-visual-layouts` y junta los paneles de terminal con su pestaña. */
export function panelesDelLayout(nodo: unknown, tabTitle?: string): PanelLayout[] {
  if (!nodo || typeof nodo !== 'object') return []
  if (Array.isArray(nodo)) return nodo.flatMap(n => panelesDelLayout(n, tabTitle))
  const n = nodo as Record<string, unknown>
  if (n.type === 'terminal' && typeof n.handle === 'string') {
    return [{ handle: n.handle, title: n.title as string | undefined, tabTitle, connected: n.connected as boolean | undefined }]
  }
  const propio = typeof n.title === 'string' && 'panes' in n ? n.title : tabTitle
  return Object.values(n).flatMap(v => panelesDelLayout(v, propio))
}

/**
 * De las terminales del workspace del repo, la que corre (o corrió) el servicio: primero la que lleva
 * su título («CRM · :5103»), luego cualquiera que no sea de un agente. Incluye las pestañas guardadas
 * que aún no se reconectan, para no abrir otra al lado.
 */
export function elegirTerminalDelRepo(vivas: TerminalListada[], paneles: PanelLayout[], service: Service): string | null {
  const deAgente = new Set(vivas.filter(t => t.agentIdentity).map(t => t.handle))
  const candidatos = [
    ...vivas.filter(t => !t.agentIdentity).map(t => ({ handle: t.handle, titulos: [(t as { title?: string }).title] })),
    ...paneles.filter(p => p.handle && !deAgente.has(p.handle)).map(p => ({ handle: p.handle!, titulos: [p.title, p.tabTitle] })),
  ]
  const titulo = tituloTerminal(service).toLowerCase()
  const conTitulo = candidatos.find(c => c.titulos.some(x => x?.toLowerCase().startsWith(titulo)))
  return (conTitulo ?? candidatos[0])?.handle ?? null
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
