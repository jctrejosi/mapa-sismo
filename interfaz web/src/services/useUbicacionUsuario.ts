import { useEffect, useRef, useState } from 'react'
import { cambioSignificativo } from '../cercania'
import { isSaverOn } from '../saver'

/**
 * Seguimiento de la posición del usuario para el mapa («dónde estoy») y para ordenar lo más cercano.
 *
 * - Usa la geolocalización del navegador (`navigator.geolocation.watchPosition`).
 * - La posición se queda en el teléfono: este hook no la envía a ninguna parte.
 * - No actualiza por cada «temblor» del GPS (ver `cambioSignificativo`) y en modo ahorro lee con
 *   menos precisión y menos seguido, para no gastar batería.
 * - Si el permiso se niega, `estado` es `denegado`; el mapa sigue funcionando sin el punto.
 */

export interface PosicionUsuario {
  lat: number
  lng: number
  /** Radio de precisión en metros, si el dispositivo lo informa. */
  precision: number | null
}

export type EstadoUbicacion = 'inactivo' | 'buscando' | 'ok' | 'denegado' | 'error'

export function useUbicacionUsuario(activo: boolean): { pos: PosicionUsuario | null; estado: EstadoUbicacion } {
  const [pos, setPos] = useState<PosicionUsuario | null>(null)
  const [estado, setEstado] = useState<EstadoUbicacion>('inactivo')
  const ultimaRef = useRef<{ pos: PosicionUsuario | null; en: number }>({ pos: null, en: 0 })

  useEffect(() => {
    if (!activo) { setEstado('inactivo'); return }
    let cancelado = false
    const ahorro = isSaverOn()
    setEstado(prev => (prev === 'ok' ? prev : 'buscando'))

    if (!('geolocation' in navigator)) { setEstado('error'); return }
    const id = navigator.geolocation.watchPosition(
      lectura => {
        if (cancelado) return
        const { latitude, longitude, accuracy } = lectura.coords
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return
        const nueva: PosicionUsuario = { lat: latitude, lng: longitude, precision: Number.isFinite(accuracy) ? accuracy : null }
        const ahora = Date.now()
        if (!cambioSignificativo(ultimaRef.current.pos, nueva, ahora - ultimaRef.current.en, ahorro)) return
        ultimaRef.current = { pos: nueva, en: ahora }
        setPos(nueva)
        setEstado('ok')
      },
      error => {
        if (cancelado) return
        setEstado(error.code === error.PERMISSION_DENIED ? 'denegado' : 'error')
      },
      { enableHighAccuracy: !ahorro, timeout: 20_000, maximumAge: ahorro ? 60_000 : 5_000 },
    )

    return () => {
      cancelado = true
      navigator.geolocation?.clearWatch(id)
    }
  }, [activo])

  return { pos, estado }
}
