import { assert, test } from 'orca/testing'
import { LectorErrores, MAX_ERRORES, MAX_LINEAS, lineasDocker, mensajeDe } from './errores'

const FALLO_REQUEST = [
  'fail: Microsoft.AspNetCore.Diagnostics.ExceptionHandlerMiddleware[1]',
  '      An unhandled exception has occurred while executing the request.',
  '      System.InvalidOperationException: No existe la oportunidad 42',
  '         at Application.Opportunities.GetOpportunity.Handle(Query q) in C:\\Dev\\Module-CRM\\application\\GetOpportunity.cs:line 30',
  '         at Microsoft.AspNetCore.Routing.EndpointMiddleware.Invoke(HttpContext ctx)',
]
const INFO = ['info: Microsoft.Hosting.Lifetime[0]', '      Application started. Press Ctrl+C to shut down.']

test('un bloque fail: junta el mensaje y la traza y toma la línea de la excepción como mensaje', () => {
  const l = new LectorErrores()
  l.agregar([...INFO, ...FALLO_REQUEST, ...INFO], 1000)
  assert.equal(l.errores.length, 1)
  const [e] = l.errores
  assert.equal(e.categoria, 'Microsoft.AspNetCore.Diagnostics.ExceptionHandlerMiddleware[1]')
  assert.equal(e.mensaje, 'System.InvalidOperationException: No existe la oportunidad 42')
  assert.equal(e.texto, FALLO_REQUEST.join('\n'))
  assert.equal(e.hora, 1000)
  assert.equal(l.total, 1)
})

test('los warnings y la info no cuentan', () => {
  const l = new LectorErrores()
  l.agregar([
    'warn: Microsoft.EntityFrameworkCore.Model.Validation[10622]',
    '      Entity has a global query filter defined',
    'warn: Yarp.ReverseProxy.Health.ActiveHealthCheckMonitor[17]',
    '      System.Net.Http.HttpRequestException: No se puede establecer una conexión (localhost:5007)',
    ...INFO,
  ])
  assert.equal(l.errores.length, 0)
})

test('el mismo error repetido se junta en uno con veces y queda primero', () => {
  const l = new LectorErrores()
  l.agregar([...FALLO_REQUEST, ...INFO], 1)
  l.agregar(['crit: Otro.Componente[2]', '      Algo distinto', ...INFO], 2)
  l.agregar([...FALLO_REQUEST, ...INFO], 3)
  assert.equal(l.errores.length, 2)
  assert.equal(l.errores[0].veces, 2)
  assert.equal(l.errores[0].hora, 3)
  assert.equal(l.errores[1].categoria, 'Otro.Componente[2]')
  assert.equal(l.total, 3)
})

test('un bloque cortado entre dos lecturas se completa en la siguiente', () => {
  const l = new LectorErrores()
  l.agregar(FALLO_REQUEST.slice(0, 2), 1)
  assert.equal(l.errores.length, 1)
  assert.equal(l.errores[0].mensaje, 'An unhandled exception has occurred while executing the request.')
  l.agregar([...FALLO_REQUEST.slice(2), ...INFO], 2)
  assert.equal(l.errores.length, 1)
  assert.equal(l.errores[0].mensaje, 'System.InvalidOperationException: No existe la oportunidad 42')
  assert.equal(l.errores[0].texto, FALLO_REQUEST.join('\n'))
})

test('un arranque nuevo de dotnet run borra los errores del proceso anterior', () => {
  const l = new LectorErrores()
  l.agregar([...FALLO_REQUEST, ...INFO])
  l.agregar(['Usando la configuración de inicio de presentation\\Properties\\launchSettings.json...', 'Compilando...', ...INFO])
  assert.equal(l.errores.length, 0)
})

test('los errores de compilación cuentan, y el resumen repetido de dotnet no los duplica como distintos', () => {
  const l = new LectorErrores()
  const linea = 'C:\\Dev\\Module-CRM\\application\\X.cs(10,5): error CS0246: El tipo o el nombre del espacio de nombres \'Foo\' no se encontró [C:\\Dev\\Module-CRM\\application\\Application.csproj]'
  l.agregar(['Compilando...', linea, 'Error de compilación.', linea])
  assert.equal(l.errores.length, 1)
  assert.equal(l.errores[0].categoria, 'Compilación')
  assert.equal(l.errores[0].mensaje, 'CS0246: El tipo o el nombre del espacio de nombres \'Foo\' no se encontró')
  assert.equal(l.errores[0].veces, 2)
})

