/** Qué hay que correr después del pull, según lo que llegó a origin/dev. */
export type PlanTraerDev = {
  restore: boolean
  npm: boolean
  /** Comando de dotnet ef para aplicar migraciones, o null si no hace falta. */
  migraciones: string | null
  /** Llegaron cambios de appsettings: no se corre nada, pero se avisa. */
  configuracion: boolean
  /** Archivos modificados en local que no chocan con lo que llega; el pull los conserva. */
  cambiosLocales: number
}

export type RepoRow = {
  repo: string
  /** Nombre de la carpeta del repo, que es la que conocen los servicios. */
  carpeta: string
  rama: string
  sinCommit: number
  atraso: number
  pendientesBd: number | null
  /** Texto para el hover de cada valor. */
  detalle: { sinCommit: string; atraso: string; bd: string }
  /** Solo en dev, sin cambios y atrasado; null si no se puede traer dev automáticamente. */
  traerDev: PlanTraerDev | null
  /** El `dotnet ef database update` del repo cuando la BD tiene migraciones pendientes; si no, null. */
  migrar: string | null
}

export type RepoSnapshot = {
  actualizadoEn: number
  filas: RepoRow[]
  avisos: string[]
}

export type ServiceResult = { name: string; up: boolean; detail: string }

/** Una carpeta git de la raíz y, si se puede levantar, cómo. */
export type RepoDetectado = {
  carpeta: string
  nombre: string
  tipo: 'dotnet' | 'angular' | null
  /** El puerto del modo en uso. */
  puerto: number | null
  /** Con `dotnet run` / `npm run start` (de launchSettings.json o angular.json). */
  local: number | null
  /**
   * El servicio de la app en Docker: el contenedor que exista (aunque venga de un compose general del
   * equipo) o, si no hay ninguno, el del docker-compose.yml del repo. `proyecto`/`archivos` vacíos
   * significan "el compose de la carpeta del repo".
   */
  docker: { servicio: string; puerto: number; proyecto: string | null; archivos: string[] } | null
  /** Cómo se levanta ahora: se decide preguntándole a Docker si el contenedor está corriendo. */
  modo: 'local' | 'docker' | null
}

export type Configuracion = {
  carpetaRaiz: string
  detectados: (RepoDetectado & { elegido: boolean })[]
}

/** Mismo tipo que en descubrir.ts; se repite aquí para no importar código del worker en el panel. */
export type AjusteServicio = {
  modo?: 'local' | 'docker'
  puerto?: number
  health?: string
  arranque?: string
}

export type EstadoAjuste = {
  carpeta: string
  ajuste: AjusteServicio
  detectado: { modo: 'local' | 'docker'; puerto: number; health: string; arranque: string } | null
  tieneDocker: boolean
}

/** Un servicio que el worker está reiniciando, deteniendo, al que le está trayendo dev o aplicando migraciones. */
export type Trabajo = {
  servicio: string
  tipo: 'relanzar' | 'detener' | 'traerDev' | 'migrar'
  /** Relanzar un servicio que estaba abajo: el panel lo nombra «Iniciando», no «Reiniciando». */
  estabaAbajo?: boolean
}

/** Traer dev de uno o varios repos, en secuencia. */
export type Lote = { total: number; hechos: number; actual: string }

export type Aviso = { tone: 'success' | 'danger'; lineas: string[] }

/** Un error leído de la terminal de un servicio; los repetidos se juntan en uno con `veces`. */
export type ErrorServicio = {
  id: number
  /** Categoría del log de .NET, «Compilación», «Excepción sin manejar» o «Angular». */
  categoria: string
  mensaje: string
  /** El bloque completo: la línea del log, el mensaje y la traza. */
  texto: string
  /** La última vez que apareció. */
  hora: number
  veces: number
}

/** Por servicio con errores: cuántos y una firma que cambia con cada error nuevo. */
export type ResumenErrores = { total: number; firma: string }

