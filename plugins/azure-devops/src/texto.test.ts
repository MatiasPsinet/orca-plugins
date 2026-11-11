import { assert, test } from 'orca/testing'
import { estadoActualizacion, haceCuanto } from './texto'

test('hace cuánto y el estado de actualización dicen lo mismo en las dos secciones', () => {
  const ahora = Date.parse('2026-11-11T12:00:00Z')
  assert.equal(haceCuanto(ahora - 20_000, ahora), 'recién')
  assert.equal(haceCuanto(ahora - 5 * 60_000, ahora), 'hace 5 min')
  assert.equal(haceCuanto(ahora - 3 * 3_600_000, ahora), 'hace 3 h')
  assert.equal(haceCuanto(ahora - 86_400_000, ahora), 'hace 1 día')
  assert.equal(estadoActualizacion(false, ahora - 5 * 60_000, ahora), 'actualizado hace 5 min')
  assert.equal(estadoActualizacion(true, ahora, ahora), 'actualizando…')
  assert.equal(estadoActualizacion(false, null, ahora), null)
})
