import {
  Badge, Button, Callout, Checkbox, CodeView, Collapsible, EmptyState, IconButton, Input, Progress, Row, Select, Separator,
  Spinner, Stack, Text,
  atom, plugin, read, set, update,
} from 'orca'
import type {
  AjusteServicio, Aviso, Configuracion, ErrorServicio, EstadoAjuste, EstadoServicios, PlanTraerDev, RamasRepo, RepoDetectado, RepoRow, RepoSnapshot, Trabajo,
} from './protocol'
import './protocol'

const snapshot = atom<RepoSnapshot | null>(null)
const cargando = atom(true)
const error = atom<string | null>(null)
/** Todo lo que el worker está haciendo sale de aquí; el panel no lleva estado propio de los trabajos. */
const estado = atom<EstadoServicios>({
  resultados: [],
  totalServicios: -1,
  carpetaRaiz: '',
  problemaRaiz: null,
  trabajos: [],
  lote: null,
  actualizandoRepos: false,
  revisandoRepos: [],
  errores: {},
  versionRepos: 0,
  avisoServicios: null,
  avisoRepos: null,
})
/** Lo que el worker rechazó al presionar un botón (ocupado, sin carpeta raíz…). */
const rechazo = atom<string | null>(null)

/** Vista "Elegir repos": lo detectado en la raíz y lo marcado mientras no se guarda. */
const config = atom<Configuracion | null>(null)
const borrador = atom<string[]>([])
const guardandoConfig = atom(false)

/**
 * Cada valor de «Configurar»: se usa el detectado, está fijado a mano, o se está escribiendo. `valor`
 * es el texto tal cual (el fijado o el que se escribe); en «detectado» no se usa.
 */
type Campo = { estado: 'detectado' | 'fijado' | 'editando'; valor: string }
type ClaveCampo = 'puerto' | 'health' | 'arranque'
type Borrador = { modo: 'auto' | 'local' | 'docker' } & Record<ClaveCampo, Campo>
const configServicio = atom<{ name: string; estado: EstadoAjuste; borrador: Borrador; guardando: boolean } | null>(null)

const campoDe = (fijado: string | number | undefined): Campo =>
  fijado !== undefined && fijado !== '' ? { estado: 'fijado', valor: String(fijado) } : { estado: 'detectado', valor: '' }

/**
 * Lo que se guarda: solo los valores fijados o escritos que difieren de lo detectado. Escribir el mismo
 * valor que se detecta no lo deja fijado, así sigue al detectado si cambia después.
 */
export function ajusteDesdeBorrador(b: Borrador, d: EstadoAjuste['detectado']): AjusteServicio {
  const valor = (clave: ClaveCampo) => {
    const campo = b[clave]
    const texto = campo.valor.trim()
    if (campo.estado === 'detectado' || !texto) return undefined
    return d && String(d[clave]) === texto ? undefined : texto
  }
  const puerto = valor('puerto')
  return {
    modo: b.modo === 'auto' ? undefined : b.modo,
    puerto: puerto ? Number(puerto) : undefined,
    health: valor('health'),
    arranque: valor('arranque'),
  }
}

async function abrirConfigServicio(name: string) {
  set(diagnostico, null)
  set(erroresAbiertos, null)
  set(rechazo, null)
  try {
    const estado = await plugin.request('ajuste.get', { name }, { timeoutMs: 60_000 })
    if (!estado) return set(rechazo, `${name} no es un servicio elegido.`)
    const a = estado.ajuste
    set(configServicio, {
      name,
      estado,
      borrador: { modo: a.modo ?? 'auto', puerto: campoDe(a.puerto), health: campoDe(a.health), arranque: campoDe(a.arranque) },
      guardando: false,
    })
  } catch {
    set(rechazo, `No se pudo leer la configuración de ${name}.`)
  }
}

function editar(cambio: Partial<Borrador>) {
  update(configServicio, c => (c ? { ...c, borrador: { ...c.borrador, ...cambio } } : c))
}

export function puertoValido(texto: string): boolean {
  return texto.trim() === '' || (/^\d+$/.test(texto.trim()) && Number(texto) > 0 && Number(texto) < 65536)
}

async function guardarConfigServicio(carpeta: string, b: Borrador | null, d: EstadoAjuste['detectado']) {
  update(configServicio, c => (c ? { ...c, guardando: true } : c))
  try {
    await plugin.request('ajuste.guardar', { carpeta, ajuste: b && ajusteDesdeBorrador(b, d) }, { timeoutMs: 60_000 })
    set(configServicio, null)
  } catch {
    set(rechazo, 'No se pudo guardar la configuración.')
    update(configServicio, c => (c ? { ...c, guardando: false } : c))
  }
  await leerEstado()
}

