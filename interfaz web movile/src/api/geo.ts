/**
 * Geocodificación inversa: lat/lng → dirección legible (calle/carrera/número,
 * barrio, ciudad). Prioriza Nominatim (detalle de vía y número); BigDataCloud
 * queda como respaldo (sin API key).
 */
export async function reverseGeocode(lat: number, lng: number): Promise<string | null> {
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&accept-language=es&addressdetails=1`
    )
    if (res.ok) {
      const d = await res.json()
      if (d.display_name) return d.display_name
      const a = d.address ?? {}
      const street = [a.road, a.house_number].filter(Boolean).join(' ')
      const parts = [street, a.neighbourhood || a.suburb, a.city || a.town || a.village, a.state, a.country].filter(Boolean)
      if (parts.length) return parts.join(', ')
    }
  } catch { /* probar fallback */ }
  try {
    const res = await fetch(
      `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=es`
    )
    if (res.ok) {
      const d = await res.json()
      const parts = [d.locality || d.city, d.principalSubdivision, d.countryName].filter(Boolean)
      if (parts.length) return parts.join(', ')
    }
  } catch { /* sin conexión */ }
  return null
}

/**
 * Dirección escrita → coordenadas. Primero Esri (ArcGIS), que entiende la nomenclatura
 * colombiana («calle 66 # 31-15» → la cuadra de Calle 66 con Carrera 31); si falla,
 * Nominatim, que solo ubica la vía. Siempre se agrega la ciudad y "Colombia".
 * Ningún buscador da el número exacto de la casa: la persona confirma con el pin.
 */
// shortcut: Esri sin clave; sus términos piden cuenta (ArcGIS Location Platform, gratis con cupo)
// cuando se guardan los resultados. Para producción, crear la cuenta y enviar `token`.
export async function geocode(texto: string, ciudad?: string): Promise<{ lat: number; lng: number } | null> {
  const t = texto.trim()
  if (t.length < 5) return null
  const conCiudad = ciudad && ciudad !== 'Colombia' && !t.toLowerCase().includes(ciudad.toLowerCase()) ? `${t}, ${ciudad}` : t
  const consulta = /colombia/i.test(conCiudad) ? conCiudad : `${conCiudad}, Colombia`
  try {
    const res = await fetch(
      'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates' +
      `?f=json&maxLocations=1&countryCode=COL&SingleLine=${encodeURIComponent(consulta)}`
    )
    if (res.ok) {
      const c = (await res.json())?.candidates?.[0]
      if (c && c.score >= 80) return { lat: c.location.y, lng: c.location.x }
    }
  } catch { /* probar Nominatim */ }
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=co&q=${encodeURIComponent(consulta)}`)
    if (res.ok) {
      const d = await res.json()
      if (Array.isArray(d) && d.length) return { lat: parseFloat(d[0].lat), lng: parseFloat(d[0].lon) }
    }
  } catch { /* sin conexión */ }
  return null
}
