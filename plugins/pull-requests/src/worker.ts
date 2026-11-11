import type { OrcaWorkerApi } from 'orca/worker'
import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import './protocol'
import type { EstadoPrs } from './protocol'
import { armarMio, leerCredencial, leerProyecto } from './azure'
import type { HiloApi, PrApi } from './azure'

const INTERVALO_MS = 120_000
const API = 'api-version=7.1'

const proceso = (globalThis as any).process as { env?: Record<string, string> } | undefined

// El worker corre sin APPDATA ni USERPROFILE, y Git Credential Manager los necesita para leer su almacén.
const PERFIL = proceso?.env?.USERPROFILE || homedir()
const entorno = () => ({
  ...proceso?.env,
  USERPROFILE: PERFIL,
  HOMEDRIVE: PERFIL.slice(0, 2),
  HOMEPATH: PERFIL.slice(2),
  APPDATA: proceso?.env?.APPDATA || `${PERFIL}\\AppData\\Roaming`,
  LOCALAPPDATA: proceso?.env?.LOCALAPPDATA || `${PERFIL}\\AppData\\Local`,
  // Que git no abra ventanas ni pregunte: si no hay credencial guardada, que falle.
  GIT_TERMINAL_PROMPT: '0',
  GCM_INTERACTIVE: 'never',
})

/**
 * La misma credencial con la que git clona y hace push (Git Credential Manager). Se pide en cada
 * consulta y no se guarda: así nadie tiene que crear ni pegar un token.
 */
function credencial(org: string): Promise<{ usuario: string; secreto: string }> {
  return new Promise((resolve, reject) => {
    const hijo = execFile('git', ['credential', 'fill'], { timeout: 20_000, windowsHide: true, env: entorno() }, (error, stdout) => {
      const cred = error ? null : leerCredencial(String(stdout))
      if (cred) resolve(cred)
      else reject(new Error(`No hay una credencial de Azure DevOps para ${org} en Git. Clona o haz pull de algún repo del proyecto una vez para guardarla.`))
    })
    hijo.stdin?.end(`protocol=https\nhost=dev.azure.com\npath=${org}\n\n`)
  })
}

const abrirEnNavegador = (url: string) => new Promise<void>((resolve, reject) => {
  execFile('explorer.exe', [url], { windowsHide: true, env: entorno() }, () => resolve())
  setTimeout(() => reject(new Error('no se pudo abrir')), 10_000)
})

let timer: ReturnType<typeof setInterval> | undefined

export default function activate(orca: OrcaWorkerApi): void {
  let estado: EstadoPrs = { estado: 'cargando', mios: [], actualizadoEn: null, error: null, actualizando: false }
  let yo: { org: string; id: string } | null = null

  const consultar = async () => {
    const proyecto = leerProyecto(await orca.settings.get('proyecto').catch(() => ''))
    if (!proyecto) {
      estado = { estado: 'sin-proyecto', mios: [], actualizadoEn: null, error: null, actualizando: false }
      return
    }
    estado = { ...estado, actualizando: true }
    try {
      const cred = await credencial(proyecto.org)
      const auth = `Basic ${btoa(`${cred.usuario}:${cred.secreto}`)}`
      const api = async <T>(ruta: string): Promise<T> => {
        const version = ruta.includes('api-version=') ? '' : `${ruta.includes('?') ? '&' : '?'}${API}`
        const r = await fetch(`${proyecto.base}/${ruta}${version}`, { headers: { Authorization: auth } })
        if (r.status === 401 || r.status === 203) throw new Error('Azure DevOps rechazó la credencial de Git: vuelve a iniciar sesión haciendo pull de algún repo.')
        if (!r.ok) throw new Error(`Azure DevOps respondió ${r.status}.`)
        return r.json() as Promise<T>
      }

      if (yo?.org !== proyecto.org) {
        // connectionData solo existe como preview: con 7.1 a secas responde 400.
        const datos = await api<{ authenticatedUser: { id: string } }>('_apis/connectionData?api-version=7.1-preview')
        yo = { org: proyecto.org, id: datos.authenticatedUser.id }
      }
      const p = encodeURIComponent(proyecto.proyecto)
      const { value: activos } = await api<{ value: PrApi[] }>(`${p}/_apis/git/pullrequests?searchCriteria.status=active&$top=500`)
      const mios = activos.filter(pr => pr.createdBy.id === yo!.id)
      const conHilos = await Promise.all(mios.map(async pr => {
        const { value: hilos } = await api<{ value: HiloApi[] }>(`${p}/_apis/git/repositories/${pr.repository.id}/pullRequests/${pr.pullRequestId}/threads`)
          .catch(() => ({ value: [] as HiloApi[] }))
        return armarMio(pr, activos, hilos, proyecto.base, proyecto.proyecto)
      }))
      estado = {
        estado: 'ok',
        mios: conHilos.sort((a, b) => b.creado - a.creado),
        actualizadoEn: Date.now(),
        error: null,
        actualizando: false,
      }
    } catch (error) {
      estado = { ...estado, estado: 'error', error: error instanceof Error ? error.message : String(error), actualizando: false }
    }
  }

  orca.settings.onDidChange(() => {
    yo = null
    void consultar()
  })

  orca.panels.handle('prs.get', () => estado)
  orca.panels.handle('prs.actualizar', () => {
    if (!estado.actualizando) void consultar()
    return { iniciado: true }
  })
  orca.panels.handle('pr.abrir', async ({ url }) => {
    // Solo URLs de Azure DevOps: el panel no debería poder abrir cualquier cosa.
    if (!/^https:\/\/dev\.azure\.com\//i.test(url)) return { abierto: false }
    await abrirEnNavegador(url).catch(() => undefined)
    return { abierto: true }
  })

  void consultar()
  timer = setInterval(() => void consultar(), INTERVALO_MS)
}

export function deactivate(): void {
  if (timer) clearInterval(timer)
  timer = undefined
}
