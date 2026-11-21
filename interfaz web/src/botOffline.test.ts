// Ejecutar: npx tsx --test "interfaz web/src/botOffline.test.ts"
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clasificar, extraerTelefono, LIBRE, MENU, responder, type ContextoBot, type EstadoBot } from './botOffline'

const ctx: ContextoBot = {
  ejemplos: [
    { tipo: 'Escombros', descripcion: 'hay que quitar los ladrillos de la entrada' },
    { tipo: 'Transporte', descripcion: 'necesitamos que nos saquen hacia el hospital' },
  ],
  lugares: [
    { nombre: 'Lejos', lat: 5.2, lng: -75.5 },
    { nombre: 'Cerca', direccion: 'Cra 23', lat: 5.07, lng: -75.51 },
  ],
  ubicacion: { lat: 5.069, lng: -75.512 },
}

/** Conversa en orden y devuelve la última respuesta. */
function charla(...msgs: string[]) {
  let estado: EstadoBot = LIBRE
  let r = responder(msgs[0], estado, ctx)
  for (const m of msgs.slice(1)) { estado = r.estado; r = responder(m, estado, ctx) }
  return r
}

test('palabras clave sin importar tildes ni mayúsculas', () => {
  assert.equal(clasificar('Se nos acabó el AGUA', []).tipo, 'Comida y agua')
  assert.equal(clasificar('mi mamá está herida', []).tipo, 'Servicios médicos')
  assert.equal(clasificar('hay alguien atrapado', []).tipo, 'Maquinaria y rescate')
})

test('sin palabra clave usa el reporte guardado más parecido como ejemplo', () => {
  assert.equal(clasificar('quitar ladrillos de la entrada de la casa', ctx.ejemplos).tipo, 'Escombros')
  assert.equal(clasificar('xyz', ctx.ejemplos).tipo, 'Otro')
})

test('teléfono con espacios, guiones o +57', () => {
  assert.equal(extraerTelefono('mi cel es 300 123 4567'), '3001234567')
  assert.equal(extraerTelefono('+57 310-555-1234'), '3105551234')
  assert.equal(extraerTelefono('no tengo'), undefined)
})

test('flujo completo de necesidad: pide lo que falta y guarda al confirmar', () => {
  const r = charla('necesito agua para 4 personas', '300 123 4567', 'Barrio La Enea', 'sí')
  assert.deepEqual(r.guardar, {
    clase: 'necesidad', tipo: 'Comida y agua', descripcion: 'necesito agua para 4 personas',
    telefono: '3001234567', direccion: 'Barrio La Enea',
  })
})

test('mensaje genérico pide descripción y luego clasifica', () => {
  const r1 = charla('quiero reportar una necesidad')
  assert.equal(r1.estado.paso, 'descripcion')
  const r2 = charla('quiero reportar una necesidad', 'mi hijo tiene fiebre y dolor')
  assert.equal(r2.estado.paso, 'telefono')
  assert.equal((r2.estado as any).b.tipo, 'Servicios médicos')
})

test('daños en la casa van como reporte de daños; agua en la casa no', () => {
  assert.equal((charla('mi casa tiene grietas en la pared').estado as any).b.clase, 'dano')
  assert.equal((charla('necesito agua en mi casa').estado as any).b.clase, 'necesidad')
})

test('riesgo vital avisa del 123', () => {
  assert.match(charla('hay una persona atrapada bajo la pared').reply, /123/)
})

test('no guarda si dice no, y se puede cancelar a mitad', () => {
  assert.equal(charla('necesito comida', '3001234567', 'centro', 'no').guardar, undefined)
  assert.equal(charla('necesito comida', 'cancelar').estado.paso, 'libre')
})

test('puntos cercanos ordenados por distancia; menú, consejos y números', () => {
  assert.match(responder('dónde hay un punto de apoyo', LIBRE, ctx).reply, /• Cerca/)
  assert.equal(responder('hola', LIBRE, ctx).reply, MENU)
  assert.match(responder('qué hago si hay réplica', LIBRE, ctx).reply, /agáchate/)
  assert.match(responder('números de emergencia', LIBRE, ctx).reply, /123/)
})
