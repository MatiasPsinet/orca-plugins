import { assert, test } from 'orca/testing'
import { leerProyecto, PROYECTO_POR_DEFECTO, proyectoDelAjuste, workItemUrl } from './azure'

test('lee la URL del proyecto aunque venga con comillas o barra final', () => {
  assert.deepEqual(leerProyecto('"https://dev.azure.com/psinet-ti/Psinet-core-app/"'), {
    base: 'https://dev.azure.com/psinet-ti', org: 'psinet-ti', proyecto: 'Psinet-core-app',
  })
  assert.deepEqual(leerProyecto('https://dev.azure.com/org/Mi%20Proyecto'), {
    base: 'https://dev.azure.com/org', org: 'org', proyecto: 'Mi Proyecto',
  })
  assert.equal(leerProyecto('https://github.com/x/y'), null)
  assert.equal(leerProyecto(''), null)
})

test('el ajuste vacío usa el proyecto de Psinet y uno inválido explica qué corregir', async () => {
  assert.deepEqual(proyectoDelAjuste(''), leerProyecto(PROYECTO_POR_DEFECTO))
  assert.deepEqual(proyectoDelAjuste(undefined), leerProyecto(PROYECTO_POR_DEFECTO))
  assert.equal(proyectoDelAjuste('https://dev.azure.com/otra/Otro').org, 'otra')
  assert.throws(() => proyectoDelAjuste('psinet-ti'), /Settings → Plugins → Azure DevOps/)
})

test('arma la URL del work item con el proyecto del ajuste', () => {
  assert.equal(
    workItemUrl(proyectoDelAjuste(''), 42),
    'https://dev.azure.com/psinet-ti/Psinet-core-app/_workitems/edit/42'
  )
  assert.equal(
    workItemUrl(proyectoDelAjuste('https://dev.azure.com/org/Mi Proyecto'), 7),
    'https://dev.azure.com/org/Mi%20Proyecto/_workitems/edit/7'
  )
})

