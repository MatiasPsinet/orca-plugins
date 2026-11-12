import type { PlanTraerDev, RepoRow, RepoSnapshot } from './protocol'
import { nombreCorto } from './descubrir'

// Viene del ajuste "carpetaRaiz"; el worker la fija al activarse y cuando cambia en Settings.
let raiz = ''
/** Acepta la ruta como suele pegarse: con comillas ("Copiar como ruta" de Windows) o barra final. */
export const normalizarRaiz = (valor: unknown) =>
  typeof valor === 'string' ? valor.trim().replace(/^["']+|["']+$/g, '').trim().replace(/[\\/]+$/, '') : ''
export const fijarRaiz = (valor: unknown) => {
  raiz = normalizarRaiz(valor)
}
export const carpetaRaiz = () => raiz
export const estadoPath = () => `${raiz}\\Sync\\estado-actual.json`
export const REPORTE_RELATIVO = 'Sync/reporte.md'

type RawRepo = {
  repo: string
  fetchOk?: boolean
  rama?: string
  cambiosSinCommit?: number
  devLocalAtrasado?: number
  ramaAtrasadaRespectoDev?: number
  ramaConConflictos?: boolean
  archivosEnConflicto?: string[]
  migracionesDeMiRama?: string[]
  migracionesNuevasEnDev?: string[]
  bdLeida?: boolean
  errorBd?: string
  migracionesPendientesEnBd?: string[]
  commitsNuevos?: string[] | string | null
  archivosQueRequierenAccion?: { tipo: string; archivo: string }[] | { tipo: string; archivo: string }
  comandoAplicar?: string
  /** El repo no tiene origin/dev: no hay con qué comparar. */
  sinDev?: boolean
  archivosModificados?: string[] | string
  archivosEntrantes?: string[] | string
}

const rutaNormal = (ruta: string) => ruta.replace(/\\/g, '/').toLowerCase()

/** Archivos modificados en local que también cambian en lo que trae el pull. */
export function choques(modificados: string[], entrantes: string[]): string[] {
  const llegan = new Set(entrantes.map(rutaNormal))
  return modificados.filter(m => llegan.has(rutaNormal(m)))
}

/** Rutas de `git status --porcelain` (sin trim: los modificados sin agregar empiezan con espacio). */
export function archivosDeStatus(porcelain: string): string[] {
  return porcelain.split(/\r?\n/).filter(l => l.length > 3).map(l => l.slice(3).split(' -> ').pop()!.replace(/^"|"$/g, ''))
}

/** Las ramas locales, de la más reciente a la más vieja, y dev aunque nunca se haya creado en local. */
export function listaRamas(locales: string, hayOrigenDev: boolean, maximo = 15): string[] {
  const ramas = locales.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  const primeras = ramas.slice(0, maximo)
  if (ramas.includes('dev') && !primeras.includes('dev')) primeras.push('dev')
  if (!ramas.includes('dev') && hayOrigenDev) primeras.push('dev')
  return primeras
}

/** Mensaje del stash que deja el plugin al cambiar de rama; sirve para recuperarlo al volver. */
export const mensajeStash = (rama: string) => `entorno-local: cambios en ${rama}`

/** El stash del plugin para esa rama, de `git stash list --format=%gd%x09%s`; null si no hay. */
export function stashDeRama(lista: string, rama: string): string | null {
  for (const linea of lista.split(/\r?\n/)) {
    const [ref, asunto] = linea.split('\t')
    if (ref && asunto?.endsWith(mensajeStash(rama))) return ref
  }
  return null
}

/** Los archivos que git dice que el cambio de rama pisaría; vacío si falló por otra razón. */
export function archivosQuePisa(error: string): string[] {
  const m = error.match(/would be overwritten by checkout:([\s\S]*?)Please (commit|move)/)
  return m ? m[1].split(/\r?\n|\|/).map(l => l.trim()).filter(Boolean) : []
}

const choquesDe = (r: RawRepo) => choques(asList(r.archivosModificados), asList(r.archivosEntrantes))

// El script lo escribe como "cd <repo>; dotnet ef database update ..."; la terminal ya está en el repo.
const comandoEf = (r: RawRepo) => r.comandoAplicar?.match(/dotnet ef .*/)?.[0] ?? null

function planTraerDev(r: RawRepo, sinCommit: number): PlanTraerDev | null {
  if (r.rama !== 'dev' || (r.devLocalAtrasado ?? 0) === 0) return null
  // Con cambios locales el pull sirve si no tocan lo que llega; un estado viejo sin las listas no lo dice.
  if (sinCommit > 0 && (r.archivosModificados === undefined || choquesDe(r).length > 0)) return null
  const tipos = new Set(asList(r.archivosQueRequierenAccion).map(a => a.tipo))
  const hayMigraciones = tipos.has('migracion') || asList(r.migracionesPendientesEnBd).length > 0
  const ef = comandoEf(r)
  return {
    restore: tipos.has('paquetes-dotnet'),
    npm: tipos.has('paquetes-npm'),
    migraciones: hayMigraciones ? ef : null,
    configuracion: tipos.has('configuracion'),
    cambiosLocales: sinCommit,
  }
}

const MAX_LISTA = 8

function lista(items: string[], vineta = '• '): string[] {
  const visibles = items.slice(0, MAX_LISTA).map(i => `${vineta}${i}`)
  return items.length > MAX_LISTA ? [...visibles, `…y ${items.length - MAX_LISTA} más`] : visibles
}

const plural = (n: number, singular: string, plural: string) => `${n} ${n === 1 ? singular : plural}`

// Formato del script: "sha|fecha|autor|mensaje".
function commit(linea: string): string {
  const [, fecha, autor, ...mensaje] = linea.split('|')
  return mensaje.length ? `${mensaje.join('|')} (${autor}, ${fecha})` : linea
}

function detalleAtraso(r: RawRepo, rama: string, atraso: number): string {
  if (r.sinDev) return 'Este repo no tiene rama dev en origin: no se compara ni se puede traer dev.'
  const lineas: string[] = []
  if (r.fetchOk === false) lineas.push('No se pudo hacer fetch de origin/dev; el dato puede estar viejo.')

  if (rama === 'dev') {
    if (atraso === 0) lineas.push('dev local al día con origin/dev.')
    else {
      lineas.push(`dev local está ${plural(atraso, 'commit', 'commits')} detrás de origin/dev:`)
      lineas.push(...lista(asList(r.commitsNuevos).map(commit)))
    }
  } else {
    lineas.push(atraso === 0
      ? `La rama ${rama} está al día con origin/dev.`
      : `La rama ${rama} está ${plural(atraso, 'commit', 'commits')} detrás de origin/dev.`)
    const conflictos = asList(r.archivosEnConflicto)
    if (r.ramaConConflictos) lineas.push('', 'Chocaría con dev en:', ...lista(conflictos))
    const migracionesDev = asList(r.migracionesNuevasEnDev)
    if (migracionesDev.length && asList(r.migracionesDeMiRama).length) {
      lineas.push('', 'Llegaron migraciones a dev; regenera la de tu rama antes del PR:', ...lista(migracionesDev.map(archivo)))
    }
  }

  const accion = asList(r.archivosQueRequierenAccion)
  if (accion.length) lineas.push('', 'Después del pull requieren acción:', ...lista(accion.map(a => `${a.tipo}: ${archivo(a.archivo)}`)))
  if (atraso > 0 && rama === 'dev') lineas.push('', 'Se trae con: git pull --ff-only origin dev')
  return lineas.join('\n')
}

const archivo = (ruta: string) => ruta.split('/').pop() ?? ruta

function detalleBd(r: RawRepo): string {
  if (r.bdLeida === undefined) return 'Este repo no tiene base de datos.'
  if (!r.bdLeida) return `No se pudo leer el estado de la BD.${r.errorBd ? `\n${resumenErrorBd(r.errorBd)}` : ''}`
  const pendientes = asList(r.migracionesPendientesEnBd)
  if (pendientes.length === 0) return 'BD al día: todas las migraciones aplicadas.'
  return [
    `${plural(pendientes.length, 'migración pendiente', 'migraciones pendientes')} en tu BD:`,
    ...lista(pendientes),
    '',
    'Se aplica con: dotnet ef database update',
  ].join('\n')
}

function detalleCambios(r: RawRepo, n: number, rama: string): string {
  if (n === 0) return `Sin cambios sin commit en ${rama}.`
  const lineas = [`${plural(n, 'archivo', 'archivos')} con cambios sin commit en ${rama}:`, ...lista(asList(r.archivosModificados))]
  const chocan = choquesDe(r)
  if (chocan.length) {
    lineas.push('', 'Estos también cambian en dev, así que no se puede traer dev hasta que los commitees, guardes en stash o descartes:', ...lista(chocan))
  } else if (rama === 'dev' && (r.devLocalAtrasado ?? 0) > 0) {
    lineas.push('', 'No tocan lo que llega de dev: al traer dev se conservan.')
  }
  return lineas.join('\n')
}

/**
 * La causa de que `dotnet ef` no pudiera iniciar la app, en vez de las últimas líneas del log: suele
 * ser una variable o un secreto que la app exige al arrancar y que fuera de Docker no está.
 */
export function resumenErrorBd(error: string | undefined): string {
  if (!error) return ''
  const causa = error.match(/Error:\s*(.+?)(?:\s*\||$)/)?.[1]
    ?? error.match(/(Unable to create[^|.]*)/)?.[1]
    ?? error.split('|').map(s => s.trim()).find(Boolean)
    ?? error
  return `dotnet ef no pudo iniciar la app: ${causa.trim().slice(0, 240)}`
}


const asList =<T>(value: T[] | T | undefined | null): T[] =>
  value == null ? [] : Array.isArray(value) ? value : [value]

export function parseSnapshot(json: string, actualizadoEn: number): RepoSnapshot {
  // PowerShell puede escribir el JSON con BOM.
  const data = JSON.parse(json.replace(/^\uFEFF/, '')) as { repos: RawRepo[] | RawRepo }
  const avisos: string[] = []

  const filas: RepoRow[] = asList(data.repos).map(r => {
    const nombre = nombreCorto(r.repo)
    const rama = r.rama || '(sin rama)'
    const enHistoria = rama !== 'dev'

    // Un repo sin dev no es un error: el fetch de dev falla porque la rama no existe.
    if (r.fetchOk === false && !r.sinDev) avisos.push(`${nombre}: no se pudo hacer fetch de origin/dev`)
    if (r.ramaConConflictos) {
      const archivos = asList(r.archivosEnConflicto)
      avisos.push(`${nombre}: la rama ${rama} chocaría con dev${archivos.length ? ` en ${archivos.join(', ')}` : ''}`)
    }
    if (asList(r.migracionesDeMiRama).length && asList(r.migracionesNuevasEnDev).length) {
      avisos.push(`${nombre}: llegaron migraciones nuevas a dev; regenera la migración de ${rama} antes del PR`)
    }
    if (r.bdLeida === false) avisos.push(`${nombre}: no se pudo leer el estado de la BD`)

    const pendientes = asList(r.migracionesPendientesEnBd).length
    if (pendientes > 0) avisos.push(`${nombre}: ${pendientes} migración(es) pendiente(s) en tu BD`)

    const sinCommit = r.cambiosSinCommit ?? 0
    const atraso = enHistoria ? (r.ramaAtrasadaRespectoDev ?? 0) : (r.devLocalAtrasado ?? 0)
    return {
      repo: nombre,
      carpeta: r.repo,
      rama,
      sinCommit,
      atraso,
      pendientesBd: r.bdLeida === undefined ? null : r.bdLeida ? pendientes : null,
      detalle: {
        sinCommit: detalleCambios(r, sinCommit, rama),
        atraso: detalleAtraso(r, rama, atraso),
        bd: detalleBd(r),
      },
      traerDev: planTraerDev(r, sinCommit),
      migrar: r.bdLeida && pendientes > 0 ? comandoEf(r) : null,
    }
  })

  return { actualizadoEn, filas, avisos }
}
