package com.ramon.leveldevilcoop;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.android.gms.nearby.Nearby;
import com.google.android.gms.nearby.connection.AdvertisingOptions;
import com.google.android.gms.nearby.connection.ConnectionInfo;
import com.google.android.gms.nearby.connection.ConnectionLifecycleCallback;
import com.google.android.gms.nearby.connection.ConnectionResolution;
import com.google.android.gms.nearby.connection.ConnectionsClient;
import com.google.android.gms.nearby.connection.ConnectionsStatusCodes;
import com.google.android.gms.nearby.connection.DiscoveredEndpointInfo;
import com.google.android.gms.nearby.connection.DiscoveryOptions;
import com.google.android.gms.nearby.connection.EndpointDiscoveryCallback;
import com.google.android.gms.nearby.connection.Payload;
import com.google.android.gms.nearby.connection.PayloadCallback;
import com.google.android.gms.nearby.connection.PayloadTransferUpdate;
import com.google.android.gms.nearby.connection.Strategy;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

@CapacitorPlugin(
        name = "CoopNearby",
        permissions = {
                @Permission(
                        alias = "location",
                        strings = {
                                Manifest.permission.ACCESS_FINE_LOCATION,
                                Manifest.permission.ACCESS_COARSE_LOCATION
                        }
                ),
                @Permission(
                        alias = "bluetooth",
                        strings = {
                                Manifest.permission.BLUETOOTH_SCAN,
                                Manifest.permission.BLUETOOTH_ADVERTISE,
                                Manifest.permission.BLUETOOTH_CONNECT
                        }
                ),
                @Permission(
                        alias = "nearbyWifi",
                        strings = {
                                Manifest.permission.NEARBY_WIFI_DEVICES
                        }
                )
        }
)
public class CoopNearbyPlugin extends Plugin {
    private static final String SERVICE_ID = "com.ramon.leveldevilcoop.nearby";
    private static final Strategy STRATEGY = Strategy.P2P_POINT_TO_POINT;

    private ConnectionsClient connectionsClient;
    private String connectedEndpointId = null;
    private String connectedEndpointName = null;

    @Override
    public void load() {
        super.load();
        connectionsClient = Nearby.getConnectionsClient(getContext());
    }

