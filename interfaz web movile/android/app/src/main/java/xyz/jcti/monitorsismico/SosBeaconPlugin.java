package xyz.jcti.monitorsismico;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattServer;
import android.bluetooth.BluetoothGattServerCallback;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.le.AdvertiseCallback;
import android.bluetooth.le.AdvertiseData;
import android.bluetooth.le.AdvertiseSettings;
import android.bluetooth.le.BluetoothLeAdvertiser;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.wifi.WifiManager;
import android.net.wifi.WifiNetworkSuggestion;
import android.os.Build;
import android.os.ParcelUuid;
import android.os.VibrationEffect;
import android.os.Vibrator;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.UUID;

/**
 * Baliza BLE de auxilio (rol periférico).
 *
 * El plugin oficial @capacitor-community/bluetooth-le solo hace rol central
 * (escaneo). Este plugin local expone:
 *  - una característica READ con el mensaje JSON de auxilio,
 *  - una característica WRITE para que el dispositivo cercano confirme (ACK),
 * y anuncia el servicio para que otros teléfonos lo descubran.
 *
 * También detecta "3 apagados de pantalla seguidos" como aproximación al gesto
 * de pulsar 3 veces el botón de bloqueo (Android no permite interceptar el
 * botón de power directamente).
 */
@CapacitorPlugin(
    name = "SosBeacon",
    permissions = {
        @Permission(
            alias = "ble",
            strings = {
                Manifest.permission.BLUETOOTH_SCAN,
                Manifest.permission.BLUETOOTH_ADVERTISE,
                Manifest.permission.BLUETOOTH_CONNECT
            }
        ),
        @Permission(
            alias = "wifi",
            strings = { Manifest.permission.NEARBY_WIFI_DEVICES }
        ),
        @Permission(
            alias = "notif",
            strings = { Manifest.permission.POST_NOTIFICATIONS }
        )
    }
)
public class SosBeaconPlugin extends Plugin {

    private static final UUID SERVICE_UUID =
        UUID.fromString("b7a1e5c0-5e2a-4c9a-9f3e-1a2b3c4d5e6f");
    private static final UUID CHAR_PAYLOAD_UUID =
        UUID.fromString("b7a1e5c1-5e2a-4c9a-9f3e-1a2b3c4d5e6f");
    private static final UUID CHAR_ACK_UUID =
        UUID.fromString("b7a1e5c2-5e2a-4c9a-9f3e-1a2b3c4d5e6f");

    private BluetoothLeAdvertiser advertiser;
    private BluetoothGattServer gattServer;
    private AdvertiseCallback advertiseCallback;
    private String payload = "";

    private BroadcastReceiver powerReceiver;
    private final long[] offTimes = new long[3];
    private int offIdx = 0;
    private int offFilled = 0;