function ConfigurarServicio({ name }: { name: string }) {
  const c = read(configServicio)
  if (!c || c.name !== name) return null
  const { borrador: b, estado: { detectado: d, tieneDocker }, guardando } = c
  const modoDetectado = d?.modo === 'docker' ? 'Docker' : 'local'
  const modos = [
    { value: 'auto', label: d ? `Automático (hoy: ${modoDetectado})` : 'Automático' },
    { value: 'local', label: 'Local' },
    { value: 'docker', label: tieneDocker ? 'Docker' : 'Docker (no disponible)', disabled: !tieneDocker },
  ]
  const puertoOk = b.puerto.estado === 'detectado' || puertoValido(b.puerto.valor)
  return (
    <Callout tone="neutral" title={`${c.name}: configuración`}>
      <Stack gap="sm">
        <Text size="xs" muted>Por defecto se usa lo detectado. Cambia solo lo que haga falta; afecta solo a tu equipo.</Text>
        <Select label="Modo" options={modos} value={b.modo} disabled={guardando}
          onChange={v => editar({ modo: v as Borrador['modo'] })} />
        <CampoAjuste etiqueta="Puerto" clave="puerto" campo={b.puerto} detectado={d ? String(d.puerto) : ''}
          invalido={!puertoOk} deshabilitado={guardando} />
        <CampoAjuste etiqueta="Ruta de health" clave="health" campo={b.health} detectado={d?.health ?? ''}
          deshabilitado={guardando} />
        <CampoAjuste etiqueta="Comando de arranque" clave="arranque" campo={b.arranque} detectado={d?.arranque ?? ''}
          deshabilitado={guardando} />
        <Row justify="between" align="center" gap="xs">
          <Button size="xs" variant="ghost" disabled={guardando} tooltip="Vuelve todo a lo detectado"
            onPress={() => guardarConfigServicio(c.estado.carpeta, null, d)}>
            Restablecer
          </Button>
          <Row gap="xs">
            <Button size="xs" variant="ghost" disabled={guardando} onPress={() => set(configServicio, null)}>Cancelar</Button>
            <Button size="xs" variant="solid" disabled={guardando || !puertoOk}
              onPress={() => guardarConfigServicio(c.estado.carpeta, b, d)}>
              {guardando ? 'Guardando…' : 'Guardar'}
            </Button>
          </Row>
        </Row>
      </Stack>
    </Callout>
  )
}

/**
 * Un valor de «Configurar». Mientras se usa lo detectado o está fijado se muestra como texto, porque un
 * campo vacío con "automático" no dejaba claro qué valor se usaba; el campo aparece solo al cambiarlo.
 */
function CampoAjuste({ etiqueta, clave, campo, detectado, invalido, deshabilitado }: {
  etiqueta: string
  clave: ClaveCampo
  campo: Campo
  detectado: string
  invalido?: boolean
  deshabilitado: boolean
}) {
  const poner = (c: Campo) => editar({ [clave]: c } as Partial<Borrador>)
  const usarDetectado = () => poner({ estado: 'detectado', valor: '' })

  if (campo.estado === 'editando') {
    return (
      <Stack gap="xs">
        <Input label={etiqueta} value={campo.valor} invalid={invalido} disabled={deshabilitado}
          onChange={v => poner({ estado: 'editando', valor: v })} />
        <Row justify="between" align="center" gap="xs">
          <Text size="xs" muted truncate>{detectado ? `Detectado: ${detectado}` : 'Sin valor detectado'}</Text>
          <Button size="xs" variant="ghost" disabled={deshabilitado} onPress={usarDetectado}>Usar detectado</Button>
        </Row>
      </Stack>
    )
  }

  const fijado = campo.estado === 'fijado'
  return (
    <Row justify="between" align="center" gap="xs">
      <Stack gap="none">
        <Text size="xs" muted>{etiqueta}</Text>
        <Text size="sm" truncate>
          {fijado ? campo.valor : detectado || '—'} <Text size="xs" muted>{fijado ? '(fijado)' : '(detectado)'}</Text>
        </Text>
      </Stack>
      <Row gap="xs">
        {fijado
          ? <Button size="xs" variant="ghost" disabled={deshabilitado} onPress={usarDetectado}>Usar detectado</Button>
          : null}
        <Button size="xs" variant="outline" disabled={deshabilitado}
          onPress={() => poner({ estado: 'editando', valor: fijado ? campo.valor : detectado })}>
          {fijado ? 'Editar' : 'Cambiar'}
        </Button>
      </Row>
    </Row>
  )
}

/** El diagnóstico abierto: de qué servicio, el texto, o que todavía se está armando. */
const diagnostico = atom<{ name: string; lineas: string[] | null; copiado: boolean } | null>(null)
/** Servicio con «⋯» abierto: diagnóstico y configurar van ahí para que la fila quepa en el panel angosto. */
const masAbierto = atom<string | null>(null)

async function verDiagnostico(name: string) {
  set(configServicio, null)
  set(erroresAbiertos, null)
  set(diagnostico, { name, lineas: null, copiado: false })
  try {
    const { lineas } = await plugin.request('servicio.diagnostico', { name }, { timeoutMs: 60_000 })
    set(diagnostico, { name, lineas, copiado: false })
  } catch {
    set(diagnostico, { name, lineas: [`${name}: no se pudo armar el diagnóstico.`], copiado: false })
  }
}

async function copiarDiagnostico(name: string, lineas: string[]) {
  try {
    await plugin.request('diagnostico.copiar', { texto: lineas.join('\n') })
    set(diagnostico, { name, lineas, copiado: true })
  } catch {
    set(rechazo, 'No se pudo copiar; selecciona el texto y cópialo a mano.')
  }
}

function Diagnostico({ name }: { name: string }) {
  const d = read(diagnostico)
  if (!d || d.name !== name) return null
  return (
    <Callout tone="neutral" title={`${d.name}: cómo lo detecté`}>
      <Stack gap="sm">
        {d.lineas
          ? <CodeView code={d.lineas.slice(2).join('\n')} label={`Diagnóstico de ${d.name}`} wrap maxHeight="md" />
          : <Spinner label="Revisando" />}
        <Row gap="xs" justify="end">
          <Button size="sm" variant="ghost" onPress={() => set(diagnostico, null)}>Cerrar</Button>
          <Button
            size="sm"
            variant="solid"
            icon="copy"
            disabled={!d.lineas}
            onPress={() => copiarDiagnostico(d.name, d.lineas!)}
          >
            {d.copiado ? 'Copiado' : 'Copiar diagnóstico'}
          </Button>
        </Row>
      </Stack>
    </Callout>
  )
}

/** Los errores abiertos de un servicio; `firma` es la del estado con que se pidieron. */
const erroresAbiertos = atom<{
  name: string
  errores: ErrorServicio[] | null
  firma: string
  expandido: number | null
  copiado: boolean
} | null>(null)

