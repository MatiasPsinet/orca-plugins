import { assert, test } from 'orca/testing'
import { estadoActualizacion, hace, haceCuanto, necesitaActualizar, pasoDelReloj } from './texto'

test('hace cuánto y el estado de actualización dicen lo mismo en las dos secciones', () => {
  const ahora = Date.parse('2026-11-11T12:00:00Z')
  assert.equal(haceCuanto(ahora - 20_000, ahora), 'recién')
  assert.equal(haceCuanto(ahora - 5 * 60_000, ahora), 'hace 5 min')
  assert.equal(haceCuanto(ahora - 3 * 3_600_000, ahora), 'hace 3 h')
  assert.equal(haceCuanto(ahora - 86_400_000, ahora), 'hace 1 día')
  assert.equal(hace(ahora - 20_000, ahora), '20 s')
  assert.equal(hace(ahora, ahora), '0 s')
  assert.equal(hace(ahora - 5 * 60_000, ahora), '5 min')
  assert.equal(hace(ahora - 3 * 3_600_000, ahora), '3 h')
  assert.equal(hace(ahora - 2 * 86_400_000, ahora), '2 d')
  assert.equal(estadoActualizacion(false, ahora - 5 * 60_000, ahora), 'actualizado hace 5 min')
  assert.equal(estadoActualizacion(true, ahora, ahora), 'actualizando…')
  assert.equal(estadoActualizacion(false, null, ahora), null)
})

test('el reloj avanza cada segundo solo mientras hay algo de hace menos de un minuto', () => {
  const ahora = Date.parse('2026-11-11T12:00:00Z')
  assert.equal(pasoDelReloj([ahora - 10_000, null], ahora, ahora - 1_000), true)
  assert.equal(pasoDelReloj([ahora - 5 * 60_000, null], ahora, ahora - 1_000), false)
  assert.equal(pasoDelReloj([ahora - 5 * 60_000, null], ahora, ahora - 30_000), true)
  assert.equal(pasoDelReloj([null, null], ahora, ahora - 1_000), false)
})

test('al volver a verse, el panel se pone al día solo si la data es más vieja que el intervalo', () => {
  const ahora = Date.parse('2026-11-11T12:00:00Z')
  assert.equal(necesitaActualizar([ahora - 30_000, ahora - 60_000], ahora, 120_000), false)
  assert.equal(necesitaActualizar([ahora - 30_000, ahora - 180_000], ahora, 120_000), true)
  assert.equal(necesitaActualizar([null, ahora], ahora, 120_000), true)
})
