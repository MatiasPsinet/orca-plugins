// Panel "Azure DevOps": tus PR y el sprint en la misma pantalla, cada uno en una sección plegable.
// El ⟳ (actualiza las dos) y el 🗑 (borra el token) van en la fila del título de la primera sección,
// para no gastar una fila solo en ellos. Si falta el token (o venció), el panel muestra solo el
// formulario: el token es uno solo para las dos secciones.
import { atom, Button, IconButton, read, Row, Separator, set, Stack, Text, type OrcaNode, type PanelContext } from 'orca'
import * as prs from './prs'
import * as sprint from './sprint'
import { ahoraAtom } from './texto'
import { clearToken, TokenForm } from './token'

/** Secciones desplegadas o plegadas (las dos abiertas por defecto). */
export const prsOpenAtom = atom<boolean>('ui.prsOpen', true, { persist: 'plugin' })
export const sprintOpenAtom = atom<boolean>('ui.sprintOpen', true, { persist: 'plugin' })

/** Vuelve a pedir las dos secciones (después de guardar o borrar el token). */
async function recargar(): Promise<void> {
  await Promise.all([sprint.load(), prs.leer()])
}

async function actualizar(): Promise<void> {
  await Promise.all([sprint.load(), prs.actualizar()])
}

async function borrarToken(): Promise<void> {
  await clearToken()
  await recargar()
}

export function setup(ctx: PanelContext) {
  const dejarSprint = sprint.setup(ctx)
  const dejarPrs = prs.setup()
  // Adelanta la hora de los "hace X min" aunque no llegue data nueva.
  const reloj = setInterval(() => set(ahoraAtom, Date.now()), 30_000)
  return () => {
    clearInterval(reloj)
    dejarSprint()
    dejarPrs()
  }
}

/**
 * Una sección plegable: título (clic para plegar), botones opcionales a la derecha en la misma fila,
 * y un resumen de una línea que se ve aunque esté plegada.
 */
function Seccion(props: {
  titulo: string
  resumen: string
  abierta: boolean
  alternar: () => void
  acciones?: OrcaNode
  children?: OrcaNode
}) {
  return (
    <Stack gap="xs">
      <Row justify="between" align="center">
        <Button variant="ghost" size="sm" tooltip={props.abierta ? 'Plegar' : 'Desplegar'} onPress={props.alternar}>
          {`${props.abierta ? '▾' : '▸'} ${props.titulo}`}
        </Button>
        {props.acciones ?? null}
      </Row>
      {props.resumen ? (
        <Text size="xs" muted truncate>
          {props.resumen}
        </Text>
      ) : null}
      {props.abierta ? props.children : null}
    </Stack>
  )
}

export default function Panel() {
  const estados = [sprint.tokenState(), prs.tokenState()]

  if (estados.some((e) => e !== null)) {
    return (
      <Stack gap="sm">
        <TokenForm invalid={estados.includes('invalid')} onSaved={recargar} onCleared={recargar} />
      </Stack>
    )
  }

  const prsAbierta = read(prsOpenAtom)
  const sprintAbierta = read(sprintOpenAtom)
  return (
    <Stack gap="sm">
      <Seccion
        titulo={prs.prsTitle()}
        resumen={prs.prsSummary()}
        abierta={prsAbierta}
        alternar={() => set(prsOpenAtom, !prsAbierta)}
        acciones={
          <Row gap="none" align="center">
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
        }
      >
        <prs.PrsBody />
      </Seccion>

      <Separator />

      <Seccion
        titulo={sprint.sprintTitle()}
        resumen={sprint.sprintSummary()}
        abierta={sprintAbierta}
        alternar={() => set(sprintOpenAtom, !sprintAbierta)}
      >
        <sprint.SprintBody />
      </Seccion>
    </Stack>
  )
}
