import { useState } from 'react'
import { XIcon } from 'lucide-react'
import { irA } from '../navegar'
import { useAceptacionTerminos } from './AceptaTerminos'

const CLAVE_OCULTO = 'cr_terminos_oculto'

/**
 * Aviso de la primera vez: informa del tratamiento de datos y pide la aceptación. NO bloquea el
 * mapa (en una emergencia no se puede obligar a leer antes de ver ayuda); se puede cerrar y los
 * formularios que piden datos personales exigen la aceptación igualmente.
 */
export default function TerminosBanner({ ocultar }: { ocultar?: boolean }) {
  const { aceptado, aceptar } = useAceptacionTerminos()
  const [cerrado, setCerrado] = useState(() => {
    try { return sessionStorage.getItem(CLAVE_OCULTO) === '1' } catch { return false }
  })
  if (aceptado || cerrado || ocultar) return null

  const cerrar = () => {
    setCerrado(true)
    try { sessionStorage.setItem(CLAVE_OCULTO, '1') } catch { /* sin almacenamiento */ }
  }

  return (
    <div className="terminos-banner" role="region" aria-label="Términos y tratamiento de datos">
      <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.45, color: 'var(--c-text)' }}>
        Tus datos se usan solo para coordinar la emergencia (Ley 1581 de 2012). Al reportar aceptas los términos.
      </p>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
        <button type="button" className="btn btn-primary" style={{ padding: '6px 14px', fontSize: 13 }} onClick={aceptar}>Aceptar</button>
        <button type="button" className="btn btn-outline" style={{ padding: '6px 14px', fontSize: 13 }} onClick={() => irA('terminos')}>Leer términos</button>
        <button type="button" onClick={cerrar} aria-label="Cerrar este aviso por ahora" style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--c-subtle)', fontSize: 18, lineHeight: 1 }}>
          <XIcon className="ico" size="1em" aria-hidden />
        </button>
      </div>
    </div>
  )
}
