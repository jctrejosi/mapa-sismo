import type { ReactNode } from 'react'
import { FileTextIcon, ShieldCheckIcon, TriangleAlertIcon } from 'lucide-react'
import { VERSION_TERMINOS } from '../terminos'
import { useAceptacionTerminos } from '../components/AceptaTerminos'

/*
 * TEXTO DE REFERENCIA preparado por el equipo a partir de lo que la plataforma realmente hace
 * (datos que recoge, proveedores que usa, reglas de privacidad del backend). Antes de un uso
 * institucional debe revisarlo la asesoría jurídica, y hay que completar los dos datos de abajo.
 *
 * Si se cambia el contenido, sube `VERSION_TERMINOS` en `src/terminos.ts`: así la app vuelve a pedir
 * la aceptación a quienes aceptaron la versión anterior.
 */
const RESPONSABLE = 'Equipo desarrollador de Monitor sísmico (proyecto del Hackathon UNAL Manizales 2026)'
/** Canal para consultas, reclamos y solicitudes de los titulares. Completar antes del uso público. */
const CONTACTO = ''

const FECHA_LEGIBLE = '21 de noviembre de 2026'

const texto: React.CSSProperties = { fontSize: 14, color: 'var(--c-muted)', margin: '0 0 10px', lineHeight: 1.65 }
// `listStyle: disc`: el reset de estilos de la app quita las viñetas de las listas.
const lista: React.CSSProperties = { fontSize: 14, color: 'var(--c-muted)', margin: '0 0 10px', paddingLeft: 20, listStyle: 'disc', lineHeight: 1.65 }

function Seccion({ n, titulo, children }: { n: number; titulo: string; children: ReactNode }) {
  return (
    <section className="card" style={{ padding: 22, marginBottom: 14 }} aria-labelledby={`t-${n}`}>
      <h2 id={`t-${n}`} style={{ fontSize: 16, fontWeight: 700, color: 'var(--c-text)', margin: '0 0 12px' }}>
        {n}. {titulo}
      </h2>
      {children}
    </section>
  )
}

