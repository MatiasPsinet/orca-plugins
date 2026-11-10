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
  const docker = compose ? servicioCompose(compose, leerEnv(await archivos.leer(carpeta, '.env'))) : null

  const tipo = angular !== null ? 'angular'
    : launch || (docker && (await archivos.existe(carpeta, 'presentation'))) ? 'dotnet'
      : null
  if (!tipo) return { ...base, tipo: null, puerto: null, local: null, docker: null, modo: null }

  const local = tipo === 'angular' ? puertoAngular(angular!) : launch ? puertoDotnet(launch) : null
  const modo = local ? 'local' : docker ? 'docker' : null
  return { ...base, tipo, local, docker, modo, puerto: modo === 'local' ? local : docker?.puerto ?? null }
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