async function cargarErrores(name: string, firma: string) {
  try {
    const { errores } = await plugin.request('errores.get', { name })
    update(erroresAbiertos, a => (a && a.name === name ? { ...a, errores, firma } : a))
  } catch {
    update(erroresAbiertos, a => (a && a.name === name ? { ...a, errores: [], firma } : a))
  }
}

function verErrores(name: string) {
  if (read(erroresAbiertos)?.name === name) return set(erroresAbiertos, null)
  set(diagnostico, null)
  set(configServicio, null)
  const firma = read(estado).errores[name]?.firma ?? ''
  set(erroresAbiertos, { name, errores: null, firma, expandido: null, copiado: false })
  void cargarErrores(name, firma)
}

async function limpiarErrores(name: string) {
  update(erroresAbiertos, a => (a ? { ...a, errores: [], expandido: null } : a))
  update(estado, e => {
    const { [name]: _, ...resto } = e.errores
    return { ...e, errores: resto }
  })
  await plugin.request('errores.limpiar', { name }).catch(() => undefined)
}

async function copiarErrores(texto: string) {
  try {
    await plugin.request('diagnostico.copiar', { texto })
    update(erroresAbiertos, a => (a ? { ...a, copiado: true } : a))
  } catch {
    set(rechazo, 'No se pudo copiar; selecciona el texto y cópialo a mano.')
  }
}

const dos = (n: number) => String(n).padStart(2, '0')
export function horaCorta(at: number): string {
  const d = new Date(at)
  return `${dos(d.getHours())}:${dos(d.getMinutes())}:${dos(d.getSeconds())}`
}

export function encabezadoError(e: ErrorServicio): string {
  return [horaCorta(e.hora), e.veces > 1 ? `×${e.veces}` : '', e.categoria].filter(Boolean).join(' · ')
}

function ErroresServicio({ name }: { name: string }) {
  const a = read(erroresAbiertos)
  if (!a || a.name !== name) return null
  const lista = a.errores
  const expandido = lista?.find(e => e.id === a.expandido) ?? null
  const paraCopiar = expandido ? expandido.texto : (lista ?? []).map(e => `${encabezadoError(e)}\n${e.texto}`).join('\n\n')
  return (
    <Callout tone="warning" title={`${name}: últimos errores en su terminal`}>
      <Stack gap="sm">
        {lista === null ? <Spinner label="Leyendo" /> : lista.length === 0 ? (
          <Text size="sm" muted>Sin errores desde el último arranque.</Text>
        ) : lista.map(e => (
          <Stack gap="none">
            <Text size="xs" muted>{encabezadoError(e)}</Text>
            <Text size="sm">{e.mensaje}</Text>
            <Row justify="end">
              <Button
                size="xs"
                variant="ghost"
                onPress={() => update(erroresAbiertos, x => (x ? { ...x, expandido: x.expandido === e.id ? null : e.id, copiado: false } : x))}
              >
                {a.expandido === e.id ? 'Ocultar traza' : 'Ver traza'}
              </Button>
            </Row>
            {a.expandido === e.id ? <CodeView code={e.texto} label={`Traza de ${e.categoria}`} wrap maxHeight="md" /> : null}
          </Stack>
        ))}
        <Row gap="xs" justify="end">
          <Button size="xs" variant="ghost" onPress={() => set(erroresAbiertos, null)}>Cerrar</Button>
          <Button size="xs" variant="ghost" disabled={!lista?.length} onPress={() => limpiarErrores(name)}>Limpiar</Button>
          <Button size="xs" variant="solid" icon="copy" disabled={!lista?.length} onPress={() => copiarErrores(paraCopiar)}>
            {a.copiado ? 'Copiado' : expandido ? 'Copiar traza' : 'Copiar todo'}
          </Button>
        </Row>
      </Stack>
    </Callout>
  )
}

/** null hasta la primera respuesta del worker, para no avisar "sin configurar" antes de saberlo. */
let raizVista: string | null = null
let versionVista = -1

// Primero los que otros consumen (usuarios y notificaciones), al final el gateway y el front.
const ORDEN_TRAER = ['Users', 'Notifications', 'CRM', 'Inventory', 'Projects', 'RRHH', 'Gateway', 'Front']

const INTERVALO_QUIETO_MS = 10_000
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

const capitalizar = (texto: string) => texto.charAt(0).toUpperCase() + texto.slice(1)

type Valor = { texto: string; nombre: string; alerta: boolean; detalle: string; migrar: boolean }

export function valores(f: RepoRow): Valor[] {
  return [
    { texto: `Mod ${f.sinCommit > 0 ? f.sinCommit : '–'}`, nombre: 'cambios sin commit', alerta: false, detalle: f.detalle.sinCommit, migrar: false },
    { texto: `Atr ${f.atraso > 0 ? `⚠ ${f.atraso}` : '–'}`, nombre: 'atraso con dev', alerta: f.atraso > 0, detalle: f.detalle.atraso, migrar: false },
    {
      texto: `BD ${f.pendientesBd === null ? '–' : f.pendientesBd > 0 ? `⚠ ${f.pendientesBd}` : '✓'}`,
      nombre: 'base de datos',
      alerta: (f.pendientesBd ?? 0) > 0,
      detalle: f.detalle.bd,
      migrar: !!f.migrar,
    },
  ]
}

/** Cómo se nombra en el panel lo que el worker está haciendo con un servicio. */
export const textoTrabajo = (t: Pick<Trabajo, 'tipo' | 'estabaAbajo'>) =>
  t.tipo === 'traerDev' ? 'Trayendo dev' : t.tipo === 'migrar' ? 'Migrando' : t.tipo === 'detener' ? 'Deteniendo'
    : t.estabaAbajo ? 'Iniciando' : 'Reiniciando'

