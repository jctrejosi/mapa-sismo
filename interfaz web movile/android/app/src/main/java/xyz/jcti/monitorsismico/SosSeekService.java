package xyz.jcti.monitorsismico;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashSet;
import java.util.Set;

/**
 * Servicio en primer plano: búsqueda permanente de señales de auxilio.
 *
 * Sondea la red local del nodo "sismico" (http://192.168.4.1/api/sos) cada
 * pocos segundos. Mientras la app está en primer plano, la alerta en vivo la
 * gestiona el WebView; este servicio cubre el caso de la app en segundo plano:
 * al captar una señal nueva notifica y vibra para que el dueño se entere.
 *
 * Sólo actúa si el teléfono está en la red del nodo; fuera de ella es un
 * no-op silencioso.
 */
public class SosSeekService extends Service {

    private static final String CHANNEL_ID = "sismico_seek";
    private static final int NOTIF_BUSY = 4242;
    private static final int NOTIF_ALERT = 4243;
    private static final long POLL_MS = 4000;

    /** true = la app está visible y ya avisa ella; el servicio no duplica. */
    private static volatile boolean appForeground = true;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Set<String> seen = new HashSet<>();
    private boolean polling = false;

    public static void setForeground(boolean foreground) {
        appForeground = foreground;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        createChannel();
        Notification busy = new Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(getApplicationInfo().icon)
            .setContentTitle("Buscando señales de auxilio")
            .setContentText("Escuchando la red local sismico en segundo plano")
            .setOngoing(true)
            .setCategory(Notification.CATEGORY_SERVICE)
            .build();

        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTIF_BUSY, busy, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
        } else {
            startForeground(NOTIF_BUSY, busy);
        }

        loadSeen();
        handler.removeCallbacks(pollRunnable);
        handler.post(pollRunnable);
        return START_STICKY;
    }

    private final Runnable pollRunnable = new Runnable() {
        @Override
        public void run() {
            pollNode();
            handler.postDelayed(this, POLL_MS);
        }
    };

    @Override
    public void onDestroy() {
        handler.removeCallbacks(pollRunnable);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    // ── Red local del nodo ──────────────────────────────────────────────────

    private void pollNode() {
        if (polling) return;
        polling = true;

        new Thread(() -> {
            try {
                HttpURLConnection conn = (HttpURLConnection)
                    new URL("http://192.168.4.1/api/sos?limit=20").openConnection();
                conn.setConnectTimeout(2500);
                conn.setReadTimeout(2500);
                int code = conn.getResponseCode();
                if (code != 200) {
                    conn.disconnect();
                    return;
                }

                StringBuilder body = new StringBuilder();
                BufferedReader reader =
                    new BufferedReader(new InputStreamReader(conn.getInputStream()));
                String line;
                while ((line = reader.readLine()) != null) body.append(line);
                reader.close();
                conn.disconnect();

                JSONObject root = new JSONObject(body.toString());
                JSONArray items = root.optJSONArray("items");
                if (items == null) return;

                for (int i = 0; i < items.length(); i++) {
                    JSONObject item = items.getJSONObject(i);
                    String id = item.optString("id", "");
                    if (id.isEmpty() || seen.contains(id)) continue;
                    seen.add(id);
                    persistSeen();
                    onNewCapture(item);
                }
            } catch (Exception ignored) {
                // Fuera de la red del nodo o nodo caído: no es un error.
            } finally {
                polling = false;
            }
        }).start();
    }

    private void onNewCapture(JSONObject item) {
        if (appForeground) return; // la app visible ya alerta y vibra

        String tipo = item.optString("tipo", "Auxilio");
        String descripcion = item.optString("descripcion", "");
        String msg = tipo + (descripcion.isEmpty() ? "" : ": " + descripcion);

        createChannel();
        Notification alert = new Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(getApplicationInfo().icon)
            .setContentTitle("¡Alerta cercana!")
            .setContentText(msg)
            .setStyle(new Notification.BigTextStyle().bigText(msg))
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_ALARM)
            .build();

        NotificationManager nm =
            (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(NOTIF_ALERT, alert);

        vibrate();
    }

    private void vibrate() {
        try {
            Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (v == null || !v.hasVibrator()) return;
            long[] pattern = { 0, 250, 120, 250, 120, 500 };
            if (Build.VERSION.SDK_INT >= 26) {
                v.vibrate(VibrationEffect.createWaveform(pattern, -1));
            } else {
                v.vibrate(pattern, -1);
            }
        } catch (Exception ignored) {
            // noop
        }
    }

    // ── Canal de notificación y deduplicación persistente ───────────────────

    private void createChannel() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm =
            (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel channel =
            new NotificationChannel(CHANNEL_ID, "Alertas de auxilio",
                NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("Señales de auxilio detectadas en la red local");
        nm.createNotificationChannel(channel);
    }

    private SharedPreferences prefs() {
        return getSharedPreferences("sos_seek", MODE_PRIVATE);
    }

    private void loadSeen() {
        seen.clear();
        Set<String> saved = prefs().getStringSet("ids", null);
        if (saved != null) seen.addAll(saved);
    }

    private void persistSeen() {
        // Tope de 200 ids para no crecer sin límite.
        Set<String> toSave = new HashSet<>(seen);
        if (toSave.size() > 200) {
            Set<String> trimmed = new HashSet<>();
            int n = 0;
            for (String id : toSave) {
                if (n++ >= 200) break;
                trimmed.add(id);
            }
            toSave = trimmed;
        }
        prefs().edit().putStringSet("ids", toSave).apply();
    }
}
