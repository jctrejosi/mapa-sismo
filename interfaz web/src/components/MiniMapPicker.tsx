import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import { addBaseLayer } from '../mapTiles'
import 'leaflet/dist/leaflet.css'

// Pin de la ubicación del reporte (violeta de marca, con punta hacia el lugar exacto).
const PIN = L.divIcon({
  className: '',
  html: '<div style="width:26px;height:26px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:#5b34c9;border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.45)"></div>',
  iconSize: [26, 26],
  iconAnchor: [13, 26],
})

/**
 * Mini-mapa para confirmar o corregir el punto del reporte (tocar el mapa o arrastrar el pin).
 * `point` es la ubicación actual (GPS o dirección encontrada): el pin y la vista la siguen.
 */
export default function MiniMapPicker({ initial, point, onPick }: {
  initial: [number, number]
  point?: { lat: number; lng: number } | null
  onPick: (lat: number, lng: number) => void
}) {
  const mapRef = useRef<HTMLDivElement>(null)
  const mapInst = useRef<L.Map | null>(null)
  const markerRef = useRef<L.Marker | null>(null)
  const [shown, setShown] = useState<{ lat: number; lng: number } | null>(null)

  /** Pone o mueve el pin. Solo avisa al formulario si lo movió la persona. */
  const placeRef = useRef<(lat: number, lng: number, byUser: boolean) => void>(() => {})

  useEffect(() => {
    if (!mapRef.current || mapInst.current) return
    const map = L.map(mapRef.current, { zoomControl: true }).setView(initial, point ? 17 : 14)
    addBaseLayer(map, { attribution: '© OpenStreetMap contributors' })
    placeRef.current = (lat, lng, byUser) => {
      if (markerRef.current) markerRef.current.setLatLng([lat, lng])
      else {
        const mk = L.marker([lat, lng], { draggable: true, icon: PIN }).addTo(map)
        mk.on('dragend', () => {
          const p = mk.getLatLng()
          setShown({ lat: p.lat, lng: p.lng })
          onPick(p.lat, p.lng)
        })
        markerRef.current = mk
      }
      setShown({ lat, lng })
      if (byUser) onPick(lat, lng)
    }
    map.on('click', (e: L.LeafletMouseEvent) => placeRef.current(e.latlng.lat, e.latlng.lng, true))
    mapInst.current = map
    if (point) placeRef.current(point.lat, point.lng, false)
    setTimeout(() => map.invalidateSize(), 120)
    return () => { map.remove(); mapInst.current = null; markerRef.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Ubicación que llega de afuera (GPS o dirección escrita): mover el pin y centrar ahí.
  useEffect(() => {
    if (!point || !mapInst.current) return
    const actual = markerRef.current?.getLatLng()
    if (actual && Math.abs(actual.lat - point.lat) < 1e-6 && Math.abs(actual.lng - point.lng) < 1e-6) return
    placeRef.current(point.lat, point.lng, false)
    mapInst.current.setView([point.lat, point.lng], Math.max(mapInst.current.getZoom(), 17))
  }, [point?.lat, point?.lng])

  return (
    <div style={{ border: '1.5px solid var(--c-border)', borderRadius: 12, overflow: 'hidden', marginTop: 8 }}>
      <div ref={mapRef} style={{ height: 220, width: '100%' }} />
      <div style={{ padding: '9px 12px', background: shown ? 'var(--c-tint-1)' : 'var(--c-gray-bg-2)', fontSize: 12.5, color: shown ? 'var(--c-brand-deep-text)' : 'var(--c-muted)', fontWeight: shown ? 700 : 500 }}>
        {shown
          ? '¿Es aquí? Si no, arrastra el pin o toca el lugar exacto en el mapa.'
          : 'Toca el mapa para marcar el lugar exacto.'}
      </div>
    </div>
  )
}