/** Los pasos que corre «Aplicar migraciones», para mostrarlos antes de presionarlo. */
export function pasosMigrar(repo: string, n: number): string {
  return [
    `${n === 1 ? '1 migración pendiente' : `${n} migraciones pendientes`} en tu BD de ${repo}. En la terminal del servicio:`,
    '1. detener el servicio (o su contenedor)',
    '2. dotnet ef database update',
    '3. volver a levantarlo (en Docker, reconstruyendo la imagen)',
  ].join('\n')
}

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

/**
 * El detalle completo de un valor de Repos, debajo de la lista, donde el texto largo sí cabe. `migrar`:
 * el de BD con migraciones pendientes, que se pueden aplicar desde ahí.
 */
const detalleAbierto = atom<{ carpeta: string; titulo: string; texto: string; migrar: RepoRow | null } | null>(null)
const verDetalle = (carpeta: string, titulo: string, texto: string, migrar: RepoRow | null = null) => {
  set(selectorRama, null)
  set(detalleAbierto, { carpeta, titulo, texto, migrar })
}

async function migrar(fila: RepoRow) {
  set(detalleAbierto, null)
  await iniciar(() => plugin.request('repos.migrar', { carpeta: fila.carpeta }))
}

// Se dibuja bajo la fila presionada: el panel no tiene cómo hacer scroll hasta lo que se abre.
function DetalleRepo({ carpeta }: { carpeta: string }) {
  const d = read(detalleAbierto)
  const e = read(estado)
  if (!d || d.carpeta !== carpeta) return null
  const fila = d.migrar
  const ocupado = !!fila && (e.lote !== null || e.actualizandoRepos || e.revisandoRepos.includes(fila.carpeta)
    || e.trabajos.some(t => t.servicio === fila.repo))
  return (
    <Callout tone="neutral" title={capitalizar(d.titulo)}>
      <Stack gap="xs">
        {d.texto.split('\n').map(l => (l.trim() ? <Text size="sm">{l}</Text> : <Text size="xs"> </Text>))}
        {fila ? <Text size="xs"> </Text> : null}
        {fila ? pasosMigrar(fila.repo, fila.pendientesBd ?? 0).split('\n').map(l => <Text size="sm">{l}</Text>) : null}
        <Row justify="end" gap="xs">
          <Button size="xs" variant="ghost" onPress={() => set(detalleAbierto, null)}>Cerrar</Button>
          {fila ? (
            <Button size="xs" variant="solid" tone="warning" disabled={ocupado}
              tooltip={ocupado ? 'Espera a que termine lo que está en curso' : undefined}
              onPress={() => migrar(fila)}>
              Aplicar migraciones
            </Button>
          ) : null}
        </Row>
      </Stack>
    </Callout>
  )
}

export function pasosTraerDev(plan: PlanTraerDev): string {
  const pasos = ['git pull --ff-only origin dev']
  if (plan.restore) pasos.push('dotnet restore')
  if (plan.npm) pasos.push('npm install')
  if (plan.migraciones) pasos.push('dotnet ef database update')
  pasos.push('volver a levantar el servicio')
  const lineas = ['Traer dev en la terminal del servicio:', ...pasos.map((p, i) => `${i + 1}. ${p}`)]
  if (plan.cambiosLocales > 0) {
    lineas.push('', `Tus ${plan.cambiosLocales === 1 ? 'cambios en 1 archivo' : `cambios en ${plan.cambiosLocales} archivos`} no tocan lo que llega y se conservan.`)
  }
  return lineas.join('\n')
}

export function paraTraer(filas: RepoRow[]): RepoRow[] {
  // Los que no están en la lista van después de los módulos y antes del gateway y el front.
  const posicion = (f: RepoRow) => {
    const i = ORDEN_TRAER.indexOf(f.repo)
    return i >= 0 ? i : ORDEN_TRAER.indexOf('Gateway') - 0.5
  }
  return filas.filter(f => f.traerDev).sort((a, b) => posicion(a) - posicion(b))
}

const ocupado = (e: EstadoServicios) =>
  e.trabajos.length > 0 || e.lote !== null || e.actualizandoRepos || e.revisandoRepos.length > 0

