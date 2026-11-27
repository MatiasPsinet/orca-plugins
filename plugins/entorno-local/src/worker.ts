import type { OrcaWorkerApi } from 'orca/worker'
import { execFile } from 'node:child_process'
import { readFile, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import './protocol'
import type {
  Aviso, CambioRama, Configuracion, EstadoServicios, Lote, PlanTraerDev, RamasRepo, RepoDetectado, ServiceResult, Trabajo,
} from './protocol'
import {
  archivosDeStatus, archivosQuePisa, carpetaRaiz, choques, estadoPath, fijarRaiz, listaRamas, mensajeStash,
  normalizarRaiz, parseSnapshot, stashDeRama,
} from './repos'
import {
  FORMATO_INSPECT, aplicarAjuste, conContenedor, conModo, contenedorDeRepo, detectar, elegirModo, guardarElegidos, leerAjustes,
  leerContenedores, leerElegidos, limpiarAjuste, visibles,
} from './descubrir'
import type { AjusteServicio, Contenedor } from './descubrir'
import { armarDiagnostico } from './diagnostico'
import { LectorErrores, lineasDocker } from './errores'
import {
  INICIO_COMANDO, carpeta, comandoArranque, comandoMigrar, comandoTraerDev, elegirTerminalDelRepo, enPrompt, esTerminalDelServicio, leerMarca, marcaFin,
  panelesDelLayout, servicioDe, terminalDelRepo,
  tituloTerminal,
  ultimoError,
} from './servicios'
import type { Service, TerminalListada } from './servicios'

const REFRESH_TIMEOUT_MS = 110_000
const CLI_TIMEOUT_MS = 20_000
const DOCKER_TIMEOUT_MS = 8_000
const PROMPT_TIMEOUT_MS = 30_000
const ARRANQUE_TIMEOUT_MS = 180_000
/** `docker stop` espera hasta 10 s a que la app cierre sola; también lo que se espera a que /health deje de responder. */
const DETENER_TIMEOUT_MS = 30_000
/** Buscar la terminal de un servicio por su contenido lee todas las terminales: no más seguido que esto. */
const BUSQUEDA_TERMINAL_MS = 5 * 60_000
const PAGINAS_ERRORES = 4
// Pull + restore + migraciones + build pueden tardar bastante más que un arranque.
const TRAER_DEV_TIMEOUT_MS = 480_000

const SIN_RAIZ = 'Configura la carpeta raíz de los repos en Settings → Plugins → Entorno Local.'

/** El estado que dejó el script, solo con los repos que se eligieron mostrar. */
async function leerSnapshot(carpetasVisibles: string[]) {
  if (!carpetaRaiz()) return null
  try {
    const [json, info] = await Promise.all([readFile(estadoPath(), 'utf8'), stat(estadoPath())])
    const snapshot = parseSnapshot(json, info.mtimeMs)
    return { ...snapshot, filas: snapshot.filas.filter(f => carpetasVisibles.includes(f.carpeta)) }
  } catch {
    return null
  }
}

const proceso = (globalThis as any).process as { env?: Record<string, string>; execPath?: string } | undefined

// El worker corre sin APPDATA ni USERPROFILE, y la CLI de Orca los necesita para encontrar la app.
// homedir() en Windows cae a la API del sistema cuando falta la variable.
const PERFIL = proceso?.env?.USERPROFILE || homedir()
const ENTORNO_USUARIO: Record<string, string> = {
  USERPROFILE: PERFIL,
  HOMEDRIVE: PERFIL.slice(0, 2),
  HOMEPATH: PERFIL.slice(2),
  APPDATA: proceso?.env?.APPDATA || `${PERFIL}\\AppData\\Roaming`,
  LOCALAPPDATA: proceso?.env?.LOCALAPPDATA || `${PERFIL}\\AppData\\Local`,
}
const entorno = () => ({ ...proceso?.env, ...ENTORNO_USUARIO })

const existe = (ruta: string) => stat(ruta).then(() => true, () => false)

/** Junto al ejecutable de Orca (instalación por usuario o de sistema), y si no, el del PATH. */
async function buscarOrcaCli(): Promise<string> {
  const candidatos = [
    proceso?.execPath ? `${proceso.execPath.replace(/[\\/][^\\/]+$/, '')}\\resources\\bin\\orca.exe` : '',
    `${ENTORNO_USUARIO.LOCALAPPDATA}\\Programs\\orca\\resources\\bin\\orca.exe`,
  ].filter(Boolean)
  for (const c of candidatos) if (await existe(c)) return c
  return 'orca'
}

/** La carpeta del plugin instalado, donde viaja scripts/sync-repos.ps1. */
async function carpetaPlugin(): Promise<string | null> {
  try {
    const url = (import.meta as any).url as string | undefined
    if (url?.startsWith('file:')) {
      const archivo = decodeURIComponent(url.replace(/^file:\/\/\/?/, '')).replace(/\//g, '\\')
      return archivo.replace(/\\src\\[^\\]+$/, '')
    }
  } catch {
    // Sin import.meta: se busca la versión activa en la carpeta de plugins de Orca.
  }
  for (const clave of ['psinet.entorno-local', 'local.entorno-local']) {
    const base = `${ENTORNO_USUARIO.APPDATA}\\orca\\plugins\\${clave}`
    try {
      const actual = (await readFile(`${base}\\current`, 'utf8')).trim()
      if (actual) return `${base}\\${actual}`
    } catch {
      // Esa clave no está instalada.
    }
  }
  return null
}

/** Para `docker logs`, que repite el stderr del contenedor por stderr: hacen falta las dos salidas. */
function ejecutarConStderr(file: string, args: string[], timeout: number): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout, windowsHide: true, env: entorno() }, (error, stdout, stderr) => {
      if (error) return reject(new Error(`${file} ${args.slice(0, 2).join(' ')}: ${String(stderr ?? '').trim().slice(0, 300) || error.message}`))
      resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
    })
  })
}

function ejecutar(file: string, args: string[], timeout: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout, windowsHide: true, env: entorno() }, (error, stdout, stderr) => {
      if (!error) return resolve(String(stdout ?? ''))
      const salida = [stderr, stdout].map(s => String(s ?? '').trim()).filter(Boolean).join(' | ')
      // Sin salida, el mensaje de Node no dice nada: el código y la señal son lo único que explica el fallo.
      const e = error as Error & { code?: unknown; signal?: unknown; killed?: boolean }
      const causa = e.killed ? `cortado tras ${timeout / 1000} s` : `código ${String(e.code ?? '?')}${e.signal ? `, señal ${String(e.signal)}` : ''}`
      console.error(`${file} ${args.join(' ')} → ${causa} ${salida}`)
      const fallo = new Error(salida ? `${error.message.split('\n')[0]}: ${salida.slice(0, 300)}` : `${error.message.split('\n')[0]} (${causa})`)
      ;(fallo as Error & { sinSalida?: boolean }).sinSalida = !salida
      reject(fallo)
    })
  })
}

/** Con `mezclar`, solo reemplaza esos repos dentro del estado existente. */
async function correrScript(carpetas: string[], mezclar = false) {
  if (!carpetaRaiz()) throw new Error(SIN_RAIZ)
  const dir = await carpetaPlugin()
  if (!dir) throw new Error('No encontré el script de sincronización dentro del plugin.')
  // Lista vacía: el script recorrería toda la raíz, así que se le pasa algo que no existe.
  const repos = carpetas.length ? carpetas.join(',') : '-'
  await ejecutar('pwsh', [
    '-NoProfile', '-File', `${dir}\\scripts\\sync-repos.ps1`, '-Raiz', carpetaRaiz(), '-Repos', repos, '-SinEstado',
    ...(mezclar ? ['-Mezclar'] : []),
  ], REFRESH_TIMEOUT_MS)
}

let orcaCliRuta: Promise<string> | null = null