    @PluginMethod
    public void startAdvertising(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
            && getPermissionState("ble") != PermissionState.GRANTED) {
            requestPermissionForAlias("ble", call, "onBlePermission");
            return;
        }
        doStart(call);
    }

    @PermissionCallback
    private void onBlePermission(PluginCall call) {
        if (getPermissionState("ble") == PermissionState.GRANTED) {
            doStart(call);
        } else {
            call.reject("Permisos de Bluetooth denegados");
        }
    }

    /**
     * Chequeo/solicitud de permisos para el arranque de la app.
     * (ubicación y escaneo los pide el plugin BLE oficial; aquí advertise/connect)
     */
    @PluginMethod
    public void requestPermissions(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
            && getPermissionState("ble") != PermissionState.GRANTED) {
            requestPermissionForAlias("ble", call, "onPermissionsResult");
            return;
        }

        JSObject ret = new JSObject();
        ret.put("granted", true);
        call.resolve(ret);
    }

    @PermissionCallback
    private void onPermissionsResult(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", getPermissionState("ble") == PermissionState.GRANTED);
        call.resolve(ret);
    }

    /**
     * Android 13+: sin NEARBY_WIFI_DEVICES el sistema no acepta la red del nodo
     * como sugerencia, y el teléfono sólo puede unirse con un diálogo.
     */
    @PluginMethod
    public void requestWifiPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && getPermissionState("wifi") != PermissionState.GRANTED) {
            requestPermissionForAlias("wifi", call, "onWifiPermission");
            return;
        }

        JSObject ret = new JSObject();
        ret.put("granted", true);
        call.resolve(ret);
    }


    /**
     * Registra la red del nodo como *sugerencia* del sistema (Android 10+).
     *
     * A diferencia del plugin externo, que abre la pantalla de "agregar red",
     * aquí no hay ninguna UI: el sistema guarda la red con su contraseña y se
     * une solo cuando el nodo está cerca.
     */
    @PluginMethod
    public void addWifiSuggestion(PluginCall call) {
        String ssid = call.getString("ssid");
        String password = call.getString("password", "");
        if (ssid == null || ssid.isEmpty()) {
            call.reject("ssid requerido");
            return;
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("motivo", "sugerencias de red no disponibles (Android < 10)");
            call.resolve(ret);
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && getPermissionState("wifi") != PermissionState.GRANTED) {
            requestPermissionForAlias("wifi", call, "onWifiSuggestionPermission");
            return;
        }
        doAddWifiSuggestion(call, ssid, password);
    }

    @PermissionCallback
    private void onWifiSuggestionPermission(PluginCall call) {
        if (getPermissionState("wifi") != PermissionState.GRANTED) {
            call.reject("Permiso de redes cercanas denegado");
            return;
        }
        doAddWifiSuggestion(call, call.getString("ssid", ""), call.getString("password", ""));
    }

    private void doAddWifiSuggestion(PluginCall call, String ssid, String password) {
        try {
            WifiManager wifi = (WifiManager) getContext().getApplicationContext()
                .getSystemService(Context.WIFI_SERVICE);
            if (wifi == null) {
                call.reject("WiFi no disponible");
                return;
            }

            WifiNetworkSuggestion.Builder builder = new WifiNetworkSuggestion.Builder()
                .setSsid(ssid)
                // Sin interacción: el sistema se une sin mostrar diálogos.
                .setIsAppInteractionRequired(false);
            if (!password.isEmpty()) {
                builder.setWpa2Passphrase(password);
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                // Red de emergencia sin internet: no debe marcarse como medida
                // (eso haría que el sistema la castigue por "no tener internet").
                builder.setIsMetered(false);
            }

            int status = wifi.addNetworkSuggestions(Collections.singletonList(builder.build()));

            JSObject ret = new JSObject();
            // Duplicado = ya estaba registrada, que es un éxito para nosotros.
            ret.put("ok", status == WifiManager.STATUS_NETWORK_SUGGESTIONS_SUCCESS
                || status == WifiManager.STATUS_NETWORK_SUGGESTIONS_ERROR_ADD_DUPLICATE);
            ret.put("status", status);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("No se pudo registrar la red: " + e.getMessage());
        }
    }

    @PermissionCallback
    private void onWifiPermission(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", getPermissionState("wifi") == PermissionState.GRANTED);
        call.resolve(ret);
    }

    /** Android 13+: la notificación persistente del servicio en segundo plano. */
    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && getPermissionState("notif") != PermissionState.GRANTED) {
            requestPermissionForAlias("notif", call, "onNotifPermission");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("granted", true);
        call.resolve(ret);
    }

    @PermissionCallback
    private void onNotifPermission(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", getPermissionState("notif") == PermissionState.GRANTED);
        call.resolve(ret);
    }

    // ── Servicio en primer plano (búsqueda permanente) ─────────────────────

    @PluginMethod
    public void startSeekService(PluginCall call) {
        Intent intent = new Intent(getContext(), SosSeekService.class);
        if (Build.VERSION.SDK_INT >= 26) {
            getContext().startForegroundService(intent);
        } else {
            getContext().startService(intent);
        }
        call.resolve();
    }

    @PluginMethod
    public void stopSeekService(PluginCall call) {
        getContext().stopService(new Intent(getContext(), SosSeekService.class));
        call.resolve();
    }

    @PluginMethod
    public void setSeekForeground(PluginCall call) {
        boolean foreground = call.getBoolean("foreground", true);
        SosSeekService.setForeground(foreground);
        call.resolve();
    }

    /**
     * Vibración de la alerta. Se hace en nativo porque el WebView no siempre
     * tiene disponible la API de vibración, y aquí sí funciona con la app en
     * primer plano aunque la pantalla esté atenuada.
     */
    @PluginMethod
    public void vibrate(PluginCall call) {
        try {
            Vibrator vibrator = (Vibrator) getContext().getSystemService(Context.VIBRATOR_SERVICE);
            if (vibrator == null || !vibrator.hasVibrator()) {
                call.resolve();
                return;
            }

            long[] pattern = { 0, 250, 120, 250, 120, 500 };
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(VibrationEffect.createWaveform(pattern, -1));
            } else {
                vibrator.vibrate(pattern, -1);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("No se pudo vibrar: " + e.getMessage());
        }
    }

    private void doStart(PluginCall call) {
        try {
            BluetoothManager manager =
                (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
            BluetoothAdapter adapter = manager != null ? manager.getAdapter() : null;

            if (adapter == null) {
                call.reject("Bluetooth no disponible");
                return;
            }
            if (!adapter.isEnabled()) {
                call.reject("Bluetooth desactivado");
                return;
            }

            payload = call.getString("payload", "");

            if (gattServer == null) {
                gattServer = manager.openGattServer(getContext(), gattCallback);
            }
            if (gattServer == null) {
                call.reject("No se pudo abrir el servidor GATT");
                return;
            }

            gattServer.clearServices();
            BluetoothGattService service = new BluetoothGattService(
                SERVICE_UUID,
                BluetoothGattService.SERVICE_TYPE_PRIMARY
            );

            BluetoothGattCharacteristic readChar = new BluetoothGattCharacteristic(
                CHAR_PAYLOAD_UUID,
                BluetoothGattCharacteristic.PROPERTY_READ,
                BluetoothGattCharacteristic.PERMISSION_READ
            );
            readChar.setValue(payload);

            BluetoothGattCharacteristic ackChar = new BluetoothGattCharacteristic(
                CHAR_ACK_UUID,
                BluetoothGattCharacteristic.PROPERTY_WRITE
                    | BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE,
                BluetoothGattCharacteristic.PERMISSION_WRITE
            );
            ackChar.setWriteType(BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT);

            service.addCharacteristic(readChar);
            service.addCharacteristic(ackChar);
            gattServer.addService(service);

            advertiser = adapter.getBluetoothLeAdvertiser();
            if (advertiser == null) {
                call.reject("El dispositivo no soporta advertising BLE");
                return;
            }

            AdvertiseSettings settings = new AdvertiseSettings.Builder()
                .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
                .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_HIGH)
                .setConnectable(true)
                .build();

            AdvertiseData data = new AdvertiseData.Builder()
                .addServiceUuid(new ParcelUuid(SERVICE_UUID))
                .setIncludeDeviceName(false)
                .build();

            advertiseCallback = new AdvertiseCallback() {
                @Override
                public void onStartSuccess(AdvertiseSettings settingsInEffect) {
                    // ok
                }

                @Override
                public void onStartFailure(int errorCode) {
                    // se reporta por log nativo
                }
            };

            advertiser.startAdvertising(settings, data, advertiseCallback);

            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Error al anunciar: " + e.getMessage());
        }
    }

    private final BluetoothGattServerCallback gattCallback = new BluetoothGattServerCallback() {
        @Override
        public void onCharacteristicReadRequest(
            BluetoothDevice device,
            int requestId,
            int offset,
            BluetoothGattCharacteristic characteristic
        ) {
            if (gattServer == null) return;

            if (!CHAR_PAYLOAD_UUID.equals(characteristic.getUuid())) {
                gattServer.sendResponse(
                    device, requestId, BluetoothGatt.GATT_FAILURE, offset, new byte[0]
                );
                return;
            }

            byte[] value = payload.getBytes(StandardCharsets.UTF_8);
            byte[] response;
            if (offset >= value.length) {
                response = new byte[0];
            } else {
                response = new byte[value.length - offset];
                System.arraycopy(value, offset, response, 0, response.length);
            }
            gattServer.sendResponse(
                device, requestId, BluetoothGatt.GATT_SUCCESS, offset, response
            );
        }

        @Override
        public void onCharacteristicWriteRequest(
            BluetoothDevice device,
            int requestId,
            BluetoothGattCharacteristic characteristic,
            boolean preparedWrite,
            boolean responseNeeded,
            int offset,
            byte[] value
        ) {
            if (gattServer == null) return;

            if (CHAR_ACK_UUID.equals(characteristic.getUuid())) {
                String text = value != null
                    ? new String(value, StandardCharsets.UTF_8)
                    : "";

                JSObject data = new JSObject();
                data.put("helperId", device.getAddress());
                data.put("payload", text);
                notifyListeners("acknowledged", data);

                gattServer.sendResponse(
                    device, requestId, BluetoothGatt.GATT_SUCCESS, offset, new byte[0]
                );

                // Un dispositivo cercano recibió la alerta: dejar de anunciar.
                if (advertiser != null && advertiseCallback != null) {
                    advertiser.stopAdvertising(advertiseCallback);
                }
            } else {
                gattServer.sendResponse(
                    device, requestId, BluetoothGatt.GATT_FAILURE, offset, new byte[0]
                );
            }
        }
    };

    @PluginMethod
    public void stopAdvertising(PluginCall call) {
        try {
            if (advertiser != null && advertiseCallback != null) {
                advertiser.stopAdvertising(advertiseCallback);
            }
            if (gattServer != null) {
                gattServer.clearServices();
                gattServer.close();
                gattServer = null;
            }
            advertiser = null;
            advertiseCallback = null;

            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Error al detener: " + e.getMessage());
        }
    }

    // ------------------------------------------------------------------
    // Aproximación al gesto de "3 pulsaciones del botón de bloqueo":
    // se cuentan 3 ACTION_SCREEN_OFF seguidos en menos de 2.5 s.
    // ------------------------------------------------------------------

    @PluginMethod
    public void startPowerGesture(PluginCall call) {
        if (powerReceiver != null) {
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
            return;
        }

        powerReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (!Intent.ACTION_SCREEN_OFF.equals(intent.getAction())) return;

                long now = System.currentTimeMillis();
                offTimes[offIdx] = now;
                offIdx = (offIdx + 1) % 3;
                if (offFilled < 3) offFilled++;

                if (offFilled == 3) {
                    long oldest = offTimes[offIdx];
                    if (now - oldest <= 2500) {
                        offFilled = 0;
                        notifyListeners("powerTriple", new JSObject());
                    }
                }
            }
        };

        IntentFilter filter = new IntentFilter(Intent.ACTION_SCREEN_OFF);
        ContextCompat.registerReceiver(
            getContext(), powerReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED
        );

        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopPowerGesture(PluginCall call) {
        if (powerReceiver != null) {
            try {
                getContext().unregisterReceiver(powerReceiver);
            } catch (Exception ignored) {
                // noop
            }
            powerReceiver = null;
        }
        offFilled = 0;
        offIdx = 0;

        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @Override
    protected void handleOnDestroy() {
        if (powerReceiver != null) {
            try {
                getContext().unregisterReceiver(powerReceiver);
            } catch (Exception ignored) {
                // noop
            }
            powerReceiver = null;
        }
        super.handleOnDestroy();
    }
}