export type EstadoServicios = {
  resultados: ServiceResult[]
  /** Servicios elegidos; distingue "aún verificando" (resultados vacíos) de "no hay ninguno". */
  totalServicios: number
  /** Vacío mientras no se configure en Settings. */
  carpetaRaiz: string
  /** Hay un valor en Settings pero no se encontraron los repos ahí. */
  problemaRaiz: string | null
  trabajos: Trabajo[]
  lote: Lote | null
  actualizandoRepos: boolean
  /** Carpetas que se están revisando solas (tras cambiar de rama); no bloquean al resto. */
  revisandoRepos: string[]
  /** Por nombre de servicio; solo los que tienen errores. Local: de su terminal; Docker: de `docker logs`. */
  errores: Record<string, ResumenErrores>
  /** Sube cada vez que se regenera el estado de los repos, para que el panel lo vuelva a pedir. */
  versionRepos: number
  avisoServicios: Aviso | null
  avisoRepos: Aviso | null
}

/**
 * Las peticiones del panel se cortan a los 2 minutos y un pull con build tarda más, así que las
 * acciones largas solo se inician aquí y el panel sigue su avance con `servicios.get`.
 */
export type Inicio = { iniciado: boolean; detalle?: string }

/** Para el selector de rama de un repo. */
export type RamasRepo = {
  actual: string
  ramas: string[]
  /** Archivos con cambios sin commit en la rama actual. */
  cambios: string[]
  /** Ramas con cambios que el plugin guardó en stash al dejarlas; se recuperan al volver. */
  conStash: string[]
}

export type CambioRama = {
  ok: boolean
  lineas: string[]
  /** Archivos que git no quiso pisar: con stash sí se puede cambiar. */
  chocan: string[]
}

declare module 'orca' {
  interface PluginRequests {
    'servicios.get': { input: Record<string, never>; output: EstadoServicios }
    'servicio.relanzar': { input: { name: string }; output: Inicio }
    /** Local: Ctrl+C en su terminal (o taskkill si corre en una que no se reconoce). Docker: `docker stop`. */
    'servicio.detener': { input: { name: string }; output: Inicio }
    /** Qué detectó y qué haría el plugin con un servicio, sin correr nada. */
    'servicio.diagnostico': { input: { name: string }; output: { lineas: string[] } }
    'diagnostico.copiar': { input: { texto: string }; output: { copiado: boolean } }
    /** Lo fijado a mano para un servicio y lo que se detecta sin eso. */
    'ajuste.get': { input: { name: string }; output: EstadoAjuste | null }
    /** `ajuste` null (o todo vacío) vuelve el servicio a automático. */
    'ajuste.guardar': { input: { carpeta: string; ajuste: AjusteServicio | null }; output: { guardado: AjusteServicio | null } }
    'repos.traer': { input: { carpetas: string[] }; output: Inicio }
    'repos.get': { input: Record<string, never>; output: RepoSnapshot | null }
    /** Vuelve a recorrer la carpeta raíz; lo usa la vista "Elegir repos". */
    'config.get': { input: Record<string, never>; output: Configuracion }
    'config.elegir': { input: { carpetas: string[] }; output: Configuracion }
    'repos.refresh': { input: Record<string, never>; output: Inicio }
    /** Detiene el servicio, aplica las migraciones pendientes en su terminal y lo vuelve a levantar. */
    'repos.migrar': { input: { carpeta: string }; output: Inicio }
    'rama.listar': { input: { carpeta: string }; output: RamasRepo | { error: string } }
    /** `stash`: guarda los cambios sin commit antes de cambiar, para recuperarlos al volver. */
    'rama.cambiar': { input: { carpeta: string; rama: string; stash: boolean }; output: CambioRama }
    'aviso.cerrar': { input: { seccion: 'servicios' | 'repos' }; output: { cerrado: boolean } }
    'errores.get': { input: { name: string }; output: { errores: ErrorServicio[] } }
    'errores.limpiar': { input: { name: string }; output: { limpiado: boolean } }
  }
}
