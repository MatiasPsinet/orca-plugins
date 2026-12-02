// Panel "Azure DevOps": tus PR y el sprint en la misma pantalla, cada uno en una sección plegable,
// con el selector de proyecto arriba (src/proyectos.tsx) si el token ve más de uno.
// La hora de actualización, el ⟳ (actualiza las dos) y el 🗑 (borra el token) van en la fila del título
// de la primera sección, para no gastar una fila solo en ellos. Si falta el token (o venció), el panel
// muestra solo el formulario: el token es uno solo para las dos secciones.
import { atom, IconButton, read, Row, Separator, set, settings, Stack, Text, type PanelContext } from 'orca'
import { intervaloMs } from './intervalo'
import { Plegable } from './plegable'
import * as proyectos from './proyectos'
import * as prs from './prs'
import * as sprint from './sprint'
import { ahoraAtom, estadoActualizacion, necesitaActualizar, pasoDelReloj } from './texto'
import { clearToken, TokenForm } from './token'

/** Secciones desplegadas o plegadas (las dos abiertas por defecto). */
export const prsOpenAtom = atom<boolean>('ui.prsOpen', true, { persist: 'plugin' })
export const sprintOpenAtom = atom<boolean>('ui.sprintOpen', true, { persist: 'plugin' })

/** Vuelve a pedir las dos secciones (después de guardar o borrar el token). */
async function recargar(): Promise<void> {
  await Promise.all([sprint.load(), prs.leer(), proyectos.cargar()])
}

/** El ⟳: también vuelve a listar los proyectos (por si se le agregó el permiso al token). */
async function actualizar(): Promise<void> {
  await Promise.all([sprint.load(), prs.actualizar(), proyectos.cargar()])
}

/**
 * Otro proyecto en el selector: el sprint vuelve al equipo por defecto y al sprint actual del nuevo,
 * y las dos secciones se piden de nuevo (Mis PR también es por proyecto).
 */
function cambiarProyecto(nombre: string): void {
  void proyectos.elegir(nombre, sprint.olvidarProyecto, async () => {
    await Promise.all([sprint.load(), prs.actualizar()])
  })
}

async function borrarToken(): Promise<void> {
  await clearToken()
  await recargar()
}

/**
 * Las dos secciones son la misma data de Azure: se actualizan juntas, con un solo temporizador según
 * el ajuste "Actualizar cada", y el panel muestra una sola hora de actualización.
 */
async function actualizarPeriodico(): Promise<void> {
  if (estadosToken().some((e) => e !== null)) return
  await Promise.all([sprint.loadSiCorresponde(), prs.cargando() ? Promise.resolve() : prs.actualizar()])
}

/** La actualización más vieja de las dos (lo que el panel muestra), o "…" si alguna está en curso. */
function ultimaActualizacion(ahora: number): string | null {
  const veces = [sprint.ultimaActualizacion(), prs.ultimaActualizacion()]
  const conocidas = veces.filter((t): t is number => t !== null)
  return estadoActualizacion(sprint.cargando() || prs.cargando(), conocidas.length ? Math.min(...conocidas) : null, ahora)
}

const estadosToken = () => [sprint.tokenState(), prs.tokenState()]

/**
 * Mientras la ventana de Orca no se ve (de fondo o minimizada), los temporizadores siguen
 * pero no hacen nada: ni piden data ni vuelven a dibujar. Chromium casi congela un panel oculto y,
 * cuando vuelve a verse, Orca le da 5 s para responder antes de suspenderlo ("El panel del plugin dejó
 * de responder"); un panel que acumuló trabajo de fondo llegaba tarde. Al volver a verse se pone al día.
 */
/**
 * Si la ventana de Orca se ve. No se usa `ctx.visible`: Orca lo calcula con la barra lateral derecha
 * abierta, así que con el panel abierto como pestaña vale false aunque se esté viendo (y el panel se
 * quedaba sin actualizar). La visibilidad del documento es la misma que Orca mira para el ping.
 */
