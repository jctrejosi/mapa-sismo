import L from 'leaflet'

/**
 * Fondo de todos los mapas.
 *
 * Primero se piden las teselas que vienen DENTRO de la app (`public/map`, ciudad
 * de emergencia + vista del país), así el mapa se ve sin conexión desde el
 * primer arranque y no depende de descargar nada al iniciar sesión. Si la
 * tesela no está empaquetada (otra ciudad, zoom más alto) se descarga de
 * OpenStreetMap, como antes.
 *
 * En modo oscuro se oscurece con el filtro CSS `--map-tile-filter` (index.css),
 * así tiene el mismo detalle que el claro en cualquier zoom.
 *
 * Las teselas empaquetadas se generan con `scripts/fetch-map-tiles.mjs`.
 */
const LOCAL = `${import.meta.env.BASE_URL}map/{z}/{x}/{y}.png`
const OSM = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'

class CapaLocalPrimero extends L.TileLayer {
  /** Tesela empaquetada y, si no existe, la de OpenStreetMap por red. */
  createTile(coords: L.Coords, done: L.DoneCallback): HTMLElement {
    const img = document.createElement('img')
    img.alt = ''
    img.setAttribute('role', 'presentation')
    img.classList.add('leaflet-tile')
    const size = this.getTileSize()
    img.width = size.x
    img.height = size.y

    let respaldo = false
    img.onload = () => done(undefined, img)
    img.onerror = () => {
      // Sin red (o ya se intentó el respaldo) no hay de dónde sacarla.
      if (respaldo || navigator.onLine === false) {
        done(new Error('tesela no disponible sin conexión'), img)
        return
      }
      respaldo = true
      img.src = L.Util.template(OSM, {
        s: 'abc'[(coords.x + coords.y) % 3],
        z: coords.z,
        x: coords.x,
        y: coords.y,
      })
    }
    img.src = L.Util.template(LOCAL, { z: coords.z, x: coords.x, y: coords.y })
    return img
  }
}

export function addBaseLayer(map: L.Map, options: L.TileLayerOptions = {}): void {
  new CapaLocalPrimero(OSM, { maxZoom: 19, ...options }).addTo(map)
}
