// Sección "Mis PR" del panel (src/panel.tsx): mis pull requests activos, sus comentarios sin resolver
// y la cola de PR que van antes.
// Los consulta el worker cada 2 minutos; el panel le pide el último estado.
import {
  Button, Callout, EmptyState, Link, Row, Separator, Spinner, Stack, Text,
  atom, plugin, read, set, shell, update,
} from 'orca'
import type { Build, EstadoBuild, EstadoPrs, PrMio } from './protocol'
import './protocol'
import { CARGANDO, ERROR_CARGA, hace } from './texto'

const estado = atom<EstadoPrs | null>(null)

/** Cuándo se trajeron los PR por última vez (para el reloj del panel). */
export const ultimaActualizacion = (): number | null => read(estado)?.actualizadoEn ?? null

/** Si el worker está pidiendo los PR. */
export const cargando = (): boolean => {
  const e = read(estado)
  return !e || e.actualizando || e.estado === 'cargando'
}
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

/** Leer el estado del worker es local y barato: más seguido que el intervalo más corto (30 s). */
const INTERVALO_QUIETO_MS = 10_000
const INTERVALO_OCUPADO_MS = 2_000


/** El texto del hover de comentarios: quién, qué dijo y cuántas respuestas tiene. */
export function detalleComentarios(pr: PrMio): string {
  if (!pr.pendientes.length) return 'Nada sin resolver.'
  return pr.pendientes
    .map(h => `• ${h.autor}: ${h.extracto}${h.respuestas ? ` (${h.respuestas} ${h.respuestas === 1 ? 'respuesta' : 'respuestas'})` : ''}`)
    .join('\n')
}

export async function leer() {
  try {
    const e = await plugin.request('prs.get', {})
    set(estado, e)
    return e
  } catch {
    return null
  }
}

/**
 * Lee el estado del worker cada tanto mientras el panel se ve. Con el panel oculto no pide nada: así no
 * acumula trabajo mientras Orca está de fondo (al volver, Orca le da pocos segundos al panel para
 * responder y si no lo suspende).
 */
export function setup(visible: () => boolean = () => true) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let activo = true
  const ciclo = async () => {
    if (!visible()) {
      if (activo) timer = setTimeout(ciclo, INTERVALO_QUIETO_MS)
      return
    }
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

export async function actualizar() {
  await plugin.request('prs.actualizar', {}).catch(() => undefined)
  await leer()
}

function alternar(id: number) {
  update(desplegados, ids => (ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]))
}

/** La tercera línea de un PR: borrador, conflictos y su lugar en la cola. */
export function estadoPr(pr: PrMio): string {
  return [
    pr.borrador ? '📝 Borrador' : null,
    pr.conflictos ? '⚠️ Conflictos' : null,
    pr.cola.length
      ? `⏳ ${pr.cola.length === 1 ? '1 PR antes que el tuyo' : `${pr.cola.length} PR antes que el tuyo`}`
      : 'Primero en la cola'
  ]
    .filter(Boolean)
    .join(' · ')
}

const BUILD: Record<EstadoBuild, { icono: string; texto: string }> = {
  pendiente: { icono: '⏸️', texto: 'pendiente' },
  'en-curso': { icono: '🔄', texto: 'en curso' },
  exitoso: { icono: '✅', texto: 'exitoso' },
  fallido: { icono: '❌', texto: 'falló' },
  expirado: { icono: '⌛', texto: 'expirado, hay que volver a correrlo' },
}

/** Lo que va después del nombre del pipeline: `falló`, `en curso · opcional`… */
export function estadoBuild(b: Build): string {
  return `${BUILD[b.estado].texto}${b.obligatorio ? '' : ' · opcional'}`
}

/** Cuántos de mis PR tienen un build obligatorio fallido. */
const conBuildFallido = (mios: PrMio[]) =>
  mios.filter(pr => pr.builds?.some(b => b.estado === 'fallido' && b.obligatorio)).length

/** El build validation del PR: una línea por pipeline, con el nombre como link a su ejecución. */
function BuildsPr({ pr }: { pr: PrMio }) {
  const builds = pr.builds ?? []
  if (!builds.length && !pr.errorBuilds) return null
  return (
    <Stack gap="none" align="start">
      {builds.map((b, i) => (
        <Text key={`${i}-${b.nombre}`} size="xs" muted={b.estado === 'exitoso'} tone={b.estado === 'fallido' ? 'danger' : undefined}>
          {`${BUILD[b.estado].icono} `}
          {b.url ? <Link onPress={() => abrir(b.url!)}>{b.nombre}</Link> : b.nombre}
          {` · ${estadoBuild(b)}`}
        </Text>
      ))}
      {pr.errorBuilds ? (
        <Text size="xs" muted>
          {`⚠️ No se pudo leer el build validation: ${pr.errorBuilds}`}
        </Text>
      ) : null}
    </Stack>
  )
}

