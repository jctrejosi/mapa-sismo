package xyz.jcti.monitorsismico;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

/**
 * Actualización de la propia APK desde dentro de la app.
 *
 * El WebView descarga el APK por su cuenta (no sabe lanzar el instalador), así
 * que este plugin baja el archivo con HttpURLConnection, verifica su SHA-256
 * contra el manifiesto publicado y abre el instalador de Android mediante el
 * FileProvider que ya declara la app.
 *
 * Android 8+ exige que la app tenga «Instalar apps desconocidas» permitido:
 * `canInstall()` lo consulta y `openInstallSettings()` lleva a esa pantalla.
 */
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {

    /** ¿Puede esta app lanzar el instalador de paquetes? (Android 8+) */
    private boolean canInstall() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return getContext().getPackageManager().canRequestPackageInstalls();
        }
        return true;
    }

    @PluginMethod
    public void canInstall(PluginCall call) {
        JSObject result = new JSObject();
        result.put("granted", canInstall());
        call.resolve(result);
    }

    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent intent = new Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + getContext().getPackageName())
            );
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
        }
        JSObject result = new JSObject();
        result.put("opened", true);
        call.resolve(result);
    }

    /**
     * Descarga el APK y abre el instalador del sistema.
     * options: { url, sha256?, fileName? }
     */
    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        final String url = call.getString("url");
        final String sha256 = call.getString("sha256");
        // Solo el nombre: así un manifiesto alterado no puede escribir fuera de la carpeta de descargas.
        final String fileName = new File(call.getString("fileName", "monitor-sismico.apk")).getName();

        if (url == null || url.isEmpty()) {
            call.reject("Falta la URL del APK");
            return;
        }
        if (!url.startsWith("https://")) {
            call.reject("Solo se descargan actualizaciones por HTTPS", "BAD_URL");
            return;
        }
        // Sin una huella SHA-256 válida no se instala nada: es lo que garantiza que la APK es la publicada.
        if (sha256 == null || !sha256.matches("(?i)[0-9a-f]{64}")) {
            call.reject("Falta la huella SHA-256 válida de la actualización", "BAD_HASH");
            return;
        }
        if (!canInstall()) {
            call.reject("La app no tiene permiso para instalar paquetes", "INSTALL_PERMISSION");
            return;
        }

        final Context ctx = getContext();
        new Thread(() -> {
            File dir = new File(ctx.getCacheDir(), "apk");
            File out = new File(dir, fileName);
            HttpURLConnection conn = null;
            try {
                if (!dir.exists() && !dir.mkdirs()) {
                    call.reject("No se pudo crear la carpeta de descargas");
                    return;
                }

                conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setConnectTimeout(20000);
                conn.setReadTimeout(120000);
                conn.connect();

                int code = conn.getResponseCode();
                if (code != HttpURLConnection.HTTP_OK) {
                    call.reject("La descarga falló (HTTP " + code + ")", "DOWNLOAD_FAILED");
                    return;
                }

                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                try (InputStream in = conn.getInputStream();
                     FileOutputStream fos = new FileOutputStream(out)) {
                    byte[] buffer = new byte[16 * 1024];
                    int read;
                    while ((read = in.read(buffer)) > 0) {
                        digest.update(buffer, 0, read);
                        fos.write(buffer, 0, read);
                    }
                }

                if (sha256 != null && !sha256.isEmpty()) {
                    StringBuilder hex = new StringBuilder();
                    for (byte b : digest.digest()) {
                        hex.append(String.format("%02x", b));
                    }
                    if (!hex.toString().equalsIgnoreCase(sha256)) {
                        //noinspection ResultOfMethodCallIgnored
                        out.delete();
                        call.reject("El APK descargado no coincide con la huella publicada", "BAD_HASH");
                        return;
                    }
                }

                Uri apkUri = FileProvider.getUriForFile(
                    ctx,
                    ctx.getPackageName() + ".fileprovider",
                    out
                );
                Intent installer = new Intent(Intent.ACTION_VIEW);
                installer.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installer.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(installer);

                JSObject result = new JSObject();
                result.put("ok", true);
                call.resolve(result);
            } catch (Exception e) {
                call.reject(
                    e.getMessage() != null ? e.getMessage() : "No se pudo descargar el APK",
                    "DOWNLOAD_FAILED"
                );
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        }).start();
    }

    /** Alternativa: abrir la descarga en el navegador del sistema. */
    @PluginMethod
    public void openDownloadPage(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.isEmpty()) {
            call.reject("Falta la URL del APK");
            return;
        }
        if (!url.startsWith("https://")) {
            call.reject("Solo se abren descargas por HTTPS", "BAD_URL");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }
}
