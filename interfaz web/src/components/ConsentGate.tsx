import { useState, type ReactNode } from 'react'
import { ArrowLeftIcon, ShieldCheckIcon, TriangleAlertIcon } from 'lucide-react'
import logo from '../../assets/logo-sismico.webp'
import TerminosPage from '../pages/TerminosPage'
import { useAceptacionTerminos } from './AceptaTerminos'

/**
 * Pantalla de aceptación del primer uso (Habeas Data, Ley 1581 de 2012).
 *
 * Sin aceptar no se entra: la app NO se monta, así que no se carga nada ni se piden permisos
 * (ubicación, micrófono, Bluetooth, notificaciones) antes de que la persona haya autorizado el
 * tratamiento de sus datos. Es corta a propósito: tres ideas, un solo botón y la línea del 123;
 * quien quiera el texto completo lo abre desde aquí.
 *
 * La aceptación se guarda en el teléfono con la versión de los términos y la fecha, y funciona sin
 * conexión. Si cambian los términos (`VERSION_TERMINOS`), vuelve a pedirse.
 */
export default function ConsentGate({ children }: { children: ReactNode }) {
  const { aceptado, aceptar } = useAceptacionTerminos()
  const [leyendo, setLeyendo] = useState(false)

  if (aceptado) return <>{children}</>

  // Texto completo: la propia página de términos trae su botón «Acepto los términos».
  if (leyendo) {
    return (
      <div style={{ position: 'fixed', inset: 0, overflowY: 'auto', background: 'var(--c-bg)', zIndex: 6000 }}>
        <div style={{ position: 'sticky', top: 0, zIndex: 1, background: 'var(--c-surface)', borderBottom: '1px solid var(--c-border)', padding: '10px 16px' }}>
          <button type="button" className="btn btn-outline" onClick={() => setLeyendo(false)} style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <ArrowLeftIcon className="ico" size="1em" aria-hidden /> Volver
          </button>
        </div>
        <TerminosPage />
      </div>
    )
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="consent-titulo"
      style={{ position: 'fixed', inset: 0, overflowY: 'auto', background: 'var(--c-bg)', zIndex: 6000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
    >
      <div className="card" style={{ width: '100%', maxWidth: 460, padding: 24, margin: 'auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
          <img src={logo} alt="" width={52} height={52} style={{ borderRadius: 12, flexShrink: 0 }} />
          <h1 id="consent-titulo" style={{ fontSize: 20, fontWeight: 800, color: 'var(--c-text)', margin: 0, lineHeight: 1.2 }}>
            Antes de entrar a Monitor sísmico
          </h1>
        </div>

        <div className="alert-red" style={{ marginBottom: 14, fontSize: 13 }}>
          <strong><TriangleAlertIcon className="ico" size="1em" aria-hidden /> Si estás en peligro, llama al 123.</strong>{' '}
          Esta plataforma no es un canal de emergencia.
        </div>

        {/* El reset de estilos quita las viñetas de las listas: se piden explícitamente. */}
        <ul style={{ margin: '0 0 14px', paddingLeft: 20, listStyle: 'disc', fontSize: 14, lineHeight: 1.6, color: 'var(--c-text)' }}>
          <li style={{ marginBottom: 8 }}>Usamos tus datos (nombre, teléfono, ubicación, fotos y voz) <strong>solo para coordinar la atención</strong> de la emergencia.</li>
          <li style={{ marginBottom: 8 }}>Tu teléfono y tu cédula <strong>no se muestran</strong> en el mapa público, y puedes editar o borrar lo que publiques con tu PIN.</li>
          <li>Algunos servicios técnicos que usamos (voz, inteligencia artificial, mensajería) pueden estar fuera de Colombia.</li>
        </ul>

        <p style={{ margin: '0 0 16px', fontSize: 12.5, lineHeight: 1.55, color: 'var(--c-muted)' }}>
          Al pulsar «Aceptar y entrar» autorizas el tratamiento de tus datos personales (Ley 1581 de 2012) y aceptas los
          Términos y Condiciones. Sin aceptar no se puede usar la plataforma.
        </p>

        <button type="button" className="btn btn-primary" onClick={aceptar} style={{ width: '100%', padding: '12px 16px', fontSize: 16, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
          <ShieldCheckIcon className="ico" size="1.1em" aria-hidden /> Aceptar y entrar
        </button>
        <button type="button" className="btn btn-outline" onClick={() => setLeyendo(true)} style={{ width: '100%', marginTop: 10 }}>
          Leer los términos completos
        </button>
      </div>
    </div>
  )
}
