/**
 * Aceptación de los términos y del tratamiento de datos (Ley 1581 de 2012).
 *
 * La autorización debe ser previa, expresa e informada, y debe poder demostrarse: por eso se guarda
 * QUÉ versión de los términos se aceptó y CUÁNDO. Se guarda en el teléfono (localStorage), así que
 * funciona sin conexión; la app es «offline-first».
 *
 * Si se cambia el texto de los términos, hay que subir `VERSION_TERMINOS`: así la app vuelve a pedir
 * la aceptación a quienes aceptaron la versión anterior.
 *
 * Es puro (el almacén se inyecta) para poder probarlo en Node.
 */

/** Versión vigente de los términos (la fecha de su última modificación). */
export const VERSION_TERMINOS = '2026-11-21.2'

const CLAVE = 'cr_terminos'

export interface AceptacionTerminos {
  version: string
  /** Momento de la aceptación, en ISO 8601 UTC. */
  aceptadoEn: string
}

type Almacen = Pick<Storage, 'getItem' | 'setItem'>

/** Lo que hay guardado, o null si no hay nada, está dañado o el almacenamiento no está disponible. */
export function leerAceptacion(almacen: Almacen): AceptacionTerminos | null {
  try {
    const crudo = almacen.getItem(CLAVE)
    if (!crudo) return null
    const dato = JSON.parse(crudo) as Partial<AceptacionTerminos> | null
    if (!dato || typeof dato.version !== 'string' || typeof dato.aceptadoEn !== 'string') return null
    return { version: dato.version, aceptadoEn: dato.aceptadoEn }
  } catch {
    return null
  }
}

/** ¿Se aceptó ya la versión VIGENTE de los términos? Una versión anterior no cuenta. */
export function aceptoVigente(almacen: Almacen): boolean {
  return leerAceptacion(almacen)?.version === VERSION_TERMINOS
}

/** Guarda la aceptación de la versión vigente. Si no se puede guardar, no lanza (el registro se devuelve igual). */
export function registrarAceptacion(almacen: Almacen, ahora: Date = new Date()): AceptacionTerminos {
  const registro: AceptacionTerminos = { version: VERSION_TERMINOS, aceptadoEn: ahora.toISOString() }
  try {
    almacen.setItem(CLAVE, JSON.stringify(registro))
  } catch {
    /* sin almacenamiento: la aceptación vale solo para esta sesión */
  }
  return registro
}
