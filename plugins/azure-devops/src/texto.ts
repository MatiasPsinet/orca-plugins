// Textos compartidos por las dos secciones del panel, para que digan lo mismo de la misma forma.
import { atom } from 'orca'

/**
 * La hora que usan los "hace X min". El panel la adelanta cada 30 s (src/panel.tsx), así los resúmenes
 * se mantienen al día aunque no llegue data nueva.
 */
export const ahoraAtom = atom<number>(Date.now())

export const CARGANDO = 'Cargando…'
export const ACTUALIZANDO = 'actualizando…'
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

/** "actualizado hace 2 min", o "actualizando…" mientras se vuelve a pedir. */
export function estadoActualizacion(actualizando: boolean, at: number | null, ahora: number): string | null {
  if (actualizando) return ACTUALIZANDO
  return at ? `actualizado ${haceCuanto(at, ahora)}` : null
}