export default function TerminosPage() {
  const { aceptado, aceptar } = useAceptacionTerminos()

  return (
    <div style={{ background: 'var(--c-bg)', minHeight: '100%' }}>
      <div style={{ maxWidth: 720, margin: '0 auto', padding: '24px 16px 80px', width: '100%' }}>
        <div className="page-header">
          <div>
            <h1 className="page-title"><FileTextIcon className="ico" size="1em" aria-hidden /> Términos y condiciones</h1>
            <p className="page-subtitle">Uso de la plataforma y tratamiento de datos personales · Versión {VERSION_TERMINOS} · {FECHA_LEGIBLE}</p>
          </div>
        </div>

        <div className="alert-red" style={{ marginBottom: 16 }}>
          <strong><TriangleAlertIcon className="ico" size="1em" aria-hidden /> Esta plataforma NO es un canal de emergencia.</strong>{' '}
          Si hay riesgo para la vida, llama a la línea <strong>123</strong> o a los organismos de socorro.
        </div>

        <Seccion n={1} titulo="Qué es Monitor sísmico">
          <p style={texto}>
            Monitor sísmico es una plataforma ciudadana de apoyo a la coordinación después de un sismo. Reúne en un mapa los
            reportes de la comunidad (necesidades, ofrecimientos de ayuda, daños en viviendas, puntos de apoyo y mascotas
            perdidas) y alertas de monitoreo, para que el Puesto de Mando Unificado (PMU) y las entidades de atención
            decidan con información ordenada y no con mensajes dispersos.
          </p>
          <p style={{ ...texto, marginBottom: 0 }}>
            Es una <strong>prueba de concepto</strong> desarrollada en el marco del Hackathon UNAL Manizales 2026 (Reto 5: Datos,
            alerta y coordinación). Usarla no garantiza que alguien atienda tu reporte.
          </p>
        </Seccion>

        <Seccion n={2} titulo="Uso adecuado">
          <ul style={lista}>
            <li>Reporta solo hechos reales y con tus datos reales. No hagas reportes falsos ni suplantes a otra persona.</li>
            <li>No publiques datos de terceros (teléfonos, cédulas, direcciones) sin su consentimiento, ni contenido ofensivo o ilegal.</li>
            <li>No intentes vulnerar, saturar ni extraer información de la plataforma.</li>
            <li>Los reportes pasan por verificaciones automáticas y revisión humana: detección de duplicados, revisión de fotografías
              y contraste con otras fuentes. Un reporte puede marcarse como duplicado o no verificado, u ocultarse, si incumple estas reglas.</li>
          </ul>
        </Seccion>

        <Seccion n={3} titulo="Qué datos recogemos y para qué">
          <p style={texto}>Solo recogemos lo necesario para coordinar la atención de la emergencia:</p>
          <ul style={lista}>
            <li><strong>Identificación y contacto:</strong> nombre y teléfono de quien reporta, ofrece ayuda o es contacto; y la cédula en los
              reportes de daños. Sirven para coordinar visitas técnicas, confirmarte tu reporte (con un radicado o PIN, por WhatsApp o mensaje)
              y evitar duplicados.</li>
            <li><strong>Ubicación:</strong> las coordenadas de tu dispositivo (solo si das el permiso) y la dirección que escribas. Sirven para
              ubicar el reporte en el mapa, mostrarte dónde estás y ordenar lo que tienes más cerca. Para calcular la distancia por calles,
              tu posición se envía a nuestro servidor, que usa un motor de rutas propio; no se guarda.</li>
            <li><strong>Fotografías:</strong> las que adjuntes. Se analizan para detectar imágenes repetidas, manipuladas o que no corresponden.</li>
            <li><strong>Voz y conversación con Sísmico:</strong> el audio de tus frases se envía a un servicio de transcripción para convertirlo en
              texto (sin conexión se procesa en tu teléfono), y los mensajes del chat se procesan con modelos de lenguaje. Sirven para que puedas
              reportar hablando. No escribas en el chat datos que no quieras compartir.</li>
            <li><strong>Datos técnicos:</strong> un identificador anónimo de visita, tus preferencias (tema, modo ahorro) y, si activas el modo de
              auxilio, una señal breve de auxilio por Bluetooth hacia teléfonos cercanos.</li>
            <li><strong>En tu teléfono:</strong> una copia de los datos y los reportes que aún no se han enviado, para que la app funcione sin conexión.</li>
          </ul>
          <p style={{ ...texto, marginBottom: 0 }}>No se usan con fines comerciales ni publicitarios.</p>
        </Seccion>

        <Seccion n={4} titulo="Tu autorización">
          <p style={texto}>
            Al pulsar «Aceptar y entrar» (o «Acepto los términos», o al marcar «He leído y acepto…» en un formulario), autorizas de forma <strong>previa, expresa e informada</strong> el tratamiento de tus
            datos personales para las finalidades descritas, conforme a la <strong>Ley 1581 de 2012</strong> (Habeas Data), el Decreto 1377 de 2013
            (compilado en el Decreto 1074 de 2015) y el artículo 15 de la Constitución Política. Puedes revocar la autorización en cualquier momento.
            En tu teléfono se guarda qué versión de estos términos aceptaste y cuándo.
          </p>
          <ul style={{ ...lista, marginBottom: 0 }}>
            <li><strong>Datos sensibles:</strong> no los solicitamos. Una fotografía puede revelarlos (por ejemplo, de salud): adjuntarla es opcional.</li>
            <li><strong>Niñas, niños y adolescentes:</strong> no publiques sus datos sin la autorización de su madre, padre o representante legal.</li>
          </ul>
        </Seccion>

        <Seccion n={5} titulo="Qué se publica y qué no">
          <ul style={{ ...lista, marginBottom: 0 }}>
            <li>En el mapa y en la API abierta <strong>no se muestran</strong> los teléfonos de quienes piden ayuda ni de voluntarios, ni la cédula;
              en los reportes de daños públicos tampoco se muestra el nombre.</li>
            <li>Los datos completos los ve solo el personal autorizado del panel de administración, para coordinar la atención.</li>
            <li>Lo que escribas en <strong>textos libres</strong> (descripciones, títulos, nombres de ofrecimientos) sí puede ser visible: no escribas
              ahí teléfonos, cédulas ni datos personales.</li>
          </ul>
        </Seccion>

        <Seccion n={6} titulo="Con quién se comparten los datos">
          <p style={texto}>
            Para funcionar usamos proveedores que pueden tratar datos en nombre del proyecto: infraestructura de alojamiento y protección de red
            (servidor propio y Cloudflare); servicios de transcripción de voz y modelos de lenguaje para el asistente y la clasificación de reportes
            (como Groq, DeepSeek y OpenRouter); almacenamiento de imágenes (Cloudinary); mensajería (WhatsApp) para confirmar reportes; y mapas
            (OpenStreetMap y Esri).
          </p>
          <p style={{ ...texto, marginBottom: 0 }}>
            Algunos pueden estar fuera de Colombia: al aceptar autorizas esa transmisión y transferencia. Las entidades que coordinan la atención
            (por ejemplo, el PMU) podrán acceder a la información que necesiten para atender los reportes.
          </p>
        </Seccion>

        <Seccion n={7} titulo="Tus derechos y cómo ejercerlos">
          <p style={texto}>Como titular de los datos tienes derecho a:</p>
          <ul style={lista}>
            <li>Conocer, actualizar y rectificar tus datos.</li>
            <li>Solicitar prueba de la autorización y ser informado del uso que se les ha dado.</li>
            <li>Revocar la autorización y pedir la supresión de tus datos cuando no se respeten los principios y garantías legales.</li>
            <li>Acceder de forma gratuita a tus datos y presentar quejas ante la Superintendencia de Industria y Comercio (sic.gov.co).</li>
          </ul>
          <p style={texto}>
            <strong>Desde la app:</strong> con el PIN de 4 dígitos o el número de radicado que recibiste puedes editar o eliminar tu publicación en
            cualquier momento.
          </p>
          <p style={{ ...texto, marginBottom: 0 }}>
            <strong>Consultas, reclamos y solicitudes:</strong>{' '}
            {CONTACTO || 'el canal de contacto del responsable se publicará aquí antes del uso público de la plataforma'}. Las consultas se
            responden en un máximo de 10 días hábiles y los reclamos en un máximo de 15 días hábiles, como indica la ley.
          </p>
        </Seccion>

        <Seccion n={8} titulo="Conservación y seguridad">
          <p style={texto}>
            Conservamos los datos mientras dure la emergencia y el tiempo necesario para la coordinación y para cumplir obligaciones legales. Aún no
            hay un plazo fijo de conservación definido; se informará aquí cuando se establezca.
          </p>
          <p style={{ ...texto, marginBottom: 0 }}>
            Usamos conexión cifrada (HTTPS), ocultamos los teléfonos en las respuestas públicas y limitamos el acceso a los datos completos al personal
            autorizado. Ningún sistema es infalible, y no podemos garantizar seguridad absoluta.
          </p>
        </Seccion>

        <Seccion n={9} titulo="Funcionamiento sin conexión">
          <p style={{ ...texto, marginBottom: 0 }}>
            Si no hay internet, tu reporte se guarda en el teléfono y se envía cuando vuelva la conexión. Mientras tanto, la app puede emitir una señal
            de auxilio por Bluetooth hacia teléfonos cercanos y, si hay un nodo de emergencia a la vista, entregarle el reporte para que lo suba.
          </p>
        </Seccion>

        <Seccion n={10} titulo="Responsabilidad">
          <p style={{ ...texto, marginBottom: 0 }}>
            La información la aportan personas y puede ser incompleta, desactualizada o inexacta. La plataforma se ofrece «tal cual», sin garantía de
            disponibilidad ni de que las alertas y notificaciones lleguen a tiempo. El equipo no responde por decisiones tomadas solo con esta
            información: contrástala siempre con fuentes oficiales.
          </p>
        </Seccion>

        <Seccion n={11} titulo="Cambios, responsable y ley aplicable">
          <p style={texto}>
            Si estos términos cambian, se actualizará la versión y la fecha, y se volverá a pedir tu aceptación.
          </p>
          <p style={texto}><strong>Responsable del tratamiento:</strong> {RESPONSABLE}.</p>
          <p style={{ ...texto, marginBottom: 0 }}>Estos términos se rigen por las leyes de la República de Colombia.</p>
        </Seccion>

        <div className="card" style={{ padding: 20, display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
          <ShieldCheckIcon className="ico" size="1.6em" aria-hidden style={{ color: 'var(--c-brand-text)', flexShrink: 0 }} />
          {aceptado ? (
            <p style={{ ...texto, margin: 0, flex: 1 }}>Ya aceptaste esta versión de los términos y del tratamiento de datos.</p>
          ) : (
            <>
              <p style={{ ...texto, margin: 0, flex: 1, minWidth: 200 }}>Al aceptar autorizas el tratamiento de tus datos como se describe arriba.</p>
              <button type="button" className="btn btn-primary" onClick={aceptar}>Acepto los términos</button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
