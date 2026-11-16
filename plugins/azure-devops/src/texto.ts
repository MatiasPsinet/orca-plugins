// Textos compartidos por las dos secciones del panel, para que digan lo mismo de la misma forma.
import { atom } from 'orca'

/**
 * La hora que usan los "hace X min". El panel la adelanta cada 30 s (src/panel.tsx), así los resúmenes
 * se mantienen al día aunque no llegue data nueva.
 */
export const ahoraAtom = atom<number>(Date.now())

/**
 * Cada cuánto hay que adelantar ahoraAtom: cada segundo mientras algo se actualizó hace menos de un
 * minuto (se muestran segundos), y si no cada 30 s.
 */
export function pasoDelReloj(ultimas: Array<number | null>, ahora: number, ultimoPaso: number): boolean {
  const muestraSegundos = ultimas.some((at) => at !== null && ahora - at < 61_000)
  return muestraSegundos || ahora - ultimoPaso >= 30_000
}

/** Al volver a verse el panel: si alguna parte nunca se trajo o es más vieja que el intervalo. */
export function necesitaActualizar(ultimas: Array<number | null>, ahora: number, intervaloMs: number): boolean {
  return ultimas.some((at) => at === null || ahora - at >= intervaloMs)
}

export const CARGANDO = 'Cargando…'
export const ERROR_CARGA = 'No se pudo cargar'

export function haceCuanto(at: number, ahora = Date.now()): string {
  const min = Math.max(0, Math.round((ahora - at) / 60_000))
  if (min < 1) return 'recién'
  if (min < 60) return `hace ${min} min`
  const horas = Math.round(min / 60)
  if (horas < 24) return `hace ${horas} h`
  const dias = Math.round(horas / 24)
  return `hace ${dias} día${dias === 1 ? '' : 's'}`
}

/** La versión corta de haceCuanto, para los resúmenes y las líneas de detalle: "12 s", "5 min", "3 h", "2 d". */
export function hace(at: number, ahora = Date.now()): string {
  const seg = Math.max(0, Math.floor((ahora - at) / 1000))
  if (seg < 60) return `${seg} s`
  const min = Math.round(seg / 60)
  if (min < 60) return `${min} min`
  const horas = Math.round(min / 60)
  if (horas < 24) return `${horas} h`
  return `${Math.round(horas / 24)} d`
}

/** "actualizado hace 2 min", o "actualizando…" mientras se vuelve a pedir. Va junto al ⟳ del panel. */
export function estadoActualizacion(actualizando: boolean, at: number | null, ahora: number): string | null {
  if (actualizando) return 'actualizando…'
  return at ? `actualizado hace ${hace(at, ahora)}` : null
}
