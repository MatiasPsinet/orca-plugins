import type { RepoDetectado } from './protocol'

const NOMBRES_CORTOS: Record<string, string> = {
  'Angular-Frontend': 'Front',
  'Api-gateway': 'Gateway',
  'Module-Users-Authentication': 'Users',
}

/** El nombre que se muestra en el panel y en el título de su terminal. */
export const nombreCorto = (carpeta: string) => NOMBRES_CORTOS[carpeta] ?? carpeta.replace(/^Module-/, '')

const sinBom = (json: string) => json.replace(/^﻿/, '')

/**
 * El puerto http del primer perfil "Project", que es el que usa `dotnet run` sin `--launch-profile`.
 * La URL puede venir como "https://localhost:7176;http://localhost:5103" o con 0.0.0.0.
 */
export function puertoDotnet(launchSettings: string): number | null {
  try {
    const perfiles = Object.values(JSON.parse(sinBom(launchSettings)).profiles ?? {}) as { commandName?: string; applicationUrl?: string }[]
    for (const perfil of perfiles) {
      if (perfil.commandName !== 'Project' || !perfil.applicationUrl) continue
      const http = perfil.applicationUrl.split(';').find(u => u.trim().startsWith('http://'))
      const puerto = http?.match(/:(\d+)\/?\s*$/)?.[1]
      if (puerto) return Number(puerto)
    }
  } catch {
    // launchSettings con comentarios o inválido: se trata como sin puerto.
  }
  return null
}

/** `ng serve` usa el puerto de serve.options del proyecto, o 4200. */
export function puertoAngular(angularJson: string): number {
  try {
    const proyectos = Object.values(JSON.parse(sinBom(angularJson)).projects ?? {}) as { architect?: any; targets?: any }[]
    for (const p of proyectos) {
      const puerto = (p.architect ?? p.targets)?.serve?.options?.port
      if (typeof puerto === 'number') return puerto
    }
  } catch {
    // Sin puerto explícito.
  }
  return 4200
}

export type Archivos = {
  /** Contenido de un archivo relativo al repo, o null si no existe. */
  leer(repo: string, ruta: string): Promise<string | null>
  existe(repo: string, ruta: string): Promise<boolean>
}

