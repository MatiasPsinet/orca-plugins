// Panel "PRs": mis pull requests activos, sus comentarios sin resolver y la cola de PR de otros.
// Los consulta el worker cada 2 minutos; el panel le pide el último estado.
import {
  Badge, Button, Callout, EmptyState, IconButton, Link, Row, Separator, Spinner, Stack, Text,
  atom, plugin, read, set, shell, update,
} from 'orca'
import type { EstadoPrs, PrMio } from './protocol'
import './protocol'
import { clearToken, TokenForm } from './token'

const estado = atom<EstadoPrs | null>(null)
/** PR con los comentarios desplegados en el panel. */
const desplegados = atom<number[]>([])

const MAX_LINEAS = 6
const MAX_ANCHO = 64

/**
 * Los tooltips de Orca crecen con el texto (no se les puede fijar ancho) y uno largo tapaba media
 * pantalla: se recorta a pocas líneas cortas y el resto se ve con un clic.
 */
export function tooltipCorto(texto: string, pista = 'clic para ver todo'): string {
  const lineas = texto.split('\n').filter((l, i, todas) => l.trim() || (i > 0 && todas[i - 1].trim()))
  const corta = (l: string) => (l.length > MAX_ANCHO ? `${l.slice(0, MAX_ANCHO - 1)}…` : l)
  const recortadas = lineas.some(l => l.length > MAX_ANCHO)
  if (lineas.length <= MAX_LINEAS) return recortadas ? [...lineas.map(corta), `(${pista})`].join('\n') : lineas.join('\n')
  const visibles = lineas.slice(0, MAX_LINEAS - 1).map(corta)
  return [...visibles, `…y ${lineas.length - visibles.length} líneas más (${pista})`].join('\n')
}

const INTERVALO_QUIETO_MS = 30_000
const INTERVALO_OCUPADO_MS = 2_000

export function haceCuanto(at: number, ahora = Date.now()): string {
  const min = Math.max(0, Math.round((ahora - at) / 60_000))
  if (min < 1) return 'recién'
  if (min < 60) return `hace ${min} min`
  const horas = Math.round(min / 60)
  if (horas < 24) return `hace ${horas} h`
  const dias = Math.round(horas / 24)
  return `hace ${dias} día${dias === 1 ? '' : 's'}`
}

/** El texto del hover de comentarios: quién, qué dijo y cuántas respuestas tiene. */
export function detalleComentarios(pr: PrMio): string {
  if (!pr.pendientes.length) return 'Sin comentarios pendientes.'
  return pr.pendientes
    .map(h => `• ${h.autor}: ${h.extracto}${h.respuestas ? ` (${h.respuestas} ${h.respuestas === 1 ? 'respuesta' : 'respuestas'})` : ''}`)
    .join('\n')
}

async function leer() {
  try {
    const e = await plugin.request('prs.get', {})
    set(estado, e)
    return e
  } catch {
    return null
  }
}

export function setup() {
  let timer: ReturnType<typeof setTimeout> | undefined
  let activo = true
  const ciclo = async () => {
    const e = await leer()
    if (activo) timer = setTimeout(ciclo, !e || e.actualizando || e.estado === 'cargando' ? INTERVALO_OCUPADO_MS : INTERVALO_QUIETO_MS)
  }
  void ciclo()
  return () => {
    activo = false
    if (timer) clearTimeout(timer)
  }
}

/** Abre el PR en el navegador; el press del Link cuenta como clic real para Orca. */
const abrir = (url: string) => void shell.openExternal(url).catch(() => undefined)

async function actualizar() {
  await plugin.request('prs.actualizar', {}).catch(() => undefined)
  await leer()
}

async function olvidarToken() {
  await clearToken()
  await leer()
}

function alternar(id: number) {
  update(desplegados, ids => (ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]))
}

function FilaPr({ pr }: { pr: PrMio }) {
  const n = pr.pendientes.length
  const abierto = read(desplegados).includes(pr.id)
  return (
    <Stack gap="xs">
      <Row gap="xs" align="center" wrap>
        <Text size="sm" weight="semibold">#{pr.id}</Text>
        <Text size="sm" muted>{pr.repo}</Text>
        {pr.borrador ? <Badge tone="neutral">Borrador</Badge> : null}
        {pr.conflictos ? <Badge tone="danger">Conflictos</Badge> : null}
      </Row>
      <Link onPress={() => abrir(pr.url)}>{pr.titulo}</Link>
      <Text size="xs" muted truncate>{pr.origen} → {pr.destino} · {haceCuanto(pr.creado)}</Text>
      <Row gap="xs" align="center" wrap>
        <Button size="xs" variant="ghost" tone={n ? 'warning' : 'neutral'} disabled={!n}
          tooltip={n ? tooltipCorto(detalleComentarios(pr), abierto ? 'clic para ocultar' : 'clic para ver todo') : undefined}
          onPress={() => alternar(pr.id)}>
          {n ? `💬 ${n} sin resolver` : '💬 Sin pendientes'}
        </Button>
        {pr.cola.length
          ? <Text size="xs" muted>⏳ {pr.cola.length === 1 ? '1 PR antes que el tuyo' : `${pr.cola.length} PR antes que el tuyo`}</Text>
          : <Text size="xs" muted>Primero en la cola</Text>}
      </Row>
      {abierto && n ? (
        <Stack gap="xs">
          {pr.pendientes.map(h => (
            <Text size="xs">
              <Text size="xs" weight="semibold">{h.autor}</Text>: {h.extracto}
              {h.respuestas ? <Text size="xs" muted> · {h.respuestas} {h.respuestas === 1 ? 'respuesta' : 'respuestas'}</Text> : null}
            </Text>
          ))}
          <Link onPress={() => abrir(pr.url)}>Abrir el PR para responder</Link>
        </Stack>
      ) : null}
      {pr.cola.map(otro => (
        <Row gap="xs" align="center">
          <Text size="xs" muted>·</Text>
          <Link onPress={() => abrir(otro.url)}>
            #{otro.id} {otro.autor}, {haceCuanto(otro.creado)}
          </Link>
        </Row>
      ))}
    </Stack>
  )
}

export default function Panel() {
  const e = read(estado)
  if (!e || e.estado === 'cargando') return <Spinner label="Consultando tus PR" />

  if (e.estado === 'sin-token' || e.estado === 'token-invalido') {
    return <TokenForm invalid={e.estado === 'token-invalido'} onSaved={leer} onCleared={leer} />
  }

  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Text size="sm" muted>{e.actualizadoEn ? `Mis PR · ${haceCuanto(e.actualizadoEn)}` : 'Mis PR'}</Text>
        <Row gap="none" align="center">
          <Button icon="refresh" size="xs" variant="outline" disabled={e.actualizando} onPress={actualizar}>
            {e.actualizando ? 'Actualizando…' : 'Actualizar'}
          </Button>
          <IconButton icon="delete" label="Borrar token" tooltip="Borrar el token guardado (de los dos paneles)"
            size="sm" variant="ghost" onPress={olvidarToken} />
        </Row>
      </Row>

      {e.error ? <Callout tone="danger">{e.error}</Callout> : null}

      {e.estado === 'ok' && e.mios.length === 0
        ? <EmptyState title="No tienes PR activos" description="Cuando subas uno aparece aquí." icon="check" />
        : (
          <Stack gap="md">
            {e.mios.map((pr, i) => (
              <Stack gap="md">
                {i > 0 ? <Separator /> : null}
                <FilaPr pr={pr} />
              </Stack>
            ))}
          </Stack>
        )}
    </Stack>
  )
}