    private String[] getRequiredPermissions() {
        List<String> perms = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            perms.add(Manifest.permission.BLUETOOTH_SCAN);
            perms.add(Manifest.permission.BLUETOOTH_ADVERTISE);
            perms.add(Manifest.permission.BLUETOOTH_CONNECT);
            perms.add(Manifest.permission.NEARBY_WIFI_DEVICES);
            perms.add(Manifest.permission.ACCESS_FINE_LOCATION);
            perms.add(Manifest.permission.ACCESS_COARSE_LOCATION);
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            perms.add(Manifest.permission.BLUETOOTH_SCAN);
            perms.add(Manifest.permission.BLUETOOTH_ADVERTISE);
            perms.add(Manifest.permission.BLUETOOTH_CONNECT);
            perms.add(Manifest.permission.ACCESS_FINE_LOCATION);
            perms.add(Manifest.permission.ACCESS_COARSE_LOCATION);
        } else {
            perms.add(Manifest.permission.ACCESS_FINE_LOCATION);
            perms.add(Manifest.permission.ACCESS_COARSE_LOCATION);
        }
        return perms.toArray(new String[0]);
    }

    private List<String> getMissingPermissions() {
        List<String> missing = new ArrayList<>();
        for (String perm : getRequiredPermissions()) {
            if (ContextCompat.checkSelfPermission(getContext(), perm) != PackageManager.PERMISSION_GRANTED) {
                missing.add(perm);
            }
        }
        return missing;
    }

    private String[] getRequiredAliases() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return new String[]{"location", "bluetooth", "nearbyWifi"};
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return new String[]{"location", "bluetooth"};
        }
        return new String[]{"location"};
    }

    @PluginMethod
    public void requestNearbyPermissions(PluginCall call) {
        List<String> missing = getMissingPermissions();
        if (missing.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAliases(getRequiredAliases(), call, "onNearbyPermissionsResult");
    }

    @PermissionCallback
    private void onNearbyPermissionsResult(PluginCall call) {
        List<String> missing = getMissingPermissions();
        JSObject ret = new JSObject();
        ret.put("granted", missing.isEmpty());
        if (!missing.isEmpty()) {
            JSArray arr = new JSArray();
            for (String m : missing) {
                arr.put(m);
            }
            ret.put("missing", arr);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void startAdvertising(PluginCall call) {
        String hostName = call.getString("hostName", "Anfitrion");
        if (connectionsClient == null) {
            connectionsClient = Nearby.getConnectionsClient(getContext());
        }
        connectionsClient.stopAllEndpoints();
        connectionsClient.stopDiscovery();
        connectionsClient.stopAdvertising();
        connectedEndpointId = null;
        connectedEndpointName = null;

        AdvertisingOptions options = new AdvertisingOptions.Builder()
                .setStrategy(STRATEGY)
                .build();

        connectionsClient
                .startAdvertising(hostName, SERVICE_ID, connectionLifecycleCallback, options)
                .addOnSuccessListener(unused -> call.resolve())
                .addOnFailureListener(e -> {
                    String msg = e.getMessage() != null ? e.getMessage() : "No se pudo anunciar partida.";
                    emitError(msg);
                    call.reject(msg, e);
                });
    }

    @PluginMethod
    public void startDiscovery(PluginCall call) {
        if (connectionsClient == null) {
            connectionsClient = Nearby.getConnectionsClient(getContext());
        }
        connectionsClient.stopAllEndpoints();
        connectionsClient.stopAdvertising();
        connectionsClient.stopDiscovery();
        connectedEndpointId = null;
        connectedEndpointName = null;

        DiscoveryOptions options = new DiscoveryOptions.Builder()
                .setStrategy(STRATEGY)
                .build();

        connectionsClient
                .startDiscovery(SERVICE_ID, endpointDiscoveryCallback, options)
                .addOnSuccessListener(unused -> call.resolve())
                .addOnFailureListener(e -> {
                    String msg = e.getMessage() != null ? e.getMessage() : "No se pudo iniciar la búsqueda.";
                    emitError(msg);
                    call.reject(msg, e);
                });
    }

    @PluginMethod
    public void connectToEndpoint(PluginCall call) {
        String endpointId = call.getString("endpointId");
        String guestName = call.getString("guestName", "Jugador 2");
        if (endpointId == null || endpointId.isEmpty()) {
            call.reject("endpointId obligatorio.");
            return;
        }
        connectionsClient.stopDiscovery();
        connectionsClient
                .requestConnection(guestName, endpointId, connectionLifecycleCallback)
                .addOnSuccessListener(unused -> call.resolve())
                .addOnFailureListener(e -> {
                    String msg = e.getMessage() != null ? e.getMessage() : "No se pudo conectar al dispositivo.";
                    emitError(msg);
                    call.reject(msg, e);
                });
    }

    @PluginMethod
    public void send(PluginCall call) {
        String data = call.getString("data");
        if (data == null || connectedEndpointId == null) {
            call.resolve();
            return;
        }
        byte[] bytes = data.getBytes(StandardCharsets.UTF_8);
        connectionsClient.sendPayload(connectedEndpointId, Payload.fromBytes(bytes));
        call.resolve();
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        cleanupConnections();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        cleanupConnections();
        super.handleOnDestroy();
    }

    private void cleanupConnections() {
        if (connectionsClient != null) {
            connectionsClient.stopAdvertising();
            connectionsClient.stopDiscovery();
            connectionsClient.stopAllEndpoints();
        }
        connectedEndpointId = null;
        connectedEndpointName = null;
    }

    private void emitError(String message) {
        JSObject obj = new JSObject();
        obj.put("message", message);
        notifyListeners("error", obj);
    }

    private final EndpointDiscoveryCallback endpointDiscoveryCallback = new EndpointDiscoveryCallback() {
        @Override
        public void onEndpointFound(@NonNull String endpointId, @NonNull DiscoveredEndpointInfo info) {
            JSObject obj = new JSObject();
            obj.put("endpointId", endpointId);
            obj.put("endpointName", info.getEndpointName());
            notifyListeners("endpointFound", obj);
        }

        @Override
        public void onEndpointLost(@NonNull String endpointId) {
            JSObject obj = new JSObject();
            obj.put("endpointId", endpointId);
            notifyListeners("endpointLost", obj);
        }
    };

    private final ConnectionLifecycleCallback connectionLifecycleCallback = new ConnectionLifecycleCallback() {
        @Override
        public void onConnectionInitiated(@NonNull String endpointId, @NonNull ConnectionInfo connectionInfo) {
            // Flujo sin fricción pensado para jugar con un niño: aceptar automáticamente
            connectedEndpointName = connectionInfo.getEndpointName();
            connectionsClient.acceptConnection(endpointId, payloadCallback);
        }

        @Override
        public void onConnectionResult(@NonNull String endpointId, @NonNull ConnectionResolution result) {
            int statusCode = result.getStatus().getStatusCode();
            if (statusCode == ConnectionsStatusCodes.STATUS_OK) {
                connectedEndpointId = endpointId;
                connectionsClient.stopAdvertising();
                connectionsClient.stopDiscovery();
                JSObject obj = new JSObject();
                obj.put("endpointId", endpointId);
                obj.put("endpointName", connectedEndpointName != null ? connectedEndpointName : "Jugador");
                notifyListeners("connected", obj);
            } else {
                connectedEndpointId = null;
                connectedEndpointName = null;
                emitError("Conexión rechazada o fallida (código " + statusCode + ").");
            }
        }

        @Override
        public void onDisconnected(@NonNull String endpointId) {
            // Un aviso atrasado de la conexión anterior no debe cortar la que ya la sustituyó
            if (!endpointId.equals(connectedEndpointId)) return;
            connectedEndpointId = null;
            connectedEndpointName = null;
            JSObject obj = new JSObject();
            obj.put("reason", "El otro dispositivo se desconectó.");
            notifyListeners("disconnected", obj);
        }
    };

    private final PayloadCallback payloadCallback = new PayloadCallback() {
        @Override
        public void onPayloadReceived(@NonNull String endpointId, @NonNull Payload payload) {
            if (payload.getType() == Payload.Type.BYTES) {
                byte[] bytes = payload.asBytes();
                if (bytes != null) {
                    String text = new String(bytes, StandardCharsets.UTF_8);
                    JSObject obj = new JSObject();
                    obj.put("data", text);
                    notifyListeners("message", obj);
                }
            }
        }

        @Override
        public void onPayloadTransferUpdate(@NonNull String endpointId, @NonNull PayloadTransferUpdate update) {
            // Solo se usan payloads de bytes pequeños en memoria
        }
    };
}
