// Una sección plegable compacta, la misma para "Mis PR", el sprint y "Filtros".
//
// No se usa el Collapsible de Orca: deja 8 px de relleno bajo el título y otros 8 px sobre el
// contenido, y le pone al contenido una sangría fija de 24 px; el listado quedaba lejos del título.
// El chevron es el mismo (los íconos `next` y `expand` son chevron-right y chevron-down de lucide).
import { Box, Button, Row, Stack, Text, type OrcaNode } from 'orca'

export function Plegable(props: {
  titulo: string
  /** Una línea bajo el título (vacía = nada), visible aunque esté plegada. */
  resumen?: string
  abierta: boolean
  alternar: (abierta: boolean) => void
  /** Botones a la derecha, en la misma fila del título. */
  acciones?: OrcaNode
  children?: OrcaNode
}) {
  return (
    <Stack gap="none">
      <Row justify="between" align="center">
        <Button
          variant="ghost"
          size="sm"
          icon={props.abierta ? 'expand' : 'next'}
          tooltip={props.abierta ? 'Plegar' : 'Desplegar'}
          onPress={() => props.alternar(!props.abierta)}
        >
          {props.titulo}
        </Button>
        {props.acciones ?? null}
      </Row>
      {props.resumen ? (
        <Text size="xs" muted>
          {props.resumen}
        </Text>
      ) : null}
      {props.abierta ? (
        <Box paddingX="xs" paddingY="xs">
          {props.children}
        </Box>
      ) : null}
    </Stack>
  )
}
