import { assert, test } from 'orca/testing'
import manifiesto from '../orca-plugin.json' with { type: 'json' }
import { INTERVALOS, intervaloMs } from './intervalo'

test('cada opción del ajuste tiene su intervalo y uno desconocido usa 2 minutos', () => {
  assert.equal(intervaloMs('30s'), 30_000)
  assert.equal(intervaloMs('5m'), 300_000)
  assert.equal(intervaloMs('30m'), 1_800_000)
  assert.equal(intervaloMs(undefined), 120_000)
  assert.equal(intervaloMs('3h'), 120_000)
})

test('las opciones del ajuste coinciden con las del código', () => {
  const ajuste = manifiesto.contributes.settings.find((s: { key: string }) => s.key === 'intervalo') as { enum: string[]; default: string }
  assert.deepEqual(ajuste.enum, Object.keys(INTERVALOS))
  assert.equal(ajuste.default, '2m')
})
