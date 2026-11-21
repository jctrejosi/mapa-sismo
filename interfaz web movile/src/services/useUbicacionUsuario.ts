import { useEffect, useRef, useState } from 'react'
import { Geolocation } from '@capacitor/geolocation'
import { cambioSignificativo } from '../cercania'
import { isSaverOn } from '../saver'

/**
 * Seguimiento de la posición del usuario para el mapa («dónde estoy») y para ordenar lo más cercano.
 *
 * - Usa el plugin de Capacitor (en la app es el GPS nativo; en la web, el del navegador).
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
    let idSeguimiento: string | null = null
    const ahorro = isSaverOn()
    setEstado(prev => (prev === 'ok' ? prev : 'buscando'))

    Geolocation.watchPosition(
      { enableHighAccuracy: !ahorro, timeout: 20_000, maximumAge: ahorro ? 60_000 : 5_000 },
      (lectura, error) => {
        if (cancelado) return
        if (error || !lectura) {
          const texto = String((error as { message?: string; code?: unknown } | undefined)?.message ?? (error as { code?: unknown } | undefined)?.code ?? '')
          setEstado(/denied|permission|denegad|1\b/i.test(texto) ? 'denegado' : 'error')
          return
        }
        const { latitude, longitude, accuracy } = lectura.coords
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return
        const nueva: PosicionUsuario = { lat: latitude, lng: longitude, precision: Number.isFinite(accuracy) ? accuracy : null }
        const ahora = Date.now()
        if (!cambioSignificativo(ultimaRef.current.pos, nueva, ahora - ultimaRef.current.en, ahorro)) return
        ultimaRef.current = { pos: nueva, en: ahora }
        setPos(nueva)
        setEstado('ok')
      },
    )
      .then(id => {
        if (cancelado) void Geolocation.clearWatch({ id })
        else idSeguimiento = id
      })
      .catch(() => { if (!cancelado) setEstado('error') })

    return () => {
      cancelado = true
      if (idSeguimiento) void Geolocation.clearWatch({ id: idSeguimiento })
    }
  }, [activo])

  return { pos, estado }
}
