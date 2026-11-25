// Panel PRs con el worker simulado (requests): token compartido y links al navegador.
import { afterEach, assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import type { EstadoPrs, PrMio } from './protocol'
import * as panelModule from './panel'

let panel: TestPanel | undefined
afterEach(async () => {
  await panel?.unmount()
  panel = undefined
})

const URL_PR = 'https://dev.azure.com/org/P/_git/repo/pullrequest'

const mio: PrMio = {
  id: 7,
  repo: 'repo',
  titulo: 'Mi PR',
  origen: 'HU-7',
  destino: 'dev',
  creado: Date.now(),
  borrador: false,
  conflictos: false,
  url: `${URL_PR}/7`,
  cola: [{ id: 5, titulo: 'Otro', autor: 'Ana', creado: Date.now(), url: `${URL_PR}/5` }],
  pendientes: []
}

const estado = (e: Partial<EstadoPrs>): EstadoPrs => ({ estado: 'ok', mios: [], actualizadoEn: Date.now(), error: null, actualizando: false, ...e })

test('sin token pide pegarlo y al guardarlo muestra los PR', async () => {
  let guardado = ''
  const host = mockHost({
    requests: {
      'prs.get': () => (guardado ? estado({ mios: [mio] }) : estado({ estado: 'sin-token' })),
      'token.save': ({ token }: { token: string }) => {
        guardado = token
        return { ok: true, value: null }
      }
    }
  })
  panel = await mount(panelModule, { host })
  await panel.type({ label: 'Personal Access Token' }, 'mi-pat')
  await panel.press({ text: 'Guardar token' })
  assert.equal(guardado, 'mi-pat')
  assert.equal(panel.find({ label: 'Personal Access Token' }), null)
  assert.ok(panel.find({ type: 'Text', text: '🔀 Mi PR' }))
  assert.deepEqual(panel.errors, [])
})

test('token vencido muestra el aviso y permite borrarlo', async () => {
  let borrado = false
  const host = mockHost({
    requests: {
      'prs.get': () => estado({ estado: borrado ? 'sin-token' : 'token-invalido' }),
      'token.clear': () => {
        borrado = true
        return { ok: true }
      }
    }
  })
  panel = await mount(panelModule, { host })
  assert.ok(panel.find({ type: 'Callout', label: 'Token inválido o vencido' }))
  await panel.press({ text: 'Borrar token' })
  assert.ok(borrado)
  assert.ok(panel.find({ type: 'Callout', label: 'Conecta Azure DevOps' }))
})

test('el número de mi PR y el de uno de la cola son links que los abren en el navegador', async () => {
  const host = mockHost({ requests: { 'prs.get': () => estado({ mios: [mio] }) } })
  panel = await mount(panelModule, { host })
  assert.ok(panel.find({ type: 'Text', text: /^#7 · / }))
  assert.ok(panel.find({ type: 'Text', text: /^↳ #5 · Ana · / }))
  await panel.press({ type: 'Link', text: '#7' })
  await panel.press({ type: 'Link', text: '#5' })
  assert.deepEqual((host.callsOf('shell.openExternal') as { url: string }[]).map((c) => c.url), [`${URL_PR}/7`, `${URL_PR}/5`])
  assert.deepEqual(panel.refusals, [])
})

test('el build validation fallido dice qué pipeline falló y abre su ejecución', async () => {
  const URL_BUILD = 'https://dev.azure.com/org/P/_build/results?buildId=4521'
  const conBuild: PrMio = {
    ...mio,
    builds: [
      { nombre: 'CI-Module-CRM', estado: 'fallido', obligatorio: true, url: URL_BUILD },
      { nombre: 'Lint', estado: 'en-curso', obligatorio: false, url: null }
    ]
  }
  const host = mockHost({ requests: { 'prs.get': () => estado({ mios: [conBuild] }) } })
  panel = await mount(panelModule, { host })
  assert.ok(panel.find({ type: 'Text', text: /^❌ CI-Module-CRM · falló$/ }))
  assert.ok(panel.find({ type: 'Text', text: /^🔄 Lint · en curso · opcional$/ }))
  assert.ok(panel.find({ type: 'Text', text: /❌ 1 build fallido/ }))
  await panel.press({ type: 'Link', text: 'CI-Module-CRM' })
  assert.deepEqual((host.callsOf('shell.openExternal') as { url: string }[]).map((c) => c.url), [URL_BUILD])
  assert.deepEqual(panel.refusals, [])
})

test('si no se pudo leer el build validation lo avisa sin ocultar el PR', async () => {
  const host = mockHost({ requests: { 'prs.get': () => estado({ mios: [{ ...mio, builds: [], errorBuilds: 'Sin permisos en Azure DevOps (403)' }] }) } })
  panel = await mount(panelModule, { host })
  assert.ok(panel.find({ type: 'Text', text: /^#7 · / }))
  assert.ok(panel.find({ type: 'Text', text: /^⚠️ No se pudo leer el build validation: Sin permisos/ }))
})

test('Borrar token desde el encabezado vuelve al formulario', async () => {
  let borrado = false
  const host = mockHost({
    requests: {
      'prs.get': () => (borrado ? estado({ estado: 'sin-token' }) : estado({ mios: [mio] })),
      'token.clear': () => {
        borrado = true
        return { ok: true }
      }
    }
  })
  panel = await mount(panelModule, { host })
  await panel.press({ label: 'Borrar token' })
  assert.ok(panel.find({ label: 'Personal Access Token' }))
})