function ventanaVisible(): boolean {
  const doc = (globalThis as { document?: { visibilityState?: string } }).document
  return doc?.visibilityState !== 'hidden'
}

export function setup(ctx: PanelContext) {
  const visible = ventanaVisible
  const dejarSprint = sprint.setup(ctx)
  const dejarPrs = prs.setup(visible)
  // Al abrir el panel, los PR también se vuelven a pedir (el sprint lo pide sprint.setup).
  void prs.actualizar()
  const dejarProyectos = proyectos.setup()
  let periodico: ReturnType<typeof setInterval> | undefined
  let msPeriodo = intervaloMs(undefined)
  let activo = true
  const programar = async () => {
    const ms = intervaloMs(await settings.get('intervalo').catch(() => undefined))
    if (!activo) return
    msPeriodo = ms
    if (periodico) clearInterval(periodico)
    periodico = setInterval(() => {
      if (visible()) void actualizarPeriodico()
    }, ms)
  }
  void programar()
  const cambios = settings.onDidChange(() => void programar())
  // Adelanta la hora de los "hace X" aunque no llegue data nueva: cada segundo mientras se muestran
  // segundos, y si no cada 30 s (cada avance vuelve a dibujar el panel).
  let ultimoPaso = Date.now()
  let seVeia = visible()
  const reloj = setInterval(() => {
    const ahora = Date.now()
    if (!visible()) {
      seVeia = false
      return
    }
    if (!seVeia) {
      // Vuelve a verse: la hora al día y, si la data es más vieja que el intervalo, se vuelve a pedir.
      seVeia = true
      ultimoPaso = ahora
      set(ahoraAtom, ahora)
      if (necesitaActualizar([sprint.ultimaActualizacion(), prs.ultimaActualizacion()], ahora, msPeriodo)) {
        void actualizarPeriodico()
      }
      return
    }
    if (!pasoDelReloj([sprint.ultimaActualizacion(), prs.ultimaActualizacion()], ahora, ultimoPaso)) return
    ultimoPaso = ahora
    set(ahoraAtom, ahora)
  }, 1_000)
  return () => {
    activo = false
    if (periodico) clearInterval(periodico)
    cambios.dispose()
    clearInterval(reloj)
    dejarSprint()
    dejarPrs()
    dejarProyectos()
  }
}

/** En la fila del título de Mis PR: cuándo se actualizaron, ⟳ (actualiza las dos) y 🗑 (borra el token). */
function Acciones() {
  return (
    <Row gap="none" align="center">
      <Text size="xs" muted>
        {ultimaActualizacion(read(ahoraAtom)) ?? ''}
      </Text>
      <IconButton
        icon="refresh"
        label="Actualizar"
        tooltip="Volver a traer los PR y el sprint"
        size="sm"
        variant="ghost"
        onPress={actualizar}
      />
      <IconButton
        icon="delete"
        label="Borrar token"
        tooltip="Borrar el token guardado"
        size="sm"
        variant="ghost"
        onPress={borrarToken}
      />
    </Row>
  )
}

export default function Panel() {
  const estados = estadosToken()

  if (estados.some((e) => e !== null)) {
    return (
      <Stack gap="sm">
        <TokenForm invalid={estados.includes('invalid')} onSaved={recargar} onCleared={recargar} />
      </Stack>
    )
  }

  return (
    <Stack gap="sm">
      <proyectos.SelectorProyecto onChange={cambiarProyecto} />

      <Plegable
        titulo={prs.prsTitle()}
        resumen={prs.prsSummary()}
        abierta={read(prsOpenAtom)}
        alternar={(abierta) => set(prsOpenAtom, abierta)}
        acciones={<Acciones />}
      >
        <prs.PrsBody />
      </Plegable>

      <Separator />

      <Plegable
        titulo={sprint.sprintTitle()}
        resumen={sprint.sprintSummary()}
        abierta={read(sprintOpenAtom)}
        alternar={(abierta) => set(sprintOpenAtom, abierta)}
      >
        <sprint.SprintBody />
      </Plegable>
    </Stack>
  )
}
