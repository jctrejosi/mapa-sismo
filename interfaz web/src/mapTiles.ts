import L from 'leaflet'

/**
 * Fondo de todos los mapas: OpenStreetMap. En modo oscuro se oscurece con el filtro
 * CSS `--map-tile-filter` (index.css), así tiene el mismo detalle que el claro en cualquier zoom.
 */
export function addBaseLayer(map: L.Map, options: L.TileLayerOptions = {}): void {
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, ...options }).addTo(map)
}
