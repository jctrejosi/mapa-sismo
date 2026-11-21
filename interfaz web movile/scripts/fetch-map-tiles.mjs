#!/usr/bin/env node
/**
 * Descarga las teselas del mapa que van DENTRO de la APK (`public/map/`).
 *
 * El objetivo es que el mapa se vea sin conexión desde el primer arranque: la
 * app no descarga el fondo al iniciar sesión, lo trae empaquetado. Lo que no
 * esté aquí (otras ciudades, zoom más alto) se pide a OpenStreetMap por red.
 *
 *   node scripts/fetch-map-tiles.mjs            # descarga lo que falte
 *   node scripts/fetch-map-tiles.mjs --dry-run  # sólo cuenta y calcula el peso
 *   node scripts/fetch-map-tiles.mjs --force    # vuelve a bajar todo
 *
 * Se respeta la política de uso de OpenStreetMap: User-Agent propio, peticiones
 * de a 3 y sólo el área y los zooms de emergencia (país + ciudad).
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const SALIDA = path.resolve(AQUI, '..', 'public', 'map')
const URL_BASE = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
const UA = 'MonitorSismico/1.0 (mapa de emergencia sin conexion; +https://monitor-sismico.jcti.xyz)'
const CONCURRENCIA = 3

const args = new Set(process.argv.slice(2))
const DRY = args.has('--dry-run')
const FORCE = args.has('--force')

// Vista país: para el zoom 6 de "Colombia". Compartida por todas las ciudades.
const COLOMBIA = { o: -79.5, s: -4.6, e: -66.5, n: 13.6, z: [6, 8], nombre: 'colombia' }
// Manizales y alrededores (Villamaría, La Virginia, aeropuerto): donde opera la app.
const MANIZALES = { o: -75.62, s: 4.95, e: -75.38, n: 5.15, z: [9, 15], nombre: 'manizales' }
// Centro de Manizales a zoom de calle (16), que es donde se busca a una persona.
const CENTRO = { o: -75.545, s: 5.045, e: -75.485, n: 5.095, z: [16, 16], nombre: 'centro' }

const REGIONES = [COLOMBIA, MANIZALES, CENTRO]

const lon2tile = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z)
function lat2tile(lat, z) {
  const r = (lat * Math.PI) / 180
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z)
}

/** Lista de teselas {z,x,y} para una región, sin repetir. */
function teselasDe(region) {
  const vistas = new Set()
  const salida = []
  for (let z = region.z[0]; z <= region.z[1]; z++) {
    const x0 = lon2tile(region.o, z)
    const x1 = lon2tile(region.e, z)
    // La latitud crece hacia el norte y el índice y hacia el sur.
    const y0 = lat2tile(region.n, z)
    const y1 = lat2tile(region.s, z)
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const clave = `${z}/${x}/${y}`
        if (vistas.has(clave)) continue
        vistas.add(clave)
        salida.push({ z, x, y, clave })
      }
    }
  }
  return salida
}

const todas = REGIONES.flatMap(teselasDe)
const ruta = (t) => path.join(SALIDA, String(t.z), String(t.x), `${t.y}.png`)

async function existe(p) {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}

async function tamanoCarpeta(dir) {
  let total = 0
  let archivos = 0
  let entradas
  try {
    entradas = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return { total, archivos }
  }
  for (const e of entradas) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) {
      const sub = await tamanoCarpeta(p)
      total += sub.total
      archivos += sub.archivos
    } else {
      const st = await fs.stat(p)
      total += st.size
      archivos++
    }
  }
  return { total, archivos }
}

async function bajar(t) {
  const destino = ruta(t)
  if (!FORCE && (await existe(destino))) return 'existe'
  await fs.mkdir(path.dirname(destino), { recursive: true })
  const url = URL_BASE.replace('{z}', t.z).replace('{x}', t.x).replace('{y}', t.y)
  for (let intento = 1; intento <= 3; intento++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'image/png' } })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length < 100) throw new Error('tesela vacía')
      await fs.writeFile(destino, buf)
      return 'bajada'
    } catch (e) {
      if (intento === 3) {
        console.warn(`  x ${t.clave}: ${e.message}`)
        return 'error'
      }
      await new Promise((r) => setTimeout(r, 400 * intento))
    }
  }
  return 'error'
}

async function main() {
  console.log(`Teselas necesarias: ${todas.length} (${REGIONES.map((r) => r.nombre).join(', ')})`)
  if (DRY) {
    let faltan = 0
    for (const t of todas) if (!(await existe(ruta(t)))) faltan++
    console.log(`Faltarian por descargar: ${faltan}`)
    const { total, archivos } = await tamanoCarpeta(SALIDA)
    if (archivos) console.log(`Ya hay ${archivos} en disco (${(total / 1024 / 1024).toFixed(1)} MB)`)
    return
  }

  const cuenta = { bajada: 0, existe: 0, error: 0 }
  let i = 0
  const trabajadores = Array.from({ length: CONCURRENCIA }, async () => {
    while (i < todas.length) {
      const t = todas[i++]
      const r = await bajar(t)
      cuenta[r]++
      if (cuenta.bajada > 0 && cuenta.bajada % 50 === 0) {
        process.stdout.write(`  ... ${cuenta.bajada} bajadas\n`)
      }
    }
  })
  await Promise.all(trabajadores)

  const { total, archivos } = await tamanoCarpeta(SALIDA)
  console.log(`Listo: ${cuenta.bajada} bajadas, ${cuenta.existe} ya estaban, ${cuenta.error} errores.`)
  console.log(`En disco: ${archivos} teselas, ${(total / 1024 / 1024).toFixed(1)} MB en public/map`)

  // Atribución obligatoria de OpenStreetMap junto a las teselas.
  await fs.mkdir(SALIDA, { recursive: true })
  await fs.writeFile(
    path.join(SALIDA, 'ATRIBUCION.txt'),
    'Teselas del mapa: (c) OpenStreetMap contributors (ODbL).\n' +
      'Generadas con scripts/fetch-map-tiles.mjs para uso sin conexion de la app.\n',
    'utf8',
  )
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
