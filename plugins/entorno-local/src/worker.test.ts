import { assert, test } from 'orca/testing'
import { checkService, summarize } from './worker'

test('resume todos arriba en verde', () => {
  const s = summarize([
    { name: 'CRM', up: true, detail: 'ok' },
    { name: 'RRHH', up: true, detail: 'ok' },
  ])
  assert.equal(s.text, 'Servicios 2/2')
  assert.equal(s.tone, 'success')
})

test('nombra los caídos y pasa a rojo', () => {
  const s = summarize([
    { name: 'CRM', up: false, detail: 'no responde' },
    { name: 'RRHH', up: true, detail: 'ok' },
  ])
  assert.equal(s.text, 'Servicios 1/2 · CRM')
  assert.equal(s.tone, 'danger')
  assert.ok(s.tooltip.includes('CRM: no responde'))
})

test('un error de red cuenta como caído', async () => {
  const r = await checkService({ name: 'CRM', url: 'http://x' }, async () => { throw new Error('ECONNREFUSED') })
  assert.deepEqual(r, { name: 'CRM', up: false, detail: 'no responde' })
})

test('un HTTP no exitoso cuenta como caído', async () => {
  const r = await checkService({ name: 'CRM', url: 'http://x' }, async () => ({ ok: false, status: 503 }))
  assert.deepEqual(r, { name: 'CRM', up: false, detail: 'HTTP 503' })
})