/** Variables de un `.env` (KEY=valor, sin comillas ni comentarios). */
export function leerEnv(texto: string | null): Record<string, string> {
  const vars: Record<string, string> = {}
  for (const linea of (texto ?? '').split(/\r?\n/)) {
    const m = linea.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/)
    if (m) vars[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
  return vars
}

/**
 * El servicio de la app en un docker-compose.yml: el primero bajo `services:` que tiene `build:`
 * y publica un puerto. El puerto del host respeta `${VAR:-defecto}` con el `.env` del repo.
 */
export function servicioCompose(yaml: string, env: Record<string, string>): { servicio: string; puerto: number } | null {
  const bloques: [string, string[]][] = []
  let enServices = false
  for (const linea of sinBom(yaml).split(/\r?\n/)) {
    if (/^services:\s*$/.test(linea)) { enServices = true; continue }
    if (/^\S/.test(linea) && !linea.startsWith('#')) enServices = false
    if (!enServices) continue
    const clave = linea.match(/^  ([A-Za-z0-9_.-]+):\s*$/)
    if (clave) bloques.push([clave[1], []])
    else bloques.at(-1)?.[1].push(linea)
  }
  for (const [servicio, lineas] of bloques) {
    const texto = lineas.join('\n')
    if (!/^\s+build:/m.test(texto)) continue
    const m = texto.match(/-\s*["']?(?:\$\{(\w+):-(\d+)\}|(\d+)):\d+["']?/)
    if (!m) continue
    const puerto = Number(m[1] ? (env[m[1]] || m[2]) : m[3])
    if (puerto) return { servicio, puerto }
  }
  return null
}

/** Clasifica una carpeta de la raíz; null si no es un repo git. */
export async function detectar(carpeta: string, archivos: Archivos): Promise<RepoDetectado | null> {
  if (!(await archivos.existe(carpeta, '.git'))) return null
  const base = { carpeta, nombre: nombreCorto(carpeta) }

  // launchSettings.json suele estar en el .gitignore: no todos lo tienen, por eso Docker es la otra fuente.
  const launch = await archivos.leer(carpeta, 'presentation\\Properties\\launchSettings.json')
  const angular = await archivos.leer(carpeta, 'angular.json')
  const compose = await archivos.leer(carpeta, 'docker-compose.yml')
  const delCompose = compose ? servicioCompose(compose, leerEnv(await archivos.leer(carpeta, '.env'))) : null
  const docker = delCompose ? { ...delCompose, proyecto: null, archivos: [] } : null

  const tipo = angular !== null ? 'angular'
    : launch || (docker && (await archivos.existe(carpeta, 'presentation'))) ? 'dotnet'
      : null
  if (!tipo) return { ...base, tipo: null, puerto: null, local: null, docker: null, modo: null }

  const local = tipo === 'angular' ? puertoAngular(angular!) : launch ? puertoDotnet(launch) : null
  const modo = local ? 'local' : docker ? 'docker' : null
  return { ...base, tipo, local, docker, modo, puerto: modo === 'local' ? local : docker?.puerto ?? null }
}

/** Un contenedor de compose, corriendo o detenido, como lo reporta `docker inspect`. */
export type Contenedor = {
  servicio: string
  proyecto: string
  archivos: string[]
  corriendo: boolean
  puerto: number | null
}

/** El formato que se le pide a `docker inspect`, una línea por contenedor. */
export const FORMATO_INSPECT = [
  '{{index .Config.Labels "com.docker.compose.service"}}',
  '{{index .Config.Labels "com.docker.compose.project"}}',
  '{{index .Config.Labels "com.docker.compose.project.config_files"}}',
  '{{.State.Running}}',
  '{{json .HostConfig.PortBindings}}',
].join('|')

export function leerContenedores(salida: string): Contenedor[] {
  return salida.split(/\r?\n/).flatMap(linea => {
    const [servicio, proyecto, archivos, corriendo, puertos] = linea.split('|')
    if (!servicio || !proyecto) return []
    let puerto: number | null = null
    try {
      const bindings = Object.values(JSON.parse(puertos || '{}') ?? {}) as { HostPort?: string }[][]
      const host = bindings.flat().find(b => b?.HostPort)?.HostPort
      puerto = host ? Number(host) : null
    } catch {
      // Sin puertos publicados.
    }
    return [{ servicio, proyecto, archivos: (archivos ?? '').split(',').filter(Boolean), corriendo: corriendo === 'true', puerto }]
  })
}

const normal = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/**
 * El contenedor de la app de un repo: por nombre exacto (no "contiene", para no tomar
 * `users-module-postgres` como Users). Sirve tanto el compose del repo como uno general del equipo
 * que nombre los servicios `users`, `crm`, `frontend`…
 */
export function contenedorDeRepo(r: RepoDetectado, contenedores: Contenedor[]): Contenedor | null {
  const partes = r.carpeta.split('-')
  const base = [r.nombre, r.carpeta, r.carpeta.replace(/^Module-/, ''), partes[partes.length - 1]].map(normal)
  const nombres = new Set([...base, ...base.map(b => `${b}service`), ...(r.docker ? [normal(r.docker.servicio)] : [])])
  const candidatos = contenedores.filter(c => c.puerto !== null && nombres.has(normal(c.servicio)))
  return candidatos.find(c => c.corriendo) ?? candidatos[0] ?? null
}

/** Usa el contenedor real: su servicio, su compose y el puerto que publica. */
export function conContenedor(r: RepoDetectado, c: Contenedor): RepoDetectado {
  return { ...r, docker: { servicio: c.servicio, puerto: c.puerto!, proyecto: c.proyecto, archivos: c.archivos } }
}

/**
 * Cómo se levanta el servicio ahora. Que exista un contenedor de la app, aunque esté detenido, dice
 * que ese dev la usa en Docker; solo se toma como local si en ese momento responde en su puerto local
 * (la levantó con `dotnet run`). Sin ningún contenedor, local si se sabe su puerto.
 */
export function elegirModo(o: {
  contenedor: 'corriendo' | 'detenido' | 'ninguno'
  tieneLocal: boolean
  localResponde: boolean
}): 'local' | 'docker' {
  if (o.contenedor === 'corriendo') return 'docker'
  if (o.contenedor === 'detenido') return o.tieneLocal && o.localResponde ? 'local' : 'docker'
  return o.tieneLocal ? 'local' : 'docker'
}

/** Lo que un dev fijó a mano para un servicio; lo que no está, se sigue detectando. */
export type AjusteServicio = {
  modo?: 'local' | 'docker'
  puerto?: number
  /** Ruta que se revisa, por ejemplo /healthz. */
  health?: string
  /** Reemplaza el comando con que se levanta (local o Docker). */
  arranque?: string
}

/** El ajuste guarda un JSON por carpeta de repo; uno roto se ignora entero en vez de romper el plugin. */
export function leerAjustes(valor: unknown): Record<string, AjusteServicio> {
  if (typeof valor !== 'string' || !valor.trim()) return {}
  try {
    const datos = JSON.parse(valor)
    return datos && typeof datos === 'object' && !Array.isArray(datos) ? datos : {}
  } catch {
    return {}
  }
}

/** Quita lo vacío para que "dejar en blanco" signifique "automático". */
export function limpiarAjuste(a: AjusteServicio): AjusteServicio | null {
  const limpio: AjusteServicio = {}
  if (a.modo === 'local' || a.modo === 'docker') limpio.modo = a.modo
  if (a.puerto && Number.isInteger(a.puerto) && a.puerto > 0 && a.puerto < 65536) limpio.puerto = a.puerto
  if (a.health?.trim()) limpio.health = a.health.trim().startsWith('/') ? a.health.trim() : `/${a.health.trim()}`
  if (a.arranque?.trim()) limpio.arranque = a.arranque.trim()
  return Object.keys(limpio).length ? limpio : null
}

/** Aplica el modo y el puerto fijados sobre lo detectado; health y arranque se aplican al armar el servicio. */
export function aplicarAjuste(r: RepoDetectado, a: AjusteServicio | undefined): RepoDetectado {
  if (!a || !r.tipo) return r
  let x = r
  if (a.modo === 'local') x = conModo({ ...x, local: x.local ?? a.puerto ?? null }, 'local')
  if (a.modo === 'docker') x = conModo(x, 'docker')
  if (a.puerto) {
    x = x.modo === 'docker' && x.docker
      ? { ...x, docker: { ...x.docker, puerto: a.puerto }, puerto: a.puerto }
      : { ...x, local: a.puerto, modo: x.modo ?? 'local', puerto: a.puerto }
  }
  return x
}

/** El mismo repo con el modo cambiado, si ese modo está disponible. */
export function conModo(r: RepoDetectado, modo: 'local' | 'docker'): RepoDetectado {
  if (modo === 'docker' && r.docker) return { ...r, modo, puerto: r.docker.puerto }
  if (modo === 'local' && r.local) return { ...r, modo, puerto: r.local }
  return r
}

/**
 * Lo que se ve en el panel. `elegidos` null significa que nunca se eligió: se muestran los servicios
 * y se dejan fuera los repos que no se pueden levantar.
 */
export function visibles(detectados: RepoDetectado[], elegidos: string[] | null): RepoDetectado[] {
  return elegidos === null ? detectados.filter(r => r.tipo !== null) : detectados.filter(r => elegidos.includes(r.carpeta))
}

/** El ajuste guarda la lista separada por comas; "," es una elección vacía y "" es "nunca se eligió". */
export function leerElegidos(valor: unknown): string[] | null {
  if (typeof valor !== 'string' || valor.trim() === '') return null
  return valor.split(',').map(s => s.trim()).filter(Boolean)
}

export const guardarElegidos = (carpetas: string[]) => (carpetas.length ? carpetas.join(',') : ',')
