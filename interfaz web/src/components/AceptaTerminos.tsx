import { useCallback, useSyncExternalStore } from 'react'
import { aceptoVigente, registrarAceptacion } from '../terminos'
import { irA } from '../navegar'

/**
 * Estado compartido de la aceptación de términos: todos los componentes (el aviso, la casilla de
 * cada formulario y la página de términos) se enteran al instante cuando alguien acepta.
 */
const EVENTO = 'monitor:terminos'
// Si el almacenamiento está bloqueado (modo privado) la aceptación vale al menos para esta sesión.
let aceptadoEnSesion = false

const suscribir = (aviso: () => void) => {
  window.addEventListener(EVENTO, aviso)
  return () => window.removeEventListener(EVENTO, aviso)
}
const leer = () => {
  if (aceptadoEnSesion) return true
  try { return aceptoVigente(localStorage) } catch { return false }
}

export function useAceptacionTerminos() {
  const aceptado = useSyncExternalStore(suscribir, leer, () => false)
  const aceptar = useCallback(() => {
    aceptadoEnSesion = true
    try { registrarAceptacion(localStorage) } catch { /* sin almacenamiento */ }
    window.dispatchEvent(new Event(EVENTO))
  }, [])
  return { aceptado, aceptar }
}

const enlace: React.CSSProperties = {
  background: 'none', border: 'none', padding: 0, cursor: 'pointer', font: 'inherit',
  color: 'var(--c-brand-text)', textDecoration: 'underline', fontWeight: 700,
}

/**
 * Casilla de autorización para los formularios que recogen datos personales. Una vez aceptada, la
 * app lo recuerda (con la versión y la fecha) y el formulario solo muestra una nota.
 */
export default function AceptaTerminos() {
  const { aceptado, aceptar } = useAceptacionTerminos()
  if (aceptado) {
    return (
      <p style={{ fontSize: 11.5, color: 'var(--c-muted)', margin: '8px 0 0', lineHeight: 1.45 }}>
        Aceptaste los términos y el tratamiento de tus datos (Ley 1581 de 2012).{' '}
        <button type="button" style={enlace} onClick={() => irA('terminos')}>Ver términos</button>
      </p>
    )
  }
  return (
    <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', margin: '10px 0 0', fontSize: 12.5, lineHeight: 1.5, color: 'var(--c-text)', cursor: 'pointer' }}>
      <input
        type="checkbox"
        checked={false}
        onChange={e => { if (e.target.checked) aceptar() }}
        style={{ width: 20, height: 20, marginTop: 1, flexShrink: 0 }}
      />
      <span>
        He leído y acepto los{' '}
        <button type="button" style={enlace} onClick={e => { e.preventDefault(); e.stopPropagation(); irA('terminos') }}>
          Términos y Condiciones
        </button>{' '}
        y <strong>autorizo el tratamiento de mis datos personales</strong> (Ley 1581 de 2012). <span className="req">*</span>
      </span>
    </label>
  )
}
