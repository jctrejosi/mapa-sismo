import { useRef } from "react"
import { Capacitor } from "@capacitor/core"
import { compressImage } from "../store"
import { CameraIcon, ImageUpIcon, XIcon } from "lucide-react"

interface ImageInputProps {
  value?: string
  onChange: (b64: string | undefined) => void
  /** En móvil/reportes muestra dos botones: tomar foto (cámara) y subir imagen. */
  capture?: boolean
}

export default function ImageInput({ value, onChange, capture }: ImageInputProps) {
  const galleryRef = useRef<HTMLInputElement>(null)
  const cameraRef = useRef<HTMLInputElement>(null)

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    // Las fotos de cámara suelen pesar varios MB: comprimimos primero y
    // validamos el tamaño del RESULTADO (el backend acepta hasta 5 MB).
    if (file.size > 25 * 1024 * 1024) { alert("La imagen es demasiado grande (máx. 25MB)"); return }
    try {
      const b64 = await compressImage(file)
      if (b64.length > 6 * 1024 * 1024) { alert("La imagen sigue siendo muy pesada después de comprimirla. Intenta con otra foto."); return }
      onChange(b64)
    } catch {
      alert("No se pudo procesar la imagen")
    }
  }

  function clear() {
    onChange(undefined)
    if (galleryRef.current) galleryRef.current.value = ""
    if (cameraRef.current) cameraRef.current.value = ""
  }

  return (
    <div>
      {value ? (
        <div style={{ position: "relative", display: "inline-block" }}>
          <img src={value} alt="Vista previa" style={{ width: 120, height: 90, objectFit: "cover", borderRadius: 8, border: "1px solid var(--c-border)" }} />
          <button
            onClick={clear}
            style={{ position: "absolute", top: -6, right: -6, background: "var(--c-danger)", color: "#fff", border: "none", borderRadius: "50%", width: 22, height: 22, cursor: "pointer", lineHeight: 1, display: "inline-flex", alignItems: "center", justifyContent: "center", padding: 0 }}
            aria-label="Quitar foto"
          ><XIcon size={13} aria-hidden /></button>
        </div>
      ) : capture ? (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" onClick={() => cameraRef.current?.click()} className="btn btn-sm btn-outline"><CameraIcon size={15} aria-hidden /> Tomar foto</button>
          <button type="button" onClick={() => galleryRef.current?.click()} className="btn btn-sm btn-outline"><ImageUpIcon size={15} aria-hidden /> Subir imagen</button>
          <div style={{ width: "100%", fontSize: "0.75rem", color: "var(--c-subtle)" }}>JPG, PNG, WEBP · máx. 4MB</div>
        </div>
      ) : (
        <div
          onClick={() => galleryRef.current?.click()}
          style={{ border: "1.5px dashed var(--c-border)", borderRadius: 8, padding: "20px", textAlign: "center", cursor: "pointer", color: "var(--c-subtle)", fontSize: "0.85rem", transition: "border-color 0.15s" }}
          onMouseEnter={e => (e.currentTarget.style.borderColor = "var(--c-brand-text)")}
          onMouseLeave={e => (e.currentTarget.style.borderColor = "var(--c-border)")}
        >
          <CameraIcon size={22} aria-hidden style={{ display: 'block', margin: '0 auto 6px' }} />
          Agregar foto (opcional)
          <div style={{ fontSize: "0.75rem", marginTop: 4 }}>JPG, PNG, WEBP · máx. 4MB</div>
        </div>
      )}

      {/* Cargar desde galería */}
      <input ref={galleryRef} type="file" accept="image/jpeg,image/png,image/webp" style={{ display: "none" }} onChange={handleFile} />
      {/* Tomar foto con cámara (capture). En el APK el WebView solo abre la
          cámara si el accept es "image/*"; en navegador se listan los tipos
          explícitos para que iOS convierta HEIC a JPEG. */}
      <input
        ref={cameraRef}
        type="file"
        accept={Capacitor.isNativePlatform() ? "image/*" : "image/jpeg,image/png,image/webp"}
        capture="environment"
        style={{ display: "none" }}
        onChange={handleFile}
      />
    </div>
  )
}