// La API de plugins solo ve las terminales del workspace enfocado; la CLI las ve todas.
async function orcaCli(args: string[]): Promise<any> {
  orcaCliRuta ??= buscarOrcaCli()
  const ruta = await orcaCliRuta
  let salida: string
  try {
    salida = await ejecutar(ruta, [...args, '--json'], CLI_TIMEOUT_MS)
  } catch (error) {
    // Un fallo sin respuesta de Orca suele ser pasajero (la app ocupada un instante): se reintenta una vez.
    if (!(error as { sinSalida?: boolean }).sinSalida) throw error
    await new Promise(resolve => setTimeout(resolve, 1_000))
    salida = await ejecutar(ruta, [...args, '--json'], CLI_TIMEOUT_MS)
  }
  const respuesta = JSON.parse(salida)
  if (!respuesta.ok) throw new Error(respuesta.error?.message ?? `orca ${args.slice(0, 2).join(' ')} falló`)
  return respuesta.result
}

const esperar = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

const STATUS_ID = 'servicios'
const INTERVAL_MS = 30_000
const TIMEOUT_MS = 5_000
/** Valores del ajuste «Revisar repos cada»; null es «Nunca». */
const REVISION_REPOS: Record<string, number | null> = {
  '15m': 15 * 60_000,
  '30m': 30 * 60_000,
  '1h': 60 * 60_000,
  '2h': 2 * 60 * 60_000,
  '4h': 4 * 60 * 60_000,
  nunca: null,
}
const REVISION_REPOS_DEFECTO = '1h'
const CHEQUEO_REVISION_MS = 5 * 60_000
let revisionReposMs: number | null = REVISION_REPOS[REVISION_REPOS_DEFECTO]

function leerRevisionRepos(valor: unknown): number | null {
  const clave = typeof valor === 'string' && valor in REVISION_REPOS ? valor : REVISION_REPOS_DEFECTO
  return REVISION_REPOS[clave]
}

type Fetcher = (url: string, init: { signal: AbortSignal }) => Promise<{ ok: boolean; status: number }>

export async function checkService(service: Pick<Service, 'name' | 'url'>, fetcher: Fetcher): Promise<ServiceResult> {
  try {
    const response = await fetcher(service.url, { signal: AbortSignal.timeout(TIMEOUT_MS) })
    return { name: service.name, up: response.ok, detail: response.ok ? 'ok' : `HTTP ${response.status}` }
  } catch {
    return { name: service.name, up: false, detail: 'no responde' }
  }
}

/** Orca rechaza un texto más largo en la barra de estado. */
export const MAX_TEXTO_BARRA = 64

/** Los caídos que caben en la barra; el resto como «+N» (todos están en el tooltip). */
function caidosQueCaben(base: string, nombres: string[]): string {
  for (let n = nombres.length; n > 0; n--) {
    const resto = nombres.length - n
    const texto = `${base} · ${nombres.slice(0, n).join(', ')}${resto ? ` +${resto}` : ''}`
    if (texto.length <= MAX_TEXTO_BARRA) return texto
  }
  return `${base} · ${nombres.length} abajo`
}

export function summarize(results: ServiceResult[]) {
  const down = results.filter(r => !r.up)
  const base = `Servicios ${results.length - down.length}/${results.length}`
  const text = down.length === 0 ? base : caidosQueCaben(base, down.map(r => r.name))
  const tooltip = results.map(r => `${r.up ? '●' : '○'} ${r.name}: ${r.detail}`).join('\n')
  return { text, tone: down.length === 0 ? 'success' as const : 'danger' as const, tooltip }
}

let timer: ReturnType<typeof setInterval> | undefined
let timerRevision: ReturnType<typeof setInterval> | undefined