test('una excepción sin manejar al arrancar cuenta con su traza', () => {
  const l = new LectorErrores()
  l.agregar([
    'Unhandled exception. System.IO.FileNotFoundException: Could not find appsettings.json',
    '   at Program.<Main>$(String[] args)',
    'PS C:\\Dev\\Module-CRM>',
  ])
  assert.equal(l.errores[0].categoria, 'Excepción sin manejar')
  assert.equal(l.errores[0].mensaje, 'System.IO.FileNotFoundException: Could not find appsettings.json')
  assert.equal(l.errores[0].texto.split('\n').length, 2)
})

test('los errores de Angular se van solos cuando vuelve a compilar bien', () => {
  const l = new LectorErrores()
  l.agregar([
    '✘ [ERROR] TS2304: Cannot find name \'foo\'. [plugin angular-compiler]',
    '',
    '    src/app/x.component.ts:10:5:',
    '      10 │     foo();',
    '',
    'Application bundle generation failed. [1.2 seconds]',
  ])
  assert.equal(l.errores.length, 1)
  assert.equal(l.errores[0].categoria, 'Angular')
  assert.equal(l.errores[0].mensaje, 'TS2304: Cannot find name \'foo\'. [plugin angular-compiler]')
  assert.ok(l.errores[0].texto.includes('x.component.ts:10:5'))
  assert.ok(!l.errores[0].texto.endsWith('\n'))
  l.agregar(['Application bundle generation complete. [0.8 seconds]'])
  assert.equal(l.errores.length, 0)
})

test('se guardan como máximo MAX_ERRORES errores y MAX_LINEAS líneas por error', () => {
  const l = new LectorErrores()
  for (let i = 0; i < MAX_ERRORES + 5; i++) l.agregar([`fail: Cat${i}[0]`, `      mensaje ${i}`, ...INFO])
  assert.equal(l.errores.length, MAX_ERRORES)
  assert.equal(l.errores[0].categoria, `Cat${MAX_ERRORES + 4}[0]`)
  const largo = new LectorErrores()
  largo.agregar(['fail: Largo[0]', ...Array.from({ length: 100 }, (_, i) => `         at Linea${i}()`), ...INFO])
  assert.equal(largo.errores[0].texto.split('\n').length, MAX_LINEAS + 1)
})

test('limpiar borra todo y la firma cambia con cada error', () => {
  const l = new LectorErrores()
  assert.equal(l.firma, '')
  l.agregar([...FALLO_REQUEST, ...INFO])
  const primera = l.firma
  l.agregar([...FALLO_REQUEST, ...INFO])
  assert.notEqual(l.firma, primera)
  l.limpiar()
  assert.equal(l.errores.length, 0)
  assert.equal(l.firma, '')
})

test('sin excepción, el mensaje es la primera línea del cuerpo', () => {
  assert.equal(mensajeDe(['fail: X[0]', '      No se pudo conectar a RabbitMQ', '         at Y()']), 'No se pudo conectar a RabbitMQ')
})

test('docker logs: intercala stdout y stderr por hora, quita la hora y los colores', () => {
  const stdout = [
    '2026-11-17T13:00:01.000000001Z \x1b[41m\x1b[30mfail\x1b[39m\x1b[22m\x1b[49m: Api.Middleware[1]',
    '2026-11-17T13:00:01.000000002Z       System.Exception: boom',
    '2026-11-17T13:00:03.000000000Z info: Microsoft.Hosting.Lifetime[0]',
  ].join('\n')
  const stderr = '2026-11-17T13:00:02.000000000Z Unhandled exception. System.Exception: otra\n'
  const { lineas, hasta } = lineasDocker(stdout, stderr, null)
  assert.deepEqual(lineas, [
    'fail: Api.Middleware[1]',
    '      System.Exception: boom',
    'Unhandled exception. System.Exception: otra',
    'info: Microsoft.Hosting.Lifetime[0]',
  ])
  assert.equal(hasta, '2026-11-17T13:00:03.000000000Z')
  const l = new LectorErrores()
  l.agregar(lineas)
  assert.equal(l.errores.length, 2)
})

test('docker logs: lo ya leído (hasta la hora anterior, incluida) no se repite', () => {
  const salida = '2026-11-17T13:00:01.000000000Z fail: A[0]\n2026-11-17T13:00:05.000000000Z fail: B[0]\n'
  const { lineas, hasta } = lineasDocker(salida, '', '2026-11-17T13:00:01.000000000Z')
  assert.deepEqual(lineas, ['fail: B[0]'])
  assert.equal(hasta, '2026-11-17T13:00:05.000000000Z')
  assert.equal(lineasDocker('', '', hasta).hasta, hasta)
})
