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

/** Clasifica una carpeta de la raíz; null si no es un repo git. */
export async function detectar(carpeta: string, archivos: Archivos): Promise<RepoDetectado | null> {
  if (!(await archivos.existe(carpeta, '.git'))) return null
  const base = { carpeta, nombre: nombreCorto(carpeta) }

  const launch = await archivos.leer(carpeta, 'presentation\\Properties\\launchSettings.json')
  const puertoNet = launch ? puertoDotnet(launch) : null
  if (puertoNet) return { ...base, tipo: 'dotnet', puerto: puertoNet }

  const angular = await archivos.leer(carpeta, 'angular.json')
  if (angular !== null) return { ...base, tipo: 'angular', puerto: puertoAngular(angular) }

  return { ...base, tipo: null, puerto: null }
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
