// Cada cuánto se vuelven a traer los PR (worker) y el sprint (panel). Lo elige el ajuste "intervalo"
// de orca-plugin.json; los valores tienen que coincidir con su `enum`.
export const INTERVALOS = {
  '30s': 30_000,
  '1m': 60_000,
  '2m': 120_000,
  '5m': 300_000,
  '10m': 600_000,
  '30m': 1_800_000
} as const

export const INTERVALO_POR_DEFECTO = '2m'

/** El intervalo en milisegundos; un valor desconocido usa el de por defecto. */
export function intervaloMs(valor: unknown): number {
  return typeof valor === 'string' && valor in INTERVALOS
    ? INTERVALOS[valor as keyof typeof INTERVALOS]
    : INTERVALOS[INTERVALO_POR_DEFECTO]
}