// Se recuerda entre aperturas del panel.
const serviciosAbierto = atom('serviciosAbierto', true, { persist: 'plugin' })
const reposAbierto = atom('reposAbierto', true, { persist: 'plugin' })

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`

/** La línea que se ve con Servicios plegado. */
export function resumenServicios(e: EstadoServicios): string {
  if (e.totalServicios === 0) return 'ninguno elegido'
  if (e.resultados.length === 0) return 'Verificando…'
  const enCurso = e.trabajos.map(t => `${t.tipo === 'traerDev' ? 'Trayendo dev a' : textoTrabajo(t)} ${t.servicio}…`)
  if (enCurso.length > 0) return enCurso.join(' · ')
  const caidos = e.resultados.filter(r => !r.up).map(r => r.name)
  const arriba = e.resultados.length - caidos.length
  const conErrores = Object.keys(e.errores).filter(n => !caidos.includes(n))
  const errores = conErrores.length ? ` · ${conErrores.join(', ')} con errores` : ''
  return caidos.length === 0
    ? `${arriba}/${e.resultados.length} arriba${errores}`
    : `${arriba}/${e.resultados.length} · ${caidos.join(', ')} ${caidos.length === 1 ? 'caído' : 'caídos'}${errores}`
}

/** La línea que se ve con Repos plegado. */
export function resumenRepos(data: RepoSnapshot | null, e: EstadoServicios): string {
  if (!e.carpetaRaiz) return 'Falta la carpeta raíz'
  const nombre = (carpeta: string) => data?.filas.find(f => f.carpeta === carpeta)?.repo ?? carpeta
  if (e.lote) {
    return e.lote.total > 1
      ? `Trayendo dev ${Math.min(e.lote.hechos + 1, e.lote.total)}/${e.lote.total}: ${nombre(e.lote.actual)}…`
      : `Trayendo dev a ${nombre(e.lote.actual)}…`
  }
  if (e.actualizandoRepos) return 'Actualizando…'
  if (e.revisandoRepos.length) return `Revisando ${e.revisandoRepos.map(nombre).join(', ')}…`
  if (!data) return 'Sin datos'
  const atrasados = data.filas.filter(f => f.atraso > 0).length
  const conBd = data.filas.filter(f => (f.pendientesBd ?? 0) > 0).length
  const conCambios = data.filas.filter(f => f.sinCommit > 0).length
  const partes = [
    atrasados ? plural(atrasados, 'atrasado', 'atrasados') : '',
    conBd ? `${conBd} con BD pendiente` : '',
    conCambios ? `${conCambios} con cambios` : '',
  ].filter(Boolean)
  const estadoRepos = partes.length ? partes.join(' · ') : 'al día'
  return `${capitalizar(resumenRamas(data.filas))} · ${estadoRepos}`
}

const MAX_RAMAS = 3

/** En qué rama está cada repo, nombrando solo los que no están en dev: «CRM en HU-695 · resto en dev». */
export function resumenRamas(filas: RepoRow[]): string {
  const fuera = filas.filter(f => f.rama !== 'dev')
  if (fuera.length === 0) return filas.length === 1 ? 'en dev' : 'todos en dev'
  const nombrados = fuera.slice(0, MAX_RAMAS).map(f => `${f.repo} en ${f.rama}`)
  if (fuera.length > MAX_RAMAS) nombrados.push(`${fuera.length - MAX_RAMAS} más fuera de dev`)
  const enDev = filas.length - fuera.length
  return enDev > 0 ? `${nombrados.join(', ')} · resto en dev` : nombrados.join(', ')
}

async function leerEstado() {
  try {
    const e = await plugin.request('servicios.get', {})
    set(estado, e)
    // Con la lista abierta, un error nuevo o repetido la vuelve a pedir.
    const abiertos = read(erroresAbiertos)
    const firma = abiertos ? e.errores[abiertos.name]?.firma ?? '' : ''
    if (abiertos && abiertos.errores !== null && firma !== abiertos.firma) void cargarErrores(abiertos.name, firma)
    // Cambió la carpeta raíz en Settings o el worker regeneró el estado: se vuelven a pedir los repos.
    if (e.carpetaRaiz !== raizVista || e.versionRepos !== versionVista) {
      raizVista = e.carpetaRaiz
      versionVista = e.versionRepos
      set(snapshot, e.carpetaRaiz ? await plugin.request('repos.get', {}) : null)
    }
    return e
  } catch {
    return null
  }
}

export function setup() {
  let timer: ReturnType<typeof setTimeout> | undefined
  let activo = true
  // Más seguido mientras hay algo corriendo, para que el avance se vea al tiro.
  const ciclo = async () => {
    const e = await leerEstado()
    set(cargando, false)
    if (activo) timer = setTimeout(ciclo, e && ocupado(e) ? INTERVALO_OCUPADO_MS : INTERVALO_QUIETO_MS)
  }
  void ciclo()
  return () => {
    activo = false
    if (timer) clearTimeout(timer)
  }
}

async function iniciar(pedido: () => Promise<{ iniciado: boolean; detalle?: string }>) {
  set(rechazo, null)
  try {
    const r = await pedido()
    if (!r.iniciado) set(rechazo, r.detalle ?? 'No se pudo iniciar.')
  } catch {
    set(rechazo, 'El plugin no respondió; vuelve a intentar.')
  }
  await leerEstado()
}

const relanzar = (name: string) => iniciar(() => plugin.request('servicio.relanzar', { name }))
const detener = (name: string) => iniciar(() => plugin.request('servicio.detener', { name }))
const traer = (filas: RepoRow[]) => iniciar(() => plugin.request('repos.traer', { carpetas: filas.map(f => f.carpeta) }))
const actualizar = () => iniciar(() => plugin.request('repos.refresh', {}))


async function abrirConfig() {
  set(rechazo, null)
  try {
    const c = await plugin.request('config.get', {})
    set(borrador, c.detectados.filter(r => r.elegido).map(r => r.carpeta))
    set(config, c)
  } catch {
    set(rechazo, 'No se pudo leer la carpeta raíz.')
  }
}

function marcar(carpeta: string, marcado: boolean) {
  update(borrador, b => (marcado ? [...b.filter(c => c !== carpeta), carpeta] : b.filter(c => c !== carpeta)))
}

async function guardarConfig(carpetas: string[]) {
  set(guardandoConfig, true)
  try {
    await plugin.request('config.elegir', { carpetas })
    set(config, null)
  } catch {
    set(rechazo, 'No se pudo guardar la selección.')
  } finally {
    set(guardandoConfig, false)
    await leerEstado()
  }
}

export function describirRepo(r: RepoDetectado): string {
  if (!r.tipo) return 'Solo repo: estado de git, sin servicio'
  const tipo = r.tipo === 'dotnet' ? '.NET' : 'Angular'
  if (r.modo === 'docker' && r.docker) {
    return `${tipo} en Docker :${r.docker.puerto} (${r.docker.servicio})${r.local ? ` · sin Docker usa :${r.local}` : ''}`
  }
  return `${tipo} :${r.local}${r.docker ? ` · en Docker usaría :${r.docker.puerto}` : ''}`
}

function ElegirRepos({ c }: { c: Configuracion }) {
  const marcados = read(borrador)
  const guardando = read(guardandoConfig)
  return (
    <Callout tone="neutral" title="Elegir repos">
      <Stack gap="sm">
        <Text size="xs" muted>
          Repos git encontrados en {c.carpetaRaiz}. Los marcados se ven en Repos; si además se pueden levantar, también en Servicios.
        </Text>
        {c.detectados.map(r => (
          <Checkbox
            label={r.nombre === r.carpeta ? r.nombre : `${r.nombre} (${r.carpeta})`}
            description={describirRepo(r)}
            checked={marcados.includes(r.carpeta)}
            disabled={guardando}
            onChange={m => marcar(r.carpeta, m)}
          />
        ))}
        <Row gap="xs" justify="end">
          <Button size="sm" variant="ghost" disabled={guardando} onPress={() => set(config, null)}>Cancelar</Button>
          <Button size="sm" variant="solid" disabled={guardando} onPress={() => guardarConfig(marcados)}>
            {guardando ? 'Guardando…' : 'Guardar'}
          </Button>
        </Row>
      </Stack>
    </Callout>
  )
}

async function cerrarAviso(seccion: 'servicios' | 'repos') {
  // Se borra al tiro en la vista; el worker también, para que el siguiente sondeo no lo traiga de vuelta.
  update(estado, e => (seccion === 'servicios' ? { ...e, avisoServicios: null } : { ...e, avisoRepos: null }))
  await plugin.request('aviso.cerrar', { seccion }).catch(() => undefined)
}

function AvisoCallout({ aviso, seccion }: { aviso: Aviso | null; seccion: 'servicios' | 'repos' }) {
  if (!aviso) return null
  return (
    <Callout tone={aviso.tone}>
      <Stack gap="xs">
        {aviso.lineas.map(l => <Text size="sm">{l}</Text>)}
        <Row justify="end">
          <Button size="xs" variant="ghost" onPress={() => cerrarAviso(seccion)}>Cerrar</Button>
        </Row>
      </Stack>
    </Callout>
  )
}

/** El selector de rama abierto: de qué repo, lo que dijo git y lo elegido. */
type SelectorRama = {
  carpeta: string
  repo: string
  info: RamasRepo | null
  elegida: string
  stash: boolean
  cambiando: boolean
  error: string[] | null
}
const selectorRama = atom<SelectorRama | null>(null)

async function abrirSelectorRama(fila: RepoRow) {
  set(detalleAbierto, null)
  set(selectorRama, { carpeta: fila.carpeta, repo: fila.repo, info: null, elegida: '', stash: true, cambiando: false, error: null })
  try {
    const r = await plugin.request('rama.listar', { carpeta: fila.carpeta }, { timeoutMs: 60_000 })
    if ('error' in r) return update(selectorRama, s => (s ? { ...s, error: [r.error] } : s))
    const elegida = r.ramas.find(x => x !== r.actual) ?? ''
    update(selectorRama, s => (s ? { ...s, info: r, elegida } : s))
  } catch {
    update(selectorRama, s => (s ? { ...s, error: ['No se pudieron leer las ramas.'] } : s))
  }
}

async function cambiarRama(s: SelectorRama) {
  update(selectorRama, x => (x ? { ...x, cambiando: true, error: null } : x))
  try {
    const r = await plugin.request('rama.cambiar', { carpeta: s.carpeta, rama: s.elegida, stash: s.stash }, { timeoutMs: 90_000 })
    if (r.ok) set(selectorRama, null)
    else update(selectorRama, x => (x ? { ...x, cambiando: false, error: r.lineas } : x))
  } catch {
    update(selectorRama, x => (x ? { ...x, cambiando: false, error: ['El plugin no respondió; revisa la rama en la terminal.'] } : x))
  }
  await leerEstado()
}

export function etiquetaRama(rama: string, info: Pick<RamasRepo, 'actual' | 'conStash'>): string {
  if (rama === info.actual) return `${rama} (actual)`
  return info.conStash.includes(rama) ? `${rama} · con cambios guardados` : rama
}

function CambiarRama({ s }: { s: SelectorRama }) {
  const info = s.info
  const editar = (cambio: Partial<SelectorRama>) => update(selectorRama, x => (x ? { ...x, ...cambio } : x))
  return (
    <Callout tone="neutral" title={`${s.repo}: cambiar de rama`}>
      <Stack gap="sm">
        {!info && !s.error ? <Spinner label="Leyendo ramas" /> : null}
        {info ? (
          <Stack gap="sm">
            <Select
              label="Rama"
              options={info.ramas.map(r => ({ value: r, label: etiquetaRama(r, info), disabled: r === info.actual }))}
              value={s.elegida}
              disabled={s.cambiando}
              onChange={v => editar({ elegida: v, error: null })}
            />
            {info.cambios.length ? (
              <Checkbox
                label="Guardar mis cambios en stash antes de cambiar"
                description={s.stash
                  ? `${info.cambios.length === 1 ? '1 archivo' : `${info.cambios.length} archivos`} sin commit en ${info.actual}; vuelven solos al regresar a ${info.actual}.`
                  : `Se llevan a la otra rama; git no cambia si alguno choca.`}
                checked={s.stash}
                disabled={s.cambiando}
                onChange={m => editar({ stash: m, error: null })}
              />
            ) : (
              <Text size="xs" muted>Sin cambios sin commit en {info.actual}.</Text>
            )}
          </Stack>
        ) : null}
        {s.error ? (
          <Stack gap="xs">
            {s.error.map(l => <Text size="sm" tone="danger">{l}</Text>)}
          </Stack>
        ) : null}
        <Row gap="xs" justify="end">
          <Button size="xs" variant="ghost" disabled={s.cambiando} onPress={() => set(selectorRama, null)}>Cancelar</Button>
          <Button size="xs" variant="solid" disabled={!info || !s.elegida || s.cambiando} onPress={() => cambiarRama(s)}>
            {s.cambiando ? 'Cambiando…' : `Cambiar a ${s.elegida || '…'}`}
          </Button>
        </Row>
      </Stack>
    </Callout>
  )
}

// Las celdas de Table no tienen hover; los botones sí, y al presionarlos abren el detalle bajo la lista.
function FilaRepo({ fila }: { fila: RepoRow }) {
  const e = read(estado)
  const selector = read(selectorRama)
  const trayendoEste = e.lote?.actual === fila.carpeta
  // Los repos se llaman igual que su servicio en el panel.
  const reiniciando = e.trabajos.some(t => t.servicio === fila.repo && (t.tipo === 'relanzar' || t.tipo === 'detener'))
  const ocupadoEste = e.trabajos.some(t => t.servicio === fila.repo)
  const migrandoEste = e.trabajos.some(t => t.servicio === fila.repo && t.tipo === 'migrar')
  const revisandoEste = e.revisandoRepos.includes(fila.carpeta)
  const bloqueado = e.lote !== null || e.actualizandoRepos || reiniciando || migrandoEste || revisandoEste
  return (
    <Stack gap="xs">
    <Row justify="between" align="center" gap="sm">
      {/* Sin align, el botón de la rama quedaba centrado bajo los nombres más anchos que él. */}
      <Stack gap="none" align="start">
        <Text size="sm" weight="medium">{fila.repo}</Text>
        <Button
          size="xs"
          variant="ghost"
          icon="branch"
          tooltip={e.lote ? 'Espera a que termine el que está en curso'
            : e.actualizandoRepos ? 'Espera a que termine la actualización'
              : ocupadoEste ? `${fila.repo} está ocupado`
                : revisandoEste ? `Revisando ${fila.repo} con la rama nueva`
                  : 'Cambiar de rama'}
          disabled={e.lote !== null || e.actualizandoRepos || ocupadoEste || revisandoEste}
          onPress={() => (selector?.carpeta === fila.carpeta ? set(selectorRama, null) : abrirSelectorRama(fila))}
        >
          {fila.rama}
        </Button>
      </Stack>
      <Row gap="xs" align="center">
        {trayendoEste ? (
          <Badge tone="warning">Trayendo…</Badge>
        ) : migrandoEste ? (
          <Badge tone="warning">Migrando…</Badge>
        ) : revisandoEste ? (
          <Badge tone="neutral">Revisando…</Badge>
        ) : fila.traerDev ? (
          <IconButton
            icon="download"
            label={`Traer dev a ${fila.repo}`}
            tooltip={
              e.lote ? 'Espera a que termine el que está en curso'
                : e.actualizandoRepos ? 'Espera a que termine la actualización'
                  : reiniciando ? `${fila.repo} se está reiniciando`
                    : tooltipCorto(pasosTraerDev(fila.traerDev))
            }
            size="sm"
            variant="ghost"
            tone="warning"
            disabled={bloqueado}
            onPress={() => traer([fila])}
          />
        ) : null}
        {valores(fila).map(v => (
          <Button
            size="xs"
            variant="ghost"
            tone={v.alerta ? 'warning' : 'neutral'}
            tooltip={v.migrar ? `${tooltipCorto(v.detalle)}\nClic para aplicarlas.` : tooltipCorto(v.detalle)}
            onPress={() => verDetalle(fila.carpeta, `${fila.repo}: ${v.nombre}`, v.detalle, v.migrar ? fila : null)}
          >
            {v.texto}
          </Button>
        ))}
      </Row>
    </Row>
    {selector?.carpeta === fila.carpeta ? <CambiarRama s={selector} /> : null}
    <DetalleRepo carpeta={fila.carpeta} />
    </Stack>
  )
}

function Servicios() {
  const e = read(estado)
  const mas = read(masAbierto)

  if (e.totalServicios === 0) {
    return <Text size="sm" muted>Ningún servicio elegido. Usa "Elegir repos" para agregarlos.</Text>
  }
  if (e.resultados.length === 0) return <Spinner label="Verificando servicios" />

  return (
    <Stack gap="sm">
      {e.resultados.map(r => {
        const trabajo = e.trabajos.find(t => t.servicio === r.name)
        return (
          <Stack gap="xs">
          <Row justify="between" align="center">
            <Row gap="sm" align="center">
              <Badge tone={trabajo ? 'warning' : r.up ? 'success' : 'danger'}>
                {trabajo ? textoTrabajo(trabajo) : r.up ? 'Arriba' : 'Caído'}
              </Badge>
              <Text size="sm" truncate>{r.name}</Text>
            </Row>
            <Row gap="xs" align="center">
              {e.errores[r.name] ? (
                <Button
                  size="xs"
                  variant="ghost"
                  tone="warning"
                  icon="warning"
                  tooltip={`${plural(e.errores[r.name].total, 'error', 'errores')} en su terminal desde el último arranque`}
                  onPress={() => verErrores(r.name)}
                >
                  {String(e.errores[r.name].total)}
                </Button>
              ) : null}
              <IconButton
                icon={r.up ? 'refresh' : 'play'}
                label={`${r.up ? 'Reiniciar' : 'Iniciar'} ${r.name}`}
                tooltip={trabajo?.tipo === 'traerDev'
                  ? `${r.name} está trayendo dev; espera a que termine`
                  : trabajo?.tipo === 'migrar' ? `${r.name} está aplicando migraciones; espera a que termine`
                  : trabajo?.tipo === 'detener' ? `${r.name} se está deteniendo`
                  : trabajo ? `${r.name} se está ${trabajo.estabaAbajo ? 'iniciando' : 'reiniciando'}`
                    : `${r.up ? 'Reiniciar' : 'Iniciar'} servicio ${r.name} en su terminal\n/health: ${r.detail}`}
                size="sm"
                variant="ghost"
                tone={r.up ? 'neutral' : 'danger'}
                disabled={trabajo !== undefined}
                onPress={() => relanzar(r.name)}
              />
              {r.up || trabajo?.tipo === 'detener' ? (
                <IconButton
                  icon="stop"
                  label={`Detener ${r.name}`}
                  tooltip={trabajo ? `${r.name} está ocupado` : `Detener ${r.name} sin volver a levantarlo`}
                  size="sm"
                  variant="ghost"
                  tone="danger"
                  disabled={trabajo !== undefined}
                  onPress={() => detener(r.name)}
                />
              ) : null}
              <IconButton
                icon="more"
                label={`Más opciones de ${r.name}`}
                tooltip="Cómo se detectó y configurar"
                size="sm"
                variant="ghost"
                onPress={() => set(masAbierto, mas === r.name ? null : r.name)}
              />
            </Row>
          </Row>
          {mas === r.name ? (
            <Row gap="xs" justify="end">
              <Button size="xs" variant="ghost" icon="info" onPress={() => { set(masAbierto, null); void verDiagnostico(r.name) }}>
                Cómo se detectó
              </Button>
              <Button
                size="xs"
                variant="ghost"
                icon="settings"
                disabled={trabajo !== undefined}
                tooltip={trabajo ? `${r.name} está ocupado` : 'Fijar modo, puerto, health o comando cuando la detección no acierta'}
                onPress={() => { set(masAbierto, null); void abrirConfigServicio(r.name) }}
              >
                Configurar
              </Button>
            </Row>
          ) : null}
          {/* Bajo su fila: el panel no tiene cómo hacer scroll hasta lo que se abre. */}
          <ErroresServicio name={r.name} />
          <Diagnostico name={r.name} />
          <ConfigurarServicio name={r.name} />
          </Stack>
        )
      })}
      <AvisoCallout aviso={e.avisoServicios} seccion="servicios" />
    </Stack>
  )
}

export default function Panel() {
  const data = read(snapshot)
  const mensaje = read(error) ?? read(rechazo)
  const e = read(estado)

  if (read(cargando)) return <Spinner label="Cargando repos" />

  const lote = e.lote
  const filaEnCurso = lote ? data?.filas.find(f => f.carpeta === lote.actual) : undefined
  const pendientesTraer = data ? paraTraer(data.filas) : []
  const bloqueado = e.lote !== null || e.actualizandoRepos
  const sinRaiz = !e.carpetaRaiz

  return (
    <Stack gap="md">
      {sinRaiz ? (
        <Callout tone="warning" title={e.problemaRaiz ? 'Carpeta raíz no válida' : 'Falta la carpeta raíz'}>
          <Text size="sm">
            {e.problemaRaiz ?? 'En Settings → Plugins → Entorno Local, indica la carpeta que contiene todos los repos (por ejemplo C:\\Users\\tu-usuario\\Dev).'}
            {' '}Con eso se detectan los repos y servicios.
          </Text>
        </Callout>
      ) : read(config) ? (
        <ElegirRepos c={read(config)!} />
      ) : (
        <Row justify="end">
          <Button icon="settings" size="xs" variant="ghost" disabled={bloqueado} onPress={abrirConfig}>
            Elegir repos
          </Button>
        </Row>
      )}
      <Collapsible
        title={read(serviciosAbierto) ? 'Servicios' : `Servicios · ${resumenServicios(e)}`}
        open={read(serviciosAbierto)}
        onChange={abierto => set(serviciosAbierto, abierto)}
      >
        <Servicios />
      </Collapsible>
      <Separator />
      <Collapsible
        title={read(reposAbierto) ? 'Repos' : `Repos · ${resumenRepos(data, e)}`}
        open={read(reposAbierto)}
        onChange={abierto => set(reposAbierto, abierto)}
      >
      <Stack gap="md">
      <Row justify="between" align="center">
        <Text muted size="sm">
          {data ? capitalizar(haceCuanto(data.actualizadoEn)) : 'Sin datos'}
        </Text>
        <Row gap="xs" align="center">
          {pendientesTraer.length > 1 || (lote && lote.total > 1) ? (
            <Button
              icon="download"
              size="xs"
              variant="outline"
              tone="warning"
              tooltip={tooltipCorto(`Trae dev uno a uno: ${pendientesTraer.map(f => f.repo).join(', ')}`)}
              disabled={bloqueado || sinRaiz}
              onPress={() => traer(pendientesTraer)}
            >
              {lote && lote.total > 1 ? `${Math.min(lote.hechos + 1, lote.total)}/${lote.total}…` : `Traer todo (${pendientesTraer.length})`}
            </Button>
          ) : null}
          <Button icon="refresh" size="xs" variant="outline" disabled={bloqueado || sinRaiz} onPress={actualizar}>
            {e.actualizandoRepos ? 'Actualizando…' : 'Actualizar'}
          </Button>
        </Row>
      </Row>

      {mensaje ? <Callout tone="danger">{mensaje}</Callout> : null}

      {lote ? (
        <Callout
          tone="accent"
          title={lote.total > 1
            ? `Trayendo dev (${Math.min(lote.hechos + 1, lote.total)} de ${lote.total}): ${filaEnCurso?.repo ?? lote.actual}…`
            : `Trayendo dev a ${filaEnCurso?.repo ?? lote.actual}…`}
        >
          <Stack gap="sm">
            <Progress label="Trayendo dev" labelHidden />
            {filaEnCurso?.traerDev ? <Text size="sm">{pasosTraerDev(filaEnCurso.traerDev)}</Text> : null}
            <Text size="xs" muted>
              Sigue el avance en su terminal. Puede tardar unos minutos si hay migraciones; puedes cerrar el panel.
            </Text>
          </Stack>
        </Callout>
      ) : e.actualizandoRepos ? (
        <Callout tone="accent" title="Actualizando el estado de los repos…">
          <Progress label="Actualizando" labelHidden />
        </Callout>
      ) : null}

      {/* Arriba de la lista y no al final, para que se vea sin bajar. */}
      <AvisoCallout aviso={e.avisoRepos} seccion="repos" />

      {data ? (
        <Stack gap="sm">
          {data.filas.map(f => <FilaRepo fila={f} />)}
        </Stack>
      ) : sinRaiz ? null : (
        <EmptyState
          title="Todavía no hay datos"
          description="Presiona Actualizar para revisar los repos (tarda cerca de un minuto)."
          icon="branch"
        />
      )}
      </Stack>
      </Collapsible>
    </Stack>
  )
}
