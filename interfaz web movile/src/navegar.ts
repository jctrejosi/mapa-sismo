/**
 * Cambiar de pantalla desde cualquier componente sin pasar `setPage` por todas las props.
 * `App.tsx` escucha este evento y navega.
 */
export const EVENTO_IR = 'monitor:ir'

export function irA(pantalla: string): void {
  window.dispatchEvent(new CustomEvent(EVENTO_IR, { detail: pantalla }))
}
