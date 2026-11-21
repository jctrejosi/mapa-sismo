# Firma de release — monitor-sismico

La app se firma con el keystore `signing/monitor-sismico.jks`, alias
`monitor-sismico` (RSA 4096, validez 10 000 días).

| Dato | Valor |
|---|---|
| Alias | `monitor-sismico` |
| SHA-1 | `C0:10:3B:A2:58:BD:85:B5:D6:7E:A4:56:7E:92:FD:0B:56:8C:C7:10` |
| SHA-256 | `87:D1:45:41:B4:1A:2A:98:88:80:6A:84:56:8A:2A:8B:40:3A:B9:5A:B6:38:0F:E4:62:56:1A:5B:C7:35:63:0F` |

## Archivos

- `monitor-sismico.jks`: keystore con la clave privada. **Nunca** se versiona.
- `monitor-signing.properties`: ruta y contraseñas del keystore. **Nunca** se
  versiona (está en `.gitignore`).
- `monitor-signing.properties.example`: plantilla sin credenciales.

Guarda una copia segura del `.jks` y su contraseña **fuera del repositorio**: si
pierdes el keystore no podrás instalar actualizaciones encima de la app ya
distribuida (Android rechaza el APK con `INSTALL_FAILED_UPDATE_INCOMPATIBLE`
cuando cambia la firma).

## Cómo se aplica

`android/app/build.gradle` lee `signing/monitor-signing.properties` y, si
existe, firma el build de `release` con ese keystore. Si no existe, el APK de
release queda **sin firmar** (no instalable); `../build-apk.sh` aborta en ese
caso para que nunca se distribuya un APK firmado con la clave de debug.

```bash
cd "interfaz web movile"
./build-apk.sh                 # compila, firma, verifica y publica en la web
./build-apk.sh --install       # además instala en el dispositivo por USB
./build-apk.sh --no-publish    # no copia el APK a interfaz web/public/apk/
```

## Verificar

```bash
"$ANDROID_HOME/build-tools/36.0.0/apksigner" verify --print-certs \
  apk/monitor-sismico-<version>.apk
```

Debe mostrar `CN=monitor-sismico` y el SHA-256 de la tabla.

## Nota sobre la firma de debug

`npm run apk` (variante `assembleDebug`) firma con la clave de debug del equipo,
que es distinta en cada máquina. Un APK de debug **no** se puede instalar encima
de este release (y viceversa): para pasar de uno a otro hay que desinstalar la
app primero. Usa siempre `./build-apk.sh` para distribuir.
