import type { ErrorServicio } from './protocol'

export const MAX_ERRORES = 20
export const MAX_LINEAS = 60

// .NET: "fail: Categoria[id]" o "crit: …", con el mensaje y la traza indentados debajo.
const LOG_DOTNET = /^(fail|crit): (.+)$/
const SIN_MANEJAR = /^Unhandled exception\.\s*(.*)$/
// dotnet build: "ruta(10,5): error CS0246: mensaje [proyecto.csproj]"
const COMPILACION = /: error ([A-Z]+\d+): (.+?)(\s+\[[^\]]+\])?$/
// ng serve con esbuild.
const ANGULAR = /^\s*✘ \[ERROR\] (.+)$/
const ANGULAR_OK = /Application bundle generation complete|Compiled successfully/
// dotnet run al empezar: lo anterior era de otro proceso.
const ARRANQUE = /^(Usando la configuración de inicio|Using launch settings from|Compilando\.\.\.|Building\.\.\.)/
const EXCEPCION = /^([\w.]+(Exception|Error))\b/

type Bloque = { id: number; categoria: string; lineas: string[]; mensajeInicial: string | null; hora: number }

/** Lo que va saliendo en la terminal de un servicio, convertido en la lista de sus errores recientes. */
export class LectorErrores {
  /** Los ya cerrados, el más nuevo primero. */
  private cerrados: ErrorServicio[] = []
  /** El último bloque, que puede seguir recibiendo traza en la próxima lectura. */
  private abierto: Bloque | null = null
  private siguienteId = 1

  agregar(lineas: string[], ahora = Date.now()): void {
    for (const linea of lineas) this.linea(linea, ahora)
  }

  limpiar(): void {
    this.cerrados = []
    this.abierto = null
  }

  get errores(): ErrorServicio[] {
    const lista = this.abierto ? [aError(this.abierto, 1), ...this.cerrados] : this.cerrados
    return lista.slice(0, MAX_ERRORES)
  }

  get total(): number {
    return this.errores.reduce((n, e) => n + e.veces, 0)
  }

  /** Cambia con cada error nuevo o repetido; el panel lo usa para saber si volver a pedir la lista. */
  get firma(): string {
    const e = this.errores[0]
    return e ? `${e.id}:${e.veces}:${this.total}` : ''
  }

  private linea(linea: string, ahora: number) {
    if (ARRANQUE.test(linea)) return this.limpiar()
    if (ANGULAR_OK.test(linea)) {
      this.cerrar()
      this.cerrados = this.cerrados.filter(e => e.categoria !== 'Angular')
      return
    }
    const dotnet = LOG_DOTNET.exec(linea)
    if (dotnet) return this.abrir(dotnet[2].trim(), linea, null, ahora)
    const sinManejar = SIN_MANEJAR.exec(linea)
    if (sinManejar) return this.abrir('Excepción sin manejar', linea, sinManejar[1] || null, ahora)
    const angular = ANGULAR.exec(linea)
    if (angular) return this.abrir('Angular', linea, angular[1].trim(), ahora)
    const compilacion = COMPILACION.exec(linea)
    if (compilacion) {
      this.abrir('Compilación', linea, `${compilacion[1]}: ${compilacion[2]}`, ahora)
      return this.cerrar()
    }
    if (!this.abierto) return
    // La traza va indentada; Angular deja líneas en blanco entre el error y su ubicación.
    if (linea.trim() === '' || /^\s/.test(linea)) {
      const lineas = this.abierto.lineas
      if (lineas.length < MAX_LINEAS) lineas.push(linea)
      else if (lineas.length === MAX_LINEAS) lineas.push('      …')
      return
    }
    this.cerrar()
  }

  private abrir(categoria: string, linea: string, mensajeInicial: string | null, ahora: number) {
    this.cerrar()
    this.abierto = { id: this.siguienteId++, categoria, lineas: [linea], mensajeInicial, hora: ahora }
  }

  /** Si ya estaba el mismo error (misma categoría y mensaje), suma una vez más y sube al principio. */
  private cerrar() {
    const b = this.abierto
    if (!b) return
    this.abierto = null
    const nuevo = aError(b, 1)
    const igual = this.cerrados.find(e => e.categoria === nuevo.categoria && e.mensaje === nuevo.mensaje)
    if (igual) {
      this.cerrados = this.cerrados.filter(e => e !== igual)
      nuevo.id = igual.id
      nuevo.veces = igual.veces + 1
    }
    this.cerrados = [nuevo, ...this.cerrados].slice(0, MAX_ERRORES)
  }
}

function aError(b: Bloque, veces: number): ErrorServicio {
  const lineas = [...b.lineas]
  while (lineas.length > 1 && lineas[lineas.length - 1].trim() === '') lineas.pop()
  return { id: b.id, categoria: b.categoria, mensaje: mensajeDe(lineas, b.mensajeInicial), texto: lineas.join('\n'), hora: b.hora, veces }
}

// "2026-11-17T13:05:01.123456789Z línea", con nueve decimales fijos: compararlas como texto respeta el orden.
const CON_HORA = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d+Z) ?(.*)$/
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g

/**
 * Lo de `docker logs --timestamps` posterior a `desde`, en orden. stdout y stderr llegan por separado y
 * se intercalan por hora; `desde` es la hora de la última línea ya leída (null la primera vez).
 */
export function lineasDocker(stdout: string, stderr: string, desde: string | null): { lineas: string[]; hasta: string | null } {
  const filas = `${stdout}\n${stderr}`.split(/\r?\n/).flatMap(l => {
    const m = CON_HORA.exec(l)
    return m && (desde === null || m[1] > desde) ? [{ hora: m[1], linea: m[2].replace(ANSI, '') }] : []
  })
  filas.sort((a, b) => (a.hora < b.hora ? -1 : a.hora > b.hora ? 1 : 0))
  return { lineas: filas.map(f => f.linea), hasta: filas.length ? filas[filas.length - 1].hora : desde }
}

/** La línea que explica el error: la de la excepción si hay, si no la primera del mensaje. */
export function mensajeDe(lineas: string[], mensajeInicial: string | null = null): string {
  if (mensajeInicial) return mensajeInicial.slice(0, 300)
  const cuerpo = lineas.slice(1).map(l => l.trim()).filter(l => l && !l.startsWith('at ') && !l.startsWith('---'))
  const excepcion = cuerpo.find(l => EXCEPCION.test(l))
  return (excepcion ?? cuerpo[0] ?? lineas[0]).slice(0, 300)
}
