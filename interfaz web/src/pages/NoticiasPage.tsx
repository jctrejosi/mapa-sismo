import type { Store } from '../store'
import { fmtFechaLarga } from '../store'
import SaverImg from '../components/SaverImg'
import { CalendarIcon, InboxIcon, MegaphoneIcon, NewspaperIcon, PenLineIcon } from 'lucide-react'

interface Props { store: Store }

export default function NoticiasPage({ store }: Props) {
  const { ciudad, noticias } = store
  const matchesCiudad = (c: string | null) => ciudad === 'Colombia' || c === ciudad
  const filtered = noticias.filter(n => n.ciudad === null || matchesCiudad(n.ciudad))

  return (
    <div style={{ background: 'var(--c-bg)', minHeight: '100%' }}>
      <div style={{ maxWidth: 720, margin: '0 auto', padding: '24px 16px 80px', width: '100%' }}>
        <div className="page-header">
          <div>
            <h1 className="page-title"><NewspaperIcon className="ico" size="1em" aria-hidden /> Noticias y comunicados</h1>
            <p className="page-subtitle">Comunicados oficiales del equipo coordinador · {ciudad}</p>
          </div>
        </div>

        {filtered.length === 0 && (
          <div className="empty-state">
            <div className="empty-state-icon"><InboxIcon className="ico" size="1em" aria-hidden /></div>
            <p>No hay comunicados publicados todavía.</p>
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          {filtered.map((n, i) => (
            <article key={n.id} className="card" style={{ overflow: 'hidden' }}>
              {n.imagen && (
                <a href={n.imagen} target="_blank" rel="noreferrer">
                  <SaverImg src={n.imagen} alt="Foto" style={{ width: '100%', height: 200, objectFit: 'cover', display: 'block' }} />
                </a>
              )}
              <div style={{ padding: '20px 24px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
                  {n.ciudad === null && (
                    <span className="tag tag-yellow"><MegaphoneIcon className="ico" size="1em" aria-hidden /> TODAS LAS CIUDADES</span>
                  )}
                  {i === 0 && <span className="tag tag-blue">RECIENTE</span>}
                </div>
                <h2 style={{ fontSize: 18, fontWeight: 700, color: 'var(--c-text)', margin: '0 0 8px', lineHeight: 1.4 }}>{n.titulo}</h2>
                <p style={{ fontSize: 13, color: 'var(--c-subtle)', margin: '0 0 16px', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span><CalendarIcon className="ico" size="1em" aria-hidden /> {fmtFechaLarga(n.fecha)}</span>
                  <span style={{ color: '#e1e4e9' }}>·</span>
                  <span><PenLineIcon className="ico" size="1em" aria-hidden /> {n.autor}</span>
                </p>
                <div style={{ fontSize: 14, color: 'var(--c-text-2)', lineHeight: 1.75, whiteSpace: 'pre-line' }}>
                  {n.contenido}
                </div>
              </div>
            </article>
          ))}
        </div>
      </div>
    </div>
  )
}