export default function activate(orca: OrcaWorkerApi, fetcher: Fetcher = fetch): void {
  let previouslyUp = new Set<string>()
  let first = true
  let ultimos: ServiceResult[] = []
  /** Por nombre de servicio; también evita el aviso de caída mientras se reinicia a propósito. */
  const corriendo = new Map<string, Trabajo>()
  let lote: Lote | null = null
  let actualizandoRepos = false
  let versionRepos = 0
  let avisoServicios: Aviso | null = null
  let avisoRepos: Aviso | null = null
  /** Todas las carpetas git de la raíz y las que se eligieron mostrar. */
  let detectados: RepoDetectado[] = []
  let mostrados: RepoDetectado[] = []
  let servicios: Service[] = []
  /** Lo fijado a mano por carpeta de repo, desde «Configurar» en el panel. */
  let ajustesServicio: Record<string, AjusteServicio> = {}
  const carpetasMostradas = () => mostrados.map(r => r.carpeta)
  const servicioPorNombre = (name: string) => servicios.find(s => s.name === name)

  const refresh = async () => {
    await redetectarModos().catch(error => console.error(`Falló la detección de Docker: ${mensaje(error)}`))
    if (servicios.length === 0) {
      await orca.host.call('statusBar.update', {
        id: STATUS_ID, text: 'Servicios –', tone: 'neutral', tooltip: 'Sin servicios elegidos en el panel Repos',
      })
      ultimos = []
      return 'Sin servicios'
    }
    const results = await Promise.all(servicios.map(s => checkService(s, fetcher)))
    ultimos = results
    const { text, tone, tooltip } = summarize(results)
    await orca.host.call('statusBar.update', { id: STATUS_ID, text, tone, tooltip })

    // Solo avisa de los que se caen mientras Orca está abierto, no de los que ya estaban abajo
    // ni de los que se están relanzando a propósito.
    const fallen = results.filter(r => !r.up && previouslyUp.has(r.name) && !corriendo.has(r.name))
    if (!first && fallen.length > 0) {
      await orca.host.call('notifications.show', {
        title: 'Servicio caído',
        body: fallen.map(r => `${r.name}: ${r.detail}`).join(', '),
      }).catch(() => undefined)
    }
    previouslyUp = new Set(results.filter(r => r.up).map(r => r.name))
    first = false
    return text
  }

  const estado = (): EstadoServicios => ({
    resultados: ultimos,
    totalServicios: servicios.length,
    carpetaRaiz: carpetaRaiz(),
    problemaRaiz,
    trabajos: [...corriendo.values()],
    lote: lote ? { ...lote } : null,
    actualizandoRepos,
    revisandoRepos: [...revisando.keys()],
    errores: Object.fromEntries([...lecturas]
      .filter(([, l]) => l.lector.total > 0)
      .map(([name, l]) => [name, { total: l.lector.total, firma: l.lector.firma }])),
    versionRepos,
    avisoServicios,
    avisoRepos,
  })

  const archivosDe = (raiz: string) => ({
    leer: (repo: string, ruta: string) => readFile(`${raiz}\\${repo}\\${ruta}`, 'utf8').catch(() => null),
    existe: (repo: string, ruta: string) => existe(`${raiz}\\${repo}\\${ruta}`),
  })

  /**
   * Docker si el contenedor de la app está corriendo; si no, `dotnet run`/`npm` cuando se sabe su
   * puerto, y si no, Docker. Sin Docker instalado o con Docker Desktop apagado, cuenta como no corriendo.
   */
  /**
   * Todos los contenedores de compose, corriendo o detenidos (los detenidos conservan sus etiquetas y
   * dicen de qué compose salieron). Se pregunta a Docker y no a `docker compose ps`, que falla si al
   * .env le falta una variable obligatoria. Sin Docker o con el daemon apagado, no hay ninguno.
   */
  /** null si Docker no respondió: no es lo mismo que no tener contenedores. */
  const leerDocker = async (): Promise<Contenedor[] | null> => {
    try {
      const ids = (await ejecutar('docker', ['ps', '-a', '-q', '--filter', 'label=com.docker.compose.service'], DOCKER_TIMEOUT_MS))
        .split(/\s+/).filter(Boolean)
      if (ids.length === 0) return []
      return leerContenedores(await ejecutar('docker', ['inspect', '--format', FORMATO_INSPECT, ...ids], DOCKER_TIMEOUT_MS))
    } catch {
      return null
    }
  }

  /** Lo detectado, con lo que el dev fijó a mano encima. */
  const conModoReal = async (r: RepoDetectado, contenedores: Contenedor[]): Promise<RepoDetectado> =>
    aplicarAjuste(await conModoDetectado(r, contenedores), ajustesServicio[r.carpeta])

  /** Las reglas están en `elegirModo`; aquí solo se junta lo observado. */
  const conModoDetectado = async (r: RepoDetectado, contenedores: Contenedor[]): Promise<RepoDetectado> => {
    const c = contenedorDeRepo(r, contenedores)
    const conDocker = c && r.tipo ? conContenedor(r, c) : r
    if (!conDocker.docker) return conDocker
    // Solo hace falta mirar el puerto local cuando el contenedor existe pero está detenido.
    const localResponde = c && !c.corriendo && conDocker.local
      ? (await checkService({
        name: r.nombre,
        url: `http://localhost:${conDocker.local}${r.tipo === 'dotnet' ? '/health' : '/'}`,
      }, fetcher)).up
      : false
    return conModo(conDocker, elegirModo({
      contenedor: !c ? 'ninguno' : c.corriendo ? 'corriendo' : 'detenido',
      tieneLocal: conDocker.local !== null,
      localResponde,
    }))
  }

  /** Los repos tal como salen de sus archivos, sin Docker: cada detección de modo parte de aquí. */
  let base: RepoDetectado[] = []
  /** Docker no respondió la última vez que se le preguntó; el sondeo vuelve a intentarlo. */
  let dockerPendiente = false

  const conModos = async (repos: RepoDetectado[], contenedores: Contenedor[]) =>
    (await Promise.all(repos.map(r => conModoReal(r, contenedores)))).sort((a, b) => a.nombre.localeCompare(b.nombre))

  const descubrir = async (raiz: string) => {
    const carpetas = await readdir(raiz).catch(() => [] as string[])
    base = (await Promise.all(carpetas.map(c => detectar(c, archivosDe(raiz))))).filter((r): r is RepoDetectado => r !== null)
    const contenedores = await leerDocker()
    dockerPendiente = contenedores === null
    return conModos(base, contenedores ?? [])
  }

  /**
   * Si Docker no respondió al arrancar (Docker Desktop levantando, consulta lenta), los servicios quedan
   * con el puerto del compose del repo o de launchSettings, que puede no ser el del contenedor real.
   * Mientras eso pase o haya alguno abajo, se vuelve a preguntar en cada sondeo.
   */
  const redetectarModos = async () => {
    if (base.length === 0 || corriendo.size > 0 || lote) return
    if (!dockerPendiente && ultimos.length > 0 && ultimos.every(r => r.up)) return
    const contenedores = await leerDocker()
    if (contenedores === null) {
      dockerPendiente = true
      return
    }
    dockerPendiente = false
    const nuevos = await conModos(base, contenedores)
    const antes = JSON.stringify(servicios)
    detectados = nuevos
    mostrados = mostrados.map(m => nuevos.find(n => n.carpeta === m.carpeta) ?? m)
    armarServicios()
    if (JSON.stringify(servicios) !== antes) versionRepos++
  }

  const armarServicios = () => {
    servicios = mostrados.map(r => servicioDe(r, ajustesServicio[r.carpeta])).filter((s): s is Service => s !== null)
  }

  /** Antes de actuar se vuelve a preguntar el modo: pudo pasar de Docker a dotnet run o al revés. */
  const servicioActual = async (carpetaRepo: string): Promise<Service | undefined> => {
    const original = base.find(r => r.carpeta === carpetaRepo)
    const contenedores = original ? await leerDocker() : null
    // Si Docker no responde, se actúa con lo último que se supo en vez de suponer que no hay contenedores.
    if (original && contenedores) {
      const repo = await conModoReal(original, contenedores)
      mostrados = mostrados.map(r => (r.carpeta === carpetaRepo ? repo : r))
      detectados = detectados.map(r => (r.carpeta === carpetaRepo ? repo : r))
      armarServicios()
    }
    return servicios.find(s => s.repo === carpetaRepo)
  }

  let problemaRaiz: string | null = null
  /** Lee los ajustes, recorre la raíz y arma la lista de servicios; corre al activar y al cambiar Settings. */
  const cargarRaiz = async () => {
    const ajustes = await orca.settings.get().catch(() => ({} as Record<string, unknown>))
    const valor = normalizarRaiz(ajustes.carpetaRaiz)
    ajustesServicio = leerAjustes(ajustes.ajustesServicio)
    revisionReposMs = leerRevisionRepos(ajustes.revisionRepos)
    problemaRaiz = null
    if (!valor) base = []
    detectados = valor ? await descubrir(valor) : []
    if (valor && detectados.length === 0) {
      problemaRaiz = `No encontré repos git en "${valor}". Revisa la carpeta raíz en Settings.`
      fijarRaiz('')
    } else {
      fijarRaiz(valor)
    }
    mostrados = visibles(detectados, leerElegidos(ajustes.reposElegidos))
    armarServicios()
    versionRepos++
    await refresh().catch(() => undefined)
  }
  orca.settings.onDidChange(() => void cargarRaiz())

  const configuracion = (): Configuracion => ({
    carpetaRaiz: carpetaRaiz(),
    detectados: detectados.map(r => ({ ...r, elegido: mostrados.some(m => m.carpeta === r.carpeta) })),
  })
  // El panel puede pedir datos antes de que termine la primera lectura del ajuste.
  const raizLista = cargarRaiz()

  const esperarPrompt = async (handle: string) => {
    const limite = Date.now() + PROMPT_TIMEOUT_MS
    while (Date.now() < limite) {
      await esperar(1_000)
      const leido = await orcaCli(['terminal', 'read', '--terminal', handle, '--limit', '5'])
      if (enPrompt(leido.terminal?.tail ?? [])) return
    }
    throw new Error('el servicio no se detuvo a tiempo; revisa su terminal')
  }

  /** Espera /health; si el comando terminó antes (falló un paso), deja de esperar y trae el error. */
  /**
   * Con `dotnet run`/`npm` el comando no termina mientras el servicio corre: si aparece la marca de fin
   * es que falló. Con Docker el comando sí termina, y hasta entonces el contenedor viejo puede seguir
   * respondiendo /health; por eso primero se espera la marca y recién después el /health.
   */
  const esperarArriba = async (service: Service, handle: string | null, id: string, timeoutMs: number) => {
    const limite = Date.now() + timeoutMs
    let terminoBien = false
    while (Date.now() < limite) {
      await esperar(3_000)
      if (handle && !terminoBien) {
        const tail: string[] = (await orcaCli(['terminal', 'read', '--terminal', handle, '--limit', '60'])).terminal?.tail ?? []
        const marca = leerMarca(tail, id)
        if (marca === 'error' || (marca === 'ok' && service.modo === 'local')) {
          const antes = tail.slice(0, tail.findIndex(l => l.includes(`[entorno] ${marca} ${id}`)))
          return { up: false, error: ultimoError(antes) ?? 'el comando terminó sin levantar el servicio' }
        }
        terminoBien = marca === 'ok'
        if (service.modo === 'docker' && !terminoBien) continue
      }
      if ((await checkService(service, fetcher)).up) return { up: true, error: null }
    }
    return { up: false, error: `no respondió en ${Math.round(timeoutMs / 60_000)} min; revisa su terminal` }
  }

  /**
   * Terminales abiertas en otro workspace para un repo que no está agregado en Orca. Se buscan por
   * handle porque su carpeta es la del workspace que las aloja, no la del repo.
   */
  const terminalesPrestadas = new Map<string, string>()

  /** Workspace donde alojar la terminal de un repo que no está agregado en Orca: el de la raíz o el activo. */
  const workspaceDeRespaldo = async (): Promise<string> => {
    try {
      const normal = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
      const { workspaces } = await orca.host.call('workspace.list', {})
      const ws = workspaces.find(w => normal(w.path) === normal(carpetaRaiz()))
      if (ws) return ws.id.startsWith('folder:') ? ws.id : `id:${ws.id}`
    } catch {
      // Sin la lista se usa el activo.
    }
    return 'active'
  }

  /**
   * La terminal donde el dev ya levantó el servicio a mano, en cualquier workspace: sin esto se abre
   * otra y el servicio queda corriendo dos veces (o choca por el puerto). Se descartan las de agentes
   * y las que pertenecen al workspace de otro repo.
   */
  const buscarTerminalAbierta = async (terminals: TerminalListada[], service: Service): Promise<string | null> => {
    const deOtroRepo = (t: TerminalListada) => !!t.worktreePath && mostrados.some(r => {
      const otro = servicios.find(s => s.repo === r.carpeta)
      return r.carpeta !== service.repo && otro && terminalDelRepo([t], otro) !== null
    })
    const candidatas = terminals.filter(t => !t.agentIdentity && !deOtroRepo(t))
    for (const t of candidatas) {
      try {
        const leido = await orcaCli(['terminal', 'read', '--terminal', t.handle, '--limit', '800'])
        if (esTerminalDelServicio(leido.terminal?.tail ?? [], service)) {
          terminalesPrestadas.set(service.repo, t.handle)
          return t.handle
        }
      } catch {
        // Una terminal que no se puede leer no es candidata.
      }
    }
    return null
  }

  /**
   * El proceso local (no de Docker) que escucha en el puerto del servicio. Sirve cuando el dev lo
   * levantó en una terminal que no se pudo reconocer: hay que detenerlo antes de levantarlo en otra.
   */
  const procesoEnPuerto = async (puerto: number): Promise<{ pid: number; nombre: string } | null> => {
    try {
      // `ports` exige un workspace aunque se pida --all, y el worker no corre dentro de ninguno.
      let selector = await workspaceDeRespaldo()
      if (selector === 'active') {
        const { workspaces } = await orca.host.call('workspace.list', {})
        if (!workspaces[0]) return null
        selector = workspaces[0].id.startsWith('folder:') ? workspaces[0].id : `id:${workspaces[0].id}`
      }
      const { ports } = await orcaCli(['ports', '--all', '--worktree', selector]) as {
        ports: { port: number; pid?: number; processName?: string; kind?: string }[]
      }
      const p = ports.find(x => x.port === puerto && x.pid && x.kind !== 'container' && !/docker|wslrelay|vpnkit/i.test(x.processName ?? ''))
      return p ? { pid: p.pid!, nombre: p.processName ?? 'proceso' } : null
    } catch {
      return null
    }
  }

  const crearTerminal = async (service: Service, titulo: string, comando: string): Promise<string | null> => {
    try {
      const creada = await orcaCli(['terminal', 'create', '--worktree', `path:${carpeta(service)}`, '--title', titulo, '--command', comando])
      return creada.terminal?.handle ?? null
    } catch (error) {
      if (!mensaje(error).includes('selector_not_found')) throw error
    }
    // El repo no está agregado en Orca: la terminal va en otro workspace y entra a la carpeta del repo.
    const enCarpeta = `Set-Location -LiteralPath '${carpeta(service).replace(/'/g, "''")}'; ${comando}`
    const creada = await orcaCli(['terminal', 'create', '--worktree', await workspaceDeRespaldo(), '--title', titulo, '--command', enCarpeta])
    const handle: string | null = creada.terminal?.handle ?? null
    if (handle) terminalesPrestadas.set(service.repo, handle)
    return handle
  }

  /**
   * Pregunta solo por el workspace del repo, con sus pestañas guardadas: una terminal restaurada que
   * aún no se reconecta no sale en la lista general, y sin esto se abría otra al lado.
   */
  const terminalGuardadaDelRepo = async (service: Service): Promise<string | null> => {
    try {
      const r = await orcaCli([
        'terminal', 'list', '--worktree', `path:${carpeta(service)}`, '--limit', '1000', '--include-visual-layouts',
      ]) as { terminals?: TerminalListada[]; visualLayouts?: unknown }
      return elegirTerminalDelRepo(r.terminals ?? [], panelesDelLayout(r.visualLayouts), service)
    } catch {
      // El repo no está agregado en Orca (selector_not_found): se sigue con las demás búsquedas.
      return null
    }
  }

  /** La terminal donde correr el servicio y cómo se encontró; null si habría que crear una. */
  const ubicarTerminal = async (service: Service) => {
    // Sin --limit, Orca puede recortar la lista cuando hay muchas terminales (agentes) abiertas.
    const { terminals } = await orcaCli(['terminal', 'list', '--limit', '1000']) as { terminals: (TerminalListada & { title?: string })[] }
    const titulo = (handle: string) => terminals.find(t => t.handle === handle)?.title ?? handle
    const delRepo = terminalDelRepo(terminals, service) ?? await terminalGuardadaDelRepo(service)
    if (delRepo) return { handle: delRepo, via: 'workspace' as const, titulo: titulo(delRepo) }
    const prestada = terminalesPrestadas.get(service.repo)
    if (prestada && terminals.some(t => t.handle === prestada)) return { handle: prestada, via: 'anterior' as const, titulo: titulo(prestada) }
    const abierta = await buscarTerminalAbierta(terminals, service)
    return abierta ? { handle: abierta, via: 'contenido' as const, titulo: titulo(abierta) } : null
  }

  /**
   * Por servicio: de dónde se lee (`term:<handle>` o `docker:<id>`), hasta dónde se leyó y los errores.
   * Si la fuente cambia (otra terminal, contenedor recreado) se empieza de cero.
   */
  const lecturas = new Map<string, {
    fuente: string
    cursor: number | null
    sinCursor: boolean
    desde: string | null
    lector: LectorErrores
  }>()
  const lecturaDe = (name: string, fuente: string) => {
    let l = lecturas.get(name)
    if (!l || l.fuente !== fuente) {
      l = { fuente, cursor: null, sinCursor: false, desde: null, lector: new LectorErrores() }
      lecturas.set(name, l)
    }
    return l
  }
  const ultimaBusqueda = new Map<string, number>()
  let leyendoErrores = false

  const terminalParaErrores = async (service: Service, terminals: TerminalListada[]) => {
    const delRepo = terminalDelRepo(terminals, service)
    if (delRepo) return delRepo
    const prestada = terminalesPrestadas.get(service.repo)
    if (prestada && terminals.some(t => t.handle === prestada)) return prestada
    const anterior = lecturas.get(service.name)?.fuente.replace(/^term:/, '')
    if (anterior && terminals.some(t => t.handle === anterior)) return anterior
    if (Date.now() - (ultimaBusqueda.get(service.name) ?? 0) < BUSQUEDA_TERMINAL_MS) return null
    ultimaBusqueda.set(service.name, Date.now())
    return buscarTerminalAbierta(terminals, service)
  }

  /** Solo lo que salió desde la lectura anterior; la primera vez, lo que la terminal conserva. */
  const leerErroresDe = async (service: Service, terminals: TerminalListada[]) => {
    const handle = await terminalParaErrores(service, terminals)
    if (!handle) return void lecturas.delete(service.name)
    const l = lecturaDe(service.name, `term:${handle}`)
    // Sin cursores, cada lectura repetiría lo ya leído y contaría los errores dos veces.
    if (l.sinCursor) return
    for (let pagina = 0; pagina < PAGINAS_ERRORES; pagina++) {
      const args = ['terminal', 'read', '--terminal', handle, '--limit', l.cursor === null ? '800' : '500']
      if (l.cursor !== null) args.push('--cursor', String(l.cursor))
      const { terminal } = await orcaCli(args) as {
        terminal?: { tail?: string[]; nextCursor?: number | null; latestCursor?: number; limited?: boolean }
      }
      l.lector.agregar(terminal?.tail ?? [])
      if (terminal?.nextCursor == null) {
        l.sinCursor = true
        return
      }
      l.cursor = terminal.nextCursor
      if (!terminal.limited || terminal.nextCursor === terminal.latestCursor) return
    }
  }

  /** En Docker los logs no pasan por una terminal: se piden al contenedor, solo lo posterior a la última línea leída. */
  const leerErroresDocker = async (service: Service) => {
    const docker = mostrados.find(r => r.carpeta === service.repo)?.docker
    if (!docker) return void lecturas.delete(service.name)
    const filtros = ['--filter', `label=com.docker.compose.service=${docker.servicio}`]
    if (docker.proyecto) filtros.push('--filter', `label=com.docker.compose.project=${docker.proyecto}`)
    const id = (await ejecutar('docker', ['ps', '-q', ...filtros], DOCKER_TIMEOUT_MS)).split(/\s+/).filter(Boolean)[0]
    // Detenido: se conservan los errores que tenía, que explican por qué se cayó.
    if (!id) return
    const l = lecturaDe(service.name, `docker:${id}`)
    const args = ['logs', '--timestamps', ...(l.desde ? ['--since', l.desde] : ['--tail', '800']), id]
    const { stdout, stderr } = await ejecutarConStderr('docker', args, DOCKER_TIMEOUT_MS)
    const { lineas, hasta } = lineasDocker(stdout, stderr, l.desde)
    l.lector.agregar(lineas)
    l.desde = hasta
  }

  const leerErrores = async () => {
    if (leyendoErrores || !carpetaRaiz()) return
    leyendoErrores = true
    try {
      for (const name of [...lecturas.keys()]) if (!servicios.some(s => s.name === name)) lecturas.delete(name)
      const enDocker = servicios.filter(s => s.modo === 'docker')
      for (const service of enDocker) await leerErroresDocker(service).catch(() => undefined)
      const locales = servicios.filter(s => s.modo === 'local')
      if (locales.length === 0) return
      const { terminals } = await orcaCli(['terminal', 'list', '--limit', '1000']) as { terminals: TerminalListada[] }
      for (const service of locales) await leerErroresDe(service, terminals).catch(() => undefined)
    } catch {
      // Sin la lista de terminales no hay qué leer; se intenta en el próximo ciclo.
    } finally {
      leyendoErrores = false
    }
  }

  /** Corta lo que corre en la terminal del servicio y lanza `comando` ahí, a la vista. */
  const correrEnTerminal = async (service: Service, comandoBase: string, timeoutMs: number) => {
    const id = Date.now().toString(36)
    const comando = INICIO_COMANDO + comandoBase + marcaFin(id)
    const titulo = tituloTerminal(service)
    let handle = (await ubicarTerminal(service))?.handle ?? null

    let nota: string | null = null
    if (!handle) {
      // Corre en una terminal que no se reconoció: se detiene para no dejarlo dos veces ni chocar por el puerto.
      const previo = service.modo === 'local' ? await procesoEnPuerto(service.port) : null
      if (previo) {
        await ejecutar('taskkill', ['/PID', String(previo.pid), '/T', '/F'], CLI_TIMEOUT_MS).catch(() => '')
        nota = `Estaba corriendo en otra terminal (${previo.nombre}); lo detuve ahí y lo levanté en «${titulo}».`
      }
      // Rastro para la próxima vez que aparezca una terminal de más: qué había cuando se decidió crear.
      const { terminals } = await orcaCli(['terminal', 'list', '--limit', '1000']).catch(() => ({ terminals: [] }))
      console.error(`${service.name}: sin terminal reconocida, creo una. Había ${terminals.length}: ${
        (terminals as (TerminalListada & { title?: string })[]).map(t => `${t.title ?? t.handle} [${t.worktreePath ?? '-'}${t.agentIdentity ? ', agente' : ''}]`).join('; ')}`)
      handle = await crearTerminal(service, titulo, comando)
    } else {
      // Ctrl+C sin Enter se escribe tal cual en la terminal.
      await orcaCli(['terminal', 'send', '--terminal', handle, '--text', '\u0003'])
      await esperarPrompt(handle)
      await orcaCli(['terminal', 'rename', '--terminal', handle, '--title', titulo])
      await orcaCli(['terminal', 'send', '--terminal', handle, '--text', comando, '--enter'])
    }
    return { ...(await esperarArriba(service, handle, id, timeoutMs)), nota }
  }

  /** Detiene el servicio sin volver a levantarlo; devuelve cómo lo hizo, o null si no había nada corriendo. */
  const detenerServicio = async (service: Service): Promise<string | null> => {
    if (service.modo === 'docker' && service.compose) {
      const docker = mostrados.find(r => r.carpeta === service.repo)?.docker
      const filtros = ['--filter', `label=com.docker.compose.service=${service.compose.servicio}`]
      if (docker?.proyecto) filtros.push('--filter', `label=com.docker.compose.project=${docker.proyecto}`)
      const ids = (await ejecutar('docker', ['ps', '-q', ...filtros], DOCKER_TIMEOUT_MS)).split(/\s+/).filter(Boolean)
      if (ids.length === 0) return null
      await ejecutar('docker', ['stop', ...ids], DETENER_TIMEOUT_MS)
      return 'contenedor detenido'
    }
    const terminal = await ubicarTerminal(service)
    if (terminal) {
      await orcaCli(['terminal', 'send', '--terminal', terminal.handle, '--text', '\u0003'])
      await esperarPrompt(terminal.handle)
      return `detenido en «${terminal.titulo}»`
    }
    const previo = await procesoEnPuerto(service.port)
    if (!previo) return null
    await ejecutar('taskkill', ['/PID', String(previo.pid), '/T', '/F'], CLI_TIMEOUT_MS)
    return `corría en una terminal que no reconocí (${previo.nombre}); terminé el proceso`
  }

  /** Marca el servicio como ocupado (sin aviso de caída) mientras corre `tarea`. */
  const conServicio = async <T>(trabajo: Trabajo, tarea: () => Promise<T>) => {
    corriendo.set(trabajo.servicio, trabajo)
    // Los errores eran del proceso que se va a detener.
    lecturas.get(trabajo.servicio)?.lector.limpiar()
    try {
      return await tarea()
    } finally {
      corriendo.delete(trabajo.servicio)
      await refresh().catch(() => undefined)
    }
  }

  const mensaje = (error: unknown) => (error instanceof Error ? error.message : String(error))

  const git = (dir: string, args: string[]) => ejecutar('git', ['-C', dir, ...args], CLI_TIMEOUT_MS).then(s => s.trim())
  // Sin trim: "porcelain" empieza con espacio en los modificados sin agregar ( M archivo).
  const modificadosEn = async (dir: string) =>
    archivosDeStatus(await ejecutar('git', ['-C', dir, 'status', '--porcelain'], CLI_TIMEOUT_MS))

  /** La rama a la que se cambió desde el panel, mientras el estado de los repos todavía no la refleja. */
  const ramaCambiada = new Map<string, string>()
  /** Repos que se están revisando solos (tras cambiar de rama), con cuántas revisiones tienen en cola. */
  const revisando = new Map<string, number>()

  // Todas las corridas del script escriben el mismo estado-actual.json: van de a una.
  let colaScript: Promise<unknown> = Promise.resolve()
  const enCola = <T>(tarea: () => Promise<T>): Promise<T> => {
    const resultado = colaScript.then(tarea, tarea)
    colaScript = resultado.catch(() => undefined)
    return resultado
  }

  const actualizarRepos = async () => {
    actualizandoRepos = true
    try {
      await enCola(() => correrScript(carpetasMostradas()))
      ramaCambiada.clear()
    } finally {
      actualizandoRepos = false
      versionRepos++
    }
  }

  /** Solo ese repo: el resto del panel sigue disponible mientras tanto. */
  const revisarRepo = async (repo: string, rama: string) => {
    revisando.set(repo, (revisando.get(repo) ?? 0) + 1)
    try {
      await enCola(() => correrScript([repo], true))
    } finally {
      const quedan = (revisando.get(repo) ?? 1) - 1
      if (quedan > 0) revisando.set(repo, quedan)
      else revisando.delete(repo)
      // Si entretanto se cambió a otra rama, esa revisión todavía está pendiente.
      if (ramaCambiada.get(repo) === rama) ramaCambiada.delete(repo)
      versionRepos++
    }
  }

  const reposOcupados = () => lote !== null || actualizandoRepos

  /** Un repo sin servicio no tiene terminal: el pull se hace aquí mismo. */
  const traerUno = async (repo: RepoDetectado, plan: PlanTraerDev): Promise<{ ok: boolean; texto: string }> => {
    const nombre = repo.nombre
    if (corriendo.has(nombre)) return { ok: false, texto: `${nombre} estaba ocupado; no se trajo nada` }

    // El estado puede tener horas: se revisa el repo de nuevo antes de tocarlo.
    const dir = `${carpetaRaiz()}\\${repo.carpeta}`
    try {
      const rama = await git(dir, ['branch', '--show-current'])
      if (rama !== 'dev') return { ok: false, texto: `${nombre} ahora está en ${rama}; no se trajo nada` }
      const modificados = await modificadosEn(dir)
      if (modificados.length) {
        await git(dir, ['fetch', 'origin', 'dev', '--quiet']).catch(() => '')
        const entrantes = (await git(dir, ['diff', '--name-only', 'dev...origin/dev'])).split(/\r?\n/).filter(Boolean)
        const chocan = choques(modificados, entrantes)
        if (chocan.length) {
          return { ok: false, texto: `${nombre}: tus cambios en ${chocan.slice(0, 3).join(', ')}${chocan.length > 3 ? '…' : ''} chocan con dev; no se trajo nada` }
        }
      }
    } catch (error) {
      return { ok: false, texto: `${nombre}: no se pudo revisar git: ${mensaje(error)}` }
    }

    const service = await servicioActual(repo.carpeta)
    if (!service) {
      try {
        await ejecutar('git', ['-C', dir, 'pull', '--ff-only', 'origin', 'dev'], TRAER_DEV_TIMEOUT_MS)
        return { ok: true, texto: `${nombre} al día con dev.` }
      } catch (error) {
        return { ok: false, texto: `${nombre}: ${mensaje(error)}` }
      }
    }

    const r = await conServicio({ servicio: service.name, tipo: 'traerDev' }, async () => {
      try {
        return await correrEnTerminal(service, comandoTraerDev(service, plan), TRAER_DEV_TIMEOUT_MS)
      } catch (error) {
        return { up: false, error: mensaje(error), nota: null }
      }
    })
    const avisoConfig = plan.configuracion ? ' Cambió algún appsettings: revisa si necesitas ajustar el tuyo.' : ''
    const nota = r.nota ? ` ${r.nota}` : ''
    return r.up
      ? { ok: true, texto: `${service.name} al día con dev y arriba.${avisoConfig}${nota}` }
      : { ok: false, texto: `${service.name}: ${r.error}${nota}` }
  }

  orca.commands.register('entorno.verificar', () => refresh())

  /** Lo mismo que el plugin usaría al actuar, pero solo para mostrarlo: no corre nada en las terminales. */
  orca.panels.handle('servicio.diagnostico', async ({ name }) => {
    await raizLista
    const elegido = servicioPorNombre(name)
    // Se vuelve a detectar para que el puerto y los comandos coincidan con los contenedores de ahora.
    const service = elegido ? await servicioActual(elegido.repo) : undefined
    const repo = mostrados.find(r => r.carpeta === service?.repo)
    if (!service || !repo || !repo.tipo) return { lineas: [`${name}: no es un servicio elegido.`] }

    const original = await detectar(repo.carpeta, archivosDe(carpetaRaiz()))
    const c = contenedorDeRepo(repo, (await leerDocker()) ?? [])
    const localResponde = !!(c && !c.corriendo && repo.local)
      && (await checkService({ name, url: `http://localhost:${repo.local}${repo.tipo === 'dotnet' ? '/health' : '/'}` }, fetcher)).up
    const health = await checkService(service, fetcher)
    const terminal = await ubicarTerminal(service).catch(() => null)

    const normal = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
    const { workspaces } = await orca.host.call('workspace.list', {}).catch(() => ({ workspaces: [] as { path: string; name: string }[] }))
    const repoEnOrca = workspaces.some(w => normal(w.path) === normal(carpeta(service)))
    const deLaRaiz = workspaces.find(w => normal(w.path) === normal(carpetaRaiz()))

    const fila = (await leerSnapshot(carpetasMostradas()))?.filas.find(f => f.carpeta === repo.carpeta)
    const porQueNo = !fila ? 'sin datos del repo; presiona Actualizar'
      : fila.rama !== 'dev' ? `está en la rama ${fila.rama}`
        : fila.atraso === 0 ? 'ya está al día con dev'
          : 'tienes cambios locales que chocan con dev (ver «Mod»)'

    const lineas = armarDiagnostico({
      nombre: name,
      carpeta: carpeta(service),
      tipo: repo.tipo,
      local: repo.local,
      composeRepo: original?.docker ? { servicio: original.docker.servicio, puerto: original.docker.puerto } : null,
      contenedor: c,
      localResponde,
      modo: service.modo,
      puerto: service.port,
      url: service.url,
      health: health.up ? 'responde' : health.detail,
      terminal: terminal ? { via: terminal.via, titulo: terminal.titulo } : null,
      repoEnOrca,
      workspaceRespaldo: deLaRaiz ? `el workspace «${deLaRaiz.name}»` : 'el workspace activo',
      procesoEnPuerto: !terminal && service.modo === 'local' ? await procesoEnPuerto(service.port) : null,
      reiniciar: comandoArranque(service),
      traerDev: fila?.traerDev ? comandoTraerDev(service, fila.traerDev) : null,
      porQueNoTraerDev: fila?.traerDev ? null : porQueNo,
      fijados: Object.keys(ajustesServicio[repo.carpeta] ?? {}) as ('modo' | 'puerto' | 'health' | 'arranque')[],
    })
    return { lineas }
  })

  /** Lo detectado sin ajustes, para mostrarlo como valor por defecto en «Configurar». */
  const detectadoSinAjuste = async (carpetaRepo: string) => {
    const original = await detectar(carpetaRepo, archivosDe(carpetaRaiz()))
    if (!original?.tipo) return null
    const repo = await conModoDetectado(original, (await leerDocker()) ?? [])
    const s = servicioDe(repo)
    return s ? { modo: s.modo, puerto: s.port, health: new URL(s.url).pathname, arranque: s.run } : null
  }

  orca.panels.handle('ajuste.get', async ({ name }) => {
    await raizLista
    const service = servicioPorNombre(name)
    if (!service) return null
    return {
      carpeta: service.repo,
      ajuste: ajustesServicio[service.repo] ?? {},
      detectado: await detectadoSinAjuste(service.repo),
      tieneDocker: !!mostrados.find(r => r.carpeta === service.repo)?.docker,
    }
  })

  orca.panels.handle('ajuste.guardar', async ({ carpeta: repo, ajuste }) => {
    await raizLista
    const limpio = ajuste ? limpiarAjuste(ajuste) : null
    const nuevos = { ...ajustesServicio }
    if (limpio) nuevos[repo] = limpio
    else delete nuevos[repo]
    await orca.settings.set('ajustesServicio', Object.keys(nuevos).length ? JSON.stringify(nuevos) : '')
    await cargarRaiz()
    return { guardado: limpio }
  })

  orca.panels.handle('diagnostico.copiar', async ({ texto }) => {
    // El panel no tiene portapapeles. pwsh -Command junta los argumentos sueltos con el script y los
    // interpreta como código (solo llegaba la primera línea), así que el texto va en base64.
    const base64 = btoa(Array.from(new TextEncoder().encode(texto), b => String.fromCharCode(b)).join(''))
    const script = `Set-Clipboard -Value ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${base64}')))`
    await ejecutar('pwsh', ['-NoProfile', '-Command', script], CLI_TIMEOUT_MS)
    return { copiado: true }
  })

  orca.panels.handle('servicios.get', async () => {
    await raizLista
    return estado()
  })

  orca.panels.handle('servicio.relanzar', async ({ name }) => {
    await raizLista
    if (!carpetaRaiz()) return { iniciado: false, detalle: SIN_RAIZ }
    const service = servicioPorNombre(name)
    if (!service) return { iniciado: false, detalle: `Servicio desconocido: ${name}` }
    if (corriendo.has(name)) return { iniciado: false, detalle: `${name} ya está ocupado` }

    avisoServicios = null
    const estabaAbajo = !ultimos.find(u => u.name === name)?.up
    void conServicio({ servicio: name, tipo: 'relanzar', estabaAbajo }, async () => {
      try {
        const actual = (await servicioActual(service.repo)) ?? service
        const r = await correrEnTerminal(actual, comandoArranque(actual), ARRANQUE_TIMEOUT_MS)
        const extra = r.nota ? [r.nota] : []
        avisoServicios = r.up
          ? { tone: 'success', lineas: [`${name} quedó arriba.`, ...extra] }
          : { tone: 'danger', lineas: [`${name}: ${r.error ?? 'no levantó'}`, ...extra] }
      } catch (error) {
        avisoServicios = { tone: 'danger', lineas: [`${name}: ${mensaje(error)}`] }
      }
    })
    return { iniciado: true }
  })

  orca.panels.handle('servicio.detener', async ({ name }) => {
    await raizLista
    if (!carpetaRaiz()) return { iniciado: false, detalle: SIN_RAIZ }
    const service = servicioPorNombre(name)
    if (!service) return { iniciado: false, detalle: `Servicio desconocido: ${name}` }
    if (corriendo.has(name)) return { iniciado: false, detalle: `${name} ya está ocupado` }

    avisoServicios = null
    void conServicio({ servicio: name, tipo: 'detener' }, async () => {
      try {
        const actual = (await servicioActual(service.repo)) ?? service
        const como = await detenerServicio(actual)
        const limite = Date.now() + DETENER_TIMEOUT_MS
        let arriba = (await checkService(actual, fetcher)).up
        while (arriba && Date.now() < limite) {
          await esperar(1_000)
          arriba = (await checkService(actual, fetcher)).up
        }
        // Dentro del trabajo, para que el refresco lo registre abajo sin avisar que se cayó.
        await refresh().catch(() => undefined)
        avisoServicios = arriba
          ? { tone: 'danger', lineas: [`${name} sigue respondiendo en :${actual.port}; revisa qué lo está corriendo.`] }
          : { tone: 'success', lineas: [como ? `${name} detenido: ${como}.` : `${name} no estaba corriendo.`] }
      } catch (error) {
        avisoServicios = { tone: 'danger', lineas: [`${name}: ${mensaje(error)}`] }
      }
    })
    return { iniciado: true }
  })

  orca.panels.handle('repos.migrar', async ({ carpeta: repo }) => {
    await raizLista
    if (!carpetaRaiz()) return { iniciado: false, detalle: SIN_RAIZ }
    if (reposOcupados()) return { iniciado: false, detalle: 'Ya hay otro trabajo con los repos en curso' }
    if (revisando.has(repo) || ramaCambiada.has(repo)) return { iniciado: false, detalle: 'Ese repo se está revisando tras cambiar de rama; espera unos segundos.' }
    const fila = (await leerSnapshot(carpetasMostradas()))?.filas.find(f => f.carpeta === repo)
    if (!fila?.migrar) return { iniciado: false, detalle: 'Ese repo no tiene migraciones pendientes en tu BD.' }
    const service = await servicioActual(repo)
    if (!service) return { iniciado: false, detalle: `${fila.repo} no se levanta desde aquí; corre en su carpeta: ${fila.migrar}` }
    if (corriendo.has(service.name)) return { iniciado: false, detalle: `${service.name} ya está ocupado` }

    avisoRepos = null
    const ef = fila.migrar
    void (async () => {
      const r = await conServicio({ servicio: service.name, tipo: 'migrar' }, async () => {
        try {
          return await correrEnTerminal(service, comandoMigrar(service, ef), TRAER_DEV_TIMEOUT_MS)
        } catch (error) {
          return { up: false, error: mensaje(error), nota: null }
        }
      })
      const nota = r.nota ? [r.nota] : []
      avisoRepos = r.up
        ? { tone: 'success', lineas: [`${service.name}: migraciones aplicadas y arriba.`, ...nota] }
        : { tone: 'danger', lineas: [`${service.name}: ${r.error ?? 'no levantó después de migrar'}`, 'Revisa su terminal.', ...nota] }
      // La BD cambió: se recalcula el estado para que «BD» lo refleje.
      if (!reposOcupados()) await actualizarRepos().catch(() => undefined)
    })()
    return { iniciado: true }
  })

  /** Uno a la vez: varios builds de .NET juntos dejan el equipo pegado. Si uno falla, sigue con el resto. */
  orca.panels.handle('repos.traer', async ({ carpetas }) => {
    await raizLista
    if (!carpetaRaiz()) return { iniciado: false, detalle: SIN_RAIZ }
    if (reposOcupados()) return { iniciado: false, detalle: 'Ya hay otro trabajo con los repos en curso' }

    const filas = (await leerSnapshot(carpetasMostradas()))?.filas ?? []
    const cola = carpetas.flatMap(c => {
      const repo = mostrados.find(r => r.carpeta === c)
      const plan = filas.find(f => f.carpeta === c)?.traerDev
      return repo && plan ? [{ repo, plan }] : []
    })
    if (cola.length === 0) return { iniciado: false, detalle: 'Ninguno de esos repos está en dev limpio y atrasado' }

    avisoRepos = null
    lote = { total: cola.length, hechos: 0, actual: cola[0].repo.carpeta }
    void (async () => {
      const resultados: { ok: boolean; texto: string }[] = []
      try {
        for (const [i, { repo, plan }] of cola.entries()) {
          lote = { ...lote!, hechos: i, actual: repo.carpeta }
          resultados.push(await traerUno(repo, plan))
        }
      } finally {
        // Se cierra antes de revisar los repos: con todos hechos, el panel mostraba «3 de 2» durante la revisión.
        lote = null
        const lineas = resultados.length > 1 ? resultados.map(r => `${r.ok ? '✓' : '✗'} ${r.texto}`) : resultados.map(r => r.texto)
        avisoRepos = { tone: resultados.every(r => r.ok) ? 'success' : 'danger', lineas }
      }
      await actualizarRepos().catch(() => undefined)
    })()
    return { iniciado: true }
  })

  orca.panels.handle('repos.get', async () => {
    await raizLista
    const s = await leerSnapshot(carpetasMostradas())
    if (!s || ramaCambiada.size === 0) return s
    // Hasta que termine la revisión, lo calculado para la rama anterior no vale: no se ofrece traer dev.
    return {
      ...s,
      filas: s.filas.map(f => {
        const rama = ramaCambiada.get(f.carpeta)
        return rama ? { ...f, rama, traerDev: null, migrar: null } : f
      }),
    }
  })

  const ramasDe = async (dir: string): Promise<RamasRepo> => {
    const [actual, locales, origenDev, stashes, cambios] = await Promise.all([
      git(dir, ['branch', '--show-current']),
      git(dir, ['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)', 'refs/heads']),
      git(dir, ['rev-parse', '--verify', '--quiet', 'refs/remotes/origin/dev']).then(() => true, () => false),
      git(dir, ['stash', 'list', '--format=%gd%x09%s']).catch(() => ''),
      modificadosEn(dir),
    ])
    const ramas = listaRamas(locales, origenDev)
    return { actual, ramas, cambios, conStash: ramas.filter(r => stashDeRama(stashes, r)) }
  }

  orca.panels.handle('rama.listar', async ({ carpeta: repo }) => {
    await raizLista
    if (!mostrados.some(r => r.carpeta === repo)) return { error: `${repo} no es un repo elegido.` }
    try {
      return await ramasDe(`${carpetaRaiz()}\\${repo}`)
    } catch (error) {
      return { error: `No se pudieron leer las ramas: ${mensaje(error)}` }
    }
  })

  orca.panels.handle('rama.cambiar', async ({ carpeta: repo, rama, stash }) => {
    await raizLista
    const fallo = (...lineas: string[]): CambioRama => ({ ok: false, lineas, chocan: [] })
    const detectado = mostrados.find(r => r.carpeta === repo)
    if (!detectado) return fallo(`${repo} no es un repo elegido.`)
    if (reposOcupados()) return fallo('Espera a que termine el trabajo con los repos en curso.')
    const service = servicios.find(s => s.repo === repo)
    if (service && corriendo.has(service.name)) return fallo(`${service.name} está ocupado; espera a que termine.`)
    if (revisando.has(repo)) return fallo(`${detectado.nombre} se está revisando; espera unos segundos.`)

    const dir = `${carpetaRaiz()}\\${repo}`
    const nombre = detectado.nombre
    let info: RamasRepo
    try {
      info = await ramasDe(dir)
    } catch (error) {
      return fallo(`${nombre}: no se pudo revisar git: ${mensaje(error)}`)
    }
    // Solo ramas de la lista: el nombre llega del panel y va como argumento de git.
    if (!info.ramas.includes(rama)) return fallo(`${nombre} no tiene la rama ${rama}.`)
    if (rama === info.actual) return fallo(`${nombre} ya está en ${rama}.`)

    const guardar = stash && info.cambios.length > 0
    if (guardar) {
      try {
        await git(dir, ['stash', 'push', '--include-untracked', '-m', mensajeStash(info.actual)])
      } catch (error) {
        return fallo(`${nombre}: no se pudieron guardar los cambios en stash: ${mensaje(error)}`)
      }
    }
    try {
      await git(dir, ['switch', rama])
    } catch (error) {
      const texto = mensaje(error)
      let devueltos = true
      if (guardar) {
        devueltos = await git(dir, ['stash', 'pop']).then(() => true, () => false)
      }
      const chocan = archivosQuePisa(texto)
      return {
        ok: false,
        lineas: [
          chocan.length
            ? `${nombre}: tus cambios en ${chocan.slice(0, 3).join(', ')}${chocan.length > 3 ? '…' : ''} chocan con ${rama}; no se cambió de rama.`
            : `${nombre}: no se pudo cambiar a ${rama}: ${texto}`,
          ...(devueltos ? [] : [`Tus cambios quedaron en stash («${mensajeStash(info.actual)}»); recupéralos con git stash pop.`]),
        ],
        chocan,
      }
    }

    const lineas = [`${nombre} ahora está en ${rama}.`]
    if (guardar) lineas.push(`Tus cambios de ${info.actual} quedaron en stash; vuelven solos al regresar a ${info.actual}.`)
    else if (info.cambios.length) lineas.push(`Tus cambios sin commit se vinieron a ${rama}.`)

    // Al volver a una rama que se dejó con cambios guardados, se recuperan si no hay nada encima.
    const guardado = stashDeRama(await git(dir, ['stash', 'list', '--format=%gd%x09%s']).catch(() => ''), rama)
    if (guardado) {
      // Si la rama avanzó desde el stash, el pop podría dejar marcas de conflicto: se deja a mano.
      const limpio = (await modificadosEn(dir).catch(() => ['?'])).length === 0
      const [base, head] = await Promise.all([git(dir, ['rev-parse', `${guardado}^1`]), git(dir, ['rev-parse', 'HEAD'])])
        .catch(() => ['', '-'])
      const recuperado = limpio && base === head && await git(dir, ['stash', 'pop', guardado]).then(() => true, () => false)
      lineas.push(recuperado
        ? `Recuperé los cambios que habías dejado en ${rama}.`
        : `Tienes cambios de ${rama} guardados en stash (${guardado}); no los recuperé solo porque podrían chocar. Usa git stash pop cuando quieras.`)
    }

    if (service) {
      lineas.push(detectado.tipo === 'angular' && service.modo === 'local'
        ? 'ng serve recompila solo con el código nuevo.'
        : service.modo === 'docker'
          ? `El contenedor de ${service.name} sigue con el código anterior: hay que reconstruirlo (docker compose up -d --build).`
          : `Reinicia ${service.name} con ↻ para que corra el código de ${rama}.`)
    }

    ramaCambiada.set(repo, rama)
    avisoRepos = { tone: 'success', lineas }
    versionRepos++
    // Atraso, migraciones y cambios cambian con la rama: se recalculan en segundo plano, solo para este repo.
    void revisarRepo(repo, rama).catch(() => undefined)
    return { ok: true, lineas, chocan: [] }
  })

  orca.panels.handle('errores.get', async ({ name }) => ({ errores: lecturas.get(name)?.lector.errores ?? [] }))
  orca.panels.handle('errores.limpiar', async ({ name }) => {
    lecturas.get(name)?.lector.limpiar()
    return { limpiado: true }
  })

  orca.panels.handle('aviso.cerrar', async ({ seccion }) => {
    if (seccion === 'servicios') avisoServicios = null
    else avisoRepos = null
    return { cerrado: true }
  })

  orca.panels.handle('config.get', async () => {
    await raizLista
    await cargarRaiz()
    return configuracion()
  })
  orca.panels.handle('config.elegir', async ({ carpetas: elegidas }) => {
    await raizLista
    await orca.settings.set('reposElegidos', guardarElegidos(elegidas))
    await cargarRaiz()
    // El estado anterior no tiene los repos recién agregados; se regenera solo si no hay otro trabajo.
    if (!reposOcupados() && carpetaRaiz()) void actualizarRepos().catch(() => undefined)
    return configuracion()
  })
  orca.panels.handle('repos.refresh', async () => {
    await raizLista
    if (!carpetaRaiz()) return { iniciado: false, detalle: SIN_RAIZ }
    if (reposOcupados()) return { iniciado: false, detalle: 'Ya hay otro trabajo con los repos en curso' }
    avisoRepos = null
    void actualizarRepos().catch(error => {
      avisoRepos = { tone: 'danger', lineas: [`Falló la actualización: ${mensaje(error)}`] }
    })
    return { iniciado: true }
  })
  // Un rechazo sin manejar termina el worker y Orca lo marca como caído: se registra y se sigue.
  const refrescar = () => void refresh().catch(error => console.error(`Falló la verificación: ${mensaje(error)}`))
  refrescar()
  // El estado también lo escribe la automatización de Orca (o el script a mano): si cambió, el panel recarga.
  let mtimeEstado: number | null = null
  const vigilarEstado = async () => {
    if (!carpetaRaiz()) return
    const info = await stat(estadoPath()).catch(() => null)
    if (!info) return
    if (mtimeEstado !== null && info.mtimeMs !== mtimeEstado) versionRepos++
    mtimeEstado = info.mtimeMs
  }
  void raizLista.then(vigilarEstado)
  void raizLista.then(leerErrores)
  timer = setInterval(() => {
    refrescar()
    void vigilarEstado()
    void leerErrores()
  }, INTERVAL_MS)

  // Se mide desde el último estado escrito, así un Actualizar a mano o un reinicio del worker no la adelantan.
  const revisarSiToca = async () => {
    if (revisionReposMs === null || !carpetaRaiz() || reposOcupados()) return
    const info = await stat(estadoPath()).catch(() => null)
    if (info && Date.now() - info.mtimeMs < revisionReposMs) return
    await actualizarRepos().catch(() => undefined)
  }
  void raizLista.then(revisarSiToca)
  timerRevision = setInterval(() => void revisarSiToca(), CHEQUEO_REVISION_MS)
}

export function deactivate(): void {
  if (timer) clearInterval(timer)
  if (timerRevision) clearInterval(timerRevision)
  timer = undefined
  timerRevision = undefined
}