/**
 * Un PR, con la misma forma que un work item del sprint: el título completo arriba y debajo una línea
 * cuyo número es el link que lo abre.
 */
function FilaPr({ pr }: { pr: PrMio }) {
  const n = pr.pendientes.length
  const abierto = read(desplegados).includes(pr.id)
  return (
    <Stack gap="none" align="start">
      <Text size="sm" weight="medium">
        {`🔀 ${pr.titulo}`}
      </Text>
      <Text size="xs" muted>
        <Link key={String(pr.id)} onPress={() => abrir(pr.url)}>
          {`#${pr.id}`}
        </Link>
        {` · ${pr.repo} · ${pr.origen} → ${pr.destino} · ${hace(pr.creado)}`}
      </Text>
      <Row gap="xs" align="center" wrap>
        <Text size="xs" muted>
          {estadoPr(pr)}
        </Text>
        {n ? (
          <Button
            size="xs"
            variant="ghost"
            tone="warning"
            tooltip={tooltipCorto(detalleComentarios(pr), abierto ? 'clic para ocultar' : 'clic para ver todo')}
            onPress={() => alternar(pr.id)}
          >
            {`💬 ${n} sin resolver`}
          </Button>
        ) : null}
      </Row>
      <BuildsPr pr={pr} />
      {abierto && n ? (
        <Stack gap="xs" align="start">
          {pr.pendientes.map((h) => (
            <Text size="xs">
              <Text size="xs" weight="semibold">
                {h.autor}
              </Text>
              : {h.extracto}
              {h.respuestas ? (
                <Text size="xs" muted>
                  {' '}
                  · {h.respuestas} {h.respuestas === 1 ? 'respuesta' : 'respuestas'}
                </Text>
              ) : null}
            </Text>
          ))}
          <Link onPress={() => abrir(pr.url)}>Abrir el PR para responder</Link>
        </Stack>
      ) : null}
      {pr.cola.map((otro) => (
        <Text size="xs" muted>
          {'↳ '}
          <Link key={String(otro.id)} onPress={() => abrir(otro.url)}>
            {`#${otro.id}`}
          </Link>
          {` · ${otro.autor} · ${hace(otro.creado)}`}
        </Text>
      ))}
    </Stack>
  )
}

/** Si falta el token o Azure lo rechazó; null si no se sabe o está bien. */
export function tokenState(): 'missing' | 'invalid' | null {
  const e = read(estado)
  return e?.estado === 'sin-token' ? 'missing' : e?.estado === 'token-invalido' ? 'invalid' : null
}

export function prsTitle(): string {
  return 'Mis PR'
}

/** Una línea bajo el título: cuántos hay, lo que hay que mirar y hace cuánto se actualizó. */
export function prsSummary(): string {
  const e = read(estado)
  if (!e || e.estado === 'cargando') return CARGANDO
  if (e.estado === 'error') return ERROR_CARGA
  if (e.estado !== 'ok') return ''
  const comentarios = e.mios.reduce((n, pr) => n + pr.pendientes.length, 0)
  const conflictos = e.mios.filter(pr => pr.conflictos).length
  const fallidos = conBuildFallido(e.mios)
  const partes = e.mios.length === 0
    ? ['Ninguno activo']
    : [
        `${e.mios.length} ${e.mios.length === 1 ? 'activo' : 'activos'}`,
        ...(comentarios ? [`💬 ${comentarios}`] : []),
        ...(conflictos ? [`⚠️ ${conflictos} ${conflictos === 1 ? 'conflicto' : 'conflictos'}`] : []),
        ...(fallidos ? [`❌ ${fallidos} ${fallidos === 1 ? 'build fallido' : 'builds fallidos'}`] : []),
      ]
  return partes.join(' · ')
}

export function PrsBody() {
  const e = read(estado)
  if (!e || e.estado === 'cargando') return <Spinner label="Cargando tus PR…" />
  return (
    <Stack gap="md">
      {e.error ? <Callout tone="danger" icon="warning" title="No se pudieron cargar los PR">{e.error}</Callout> : null}
      {e.estado === 'ok' && e.mios.length === 0
        ? <EmptyState title="No tienes PR activos" description="Cuando subas uno aparece aquí." icon="check" />
        : (
          <Stack gap="xs">
            {e.mios.map((pr, i) => (
              <Stack key={String(pr.id)} gap="xs">
                {i > 0 ? <Separator /> : null}
                <FilaPr pr={pr} />
              </Stack>
            ))}
          </Stack>
        )}
    </Stack>
  )
}
