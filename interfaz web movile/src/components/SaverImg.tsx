import { useState, useSyncExternalStore, type CSSProperties, type ImgHTMLAttributes } from 'react'
import { getSaverSnapshot, isSaverOn, subscribeSaver } from '../saver'

/** Tamaño bajo el cual el marcador de posición muestra solo el icono, sin texto. */
const COMPACT_PLACEHOLDER_PX = 90

/** Propiedades de la imagen que el marcador de posición debe conservar para no mover el diseño. */
function placeholderStyle(style: CSSProperties | undefined): CSSProperties {
  return {
    width: style?.width,
    height: style?.height,
    maxHeight: style?.maxHeight,
    borderRadius: style?.borderRadius,
    flexShrink: style?.flexShrink,
    border: style?.border,
  }
}

function isCompact(style: CSSProperties | undefined): boolean {
  return typeof style?.width === 'number' && style.width < COMPACT_PLACEHOLDER_PX
}

/**
 * Imagen que respeta el modo ahorro: con el ahorro activo no descarga la foto
 * hasta que la persona la toca. Siempre usa carga diferida.
 */
export default function SaverImg(props: ImgHTMLAttributes<HTMLImageElement>) {
  const [revealed, setRevealed] = useState(false)
  useSyncExternalStore(subscribeSaver, getSaverSnapshot)

  if (isSaverOn() && !revealed) {
    const label = props.alt ? `Ver foto: ${props.alt}` : 'Ver foto'
    return (
      <button type="button" className="saver-img" style={placeholderStyle(props.style)} onClick={() => setRevealed(true)} aria-label={label} title={label}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 8h3l1.5-2h7L17 8h3v11H4Z" />
          <circle cx="12" cy="13" r="3.5" />
        </svg>
        {!isCompact(props.style) && <span>Ver foto</span>}
      </button>
    )
  }

  return <img loading="lazy" decoding="async" {...props} />
}
