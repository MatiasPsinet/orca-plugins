import type { Contenedor } from './descubrir'

/** Todo lo que el plugin observó y decidió sobre un servicio; el worker lo junta y aquí se redacta. */
export type Observacion = {
  nombre: string
  carpeta: string
  tipo: 'dotnet' | 'angular'
  /** Puerto de launchSettings.json o angular.json; null si no hay. */
  local: number | null
  /** El servicio del docker-compose.yml del repo, si lo tiene. */
  composeRepo: { servicio: string; puerto: number } | null
  contenedor: Contenedor | null
  /** Solo se mira con el contenedor detenido. */
  localResponde: boolean
  modo: 'local' | 'docker'
  puerto: number
  url: string
  health: string
  terminal: { via: 'workspace' | 'anterior' | 'contenido'; titulo: string } | null
  repoEnOrca: boolean
  workspaceRespaldo: string
  procesoEnPuerto: { pid: number; nombre: string } | null
  reiniciar: string
  traerDev: string | null
  porQueNoTraerDev: string | null
  /** Qué valores vienen de «Configurar» y no de la detección. */
  fijados: ('modo' | 'puerto' | 'health' | 'arranque')[]
}

const NOMBRE_FIJADO = { modo: 'modo', puerto: 'puerto', health: 'ruta de health', arranque: 'comando de arranque' }

const ANCHO = 11
const fila = (clave: string, valor: string) => `${clave.padEnd(ANCHO)} ${valor}`
const sigue = (valor: string) => `${' '.repeat(ANCHO)} ${valor}`

/** El texto que se muestra y se copia: corto, una idea por línea, para pegarlo en un chat. */
export function armarDiagnostico(o: Observacion): string[] {
  const lineas = [`${o.nombre}: cómo lo detecté`, '', fila('Repo', o.carpeta)]
  if (o.fijados.length) {
    lineas.push(fila('Ajustes', `fijado a mano: ${o.fijados.map(f => NOMBRE_FIJADO[f]).join(', ')} (Configurar)`))
  }

  const fuentes = [
    o.local !== null ? (o.tipo === 'angular' ? `angular.json (:${o.local})` : `launchSettings.json (:${o.local})`) : null,
    o.composeRepo ? `docker-compose.yml del repo (${o.composeRepo.servicio} :${o.composeRepo.puerto})` : null,
    o.contenedor ? `contenedor "${o.contenedor.servicio}" del proyecto ${o.contenedor.proyecto}` : null,
  ].filter((f): f is string => f !== null)
  lineas.push(fila('Tipo', `${o.tipo === 'dotnet' ? '.NET' : 'Angular'}, por ${fuentes.join(' + ')}`))
  if (o.tipo === 'dotnet' && o.local === null) lineas.push(sigue('(sin launchSettings.json: está en el .gitignore)'))

  const porQue = o.fijados.includes('modo') ? 'fijado a mano en Configurar'
    : !o.contenedor
    ? o.modo === 'local' ? 'no hay contenedor de este servicio' : 'no hay contenedor ni launchSettings.json; usa el compose del repo'
    : o.contenedor.corriendo ? `el contenedor "${o.contenedor.servicio}" está corriendo`
      : o.modo === 'local' ? `el contenedor está detenido y el servicio responde en :${o.local}`
        : 'el contenedor está detenido (se vuelve a levantar en Docker)'
  lineas.push(fila('Modo', `${o.modo === 'docker' ? 'Docker' : 'local'}: ${porQue}`))
  if (o.contenedor) {
    lineas.push(sigue(`compose: ${o.contenedor.archivos.join(', ') || '(sin archivo)'}`))
  }

  lineas.push(fila('Puerto', `${o.puerto}${o.modo === 'docker' && o.contenedor ? ' (publicado por el contenedor)' : ''}`))
  lineas.push(fila('Health', `${o.url} → ${o.health}`))

  if (o.terminal) {
    const via = { workspace: 'la del workspace del repo', anterior: 'la que el plugin ya usó', contenido: 'reconocida por lo que muestra' }[o.terminal.via]
    lineas.push(fila('Terminal', `«${o.terminal.titulo}», ${via}`))
  } else if (o.repoEnOrca) {
    lineas.push(fila('Terminal', 'ninguna abierta; crearía una en el workspace del repo'))
  } else {
    lineas.push(fila('Terminal', `ninguna; el repo no está agregado en Orca → la crearía en ${o.workspaceRespaldo}`))
  }
  if (!o.terminal && o.modo === 'local' && o.procesoEnPuerto) {
    lineas.push(sigue(`ojo: en :${o.puerto} ya escucha ${o.procesoEnPuerto.nombre} (pid ${o.procesoEnPuerto.pid}); lo detendría antes`))
  }

  lineas.push(fila('Reiniciar', o.reiniciar))
  if (o.traerDev) lineas.push(fila('Traer dev', o.traerDev))
  else if (o.porQueNoTraerDev) lineas.push(fila('Traer dev', `no disponible: ${o.porQueNoTraerDev}`))
  return lineas
}
