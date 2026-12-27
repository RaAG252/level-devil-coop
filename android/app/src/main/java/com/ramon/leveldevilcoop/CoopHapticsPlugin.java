package com.ramon.leveldevilcoop;

import android.content.Context;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "CoopHaptics")
public class CoopHapticsPlugin extends Plugin {
    @PluginMethod
    public void vibrate(PluginCall call) {
        long durationMs = Math.max(4L, Math.min(120L, call.getInt("durationMs", 12)));
        int amplitude = Math.max(1, Math.min(255, call.getInt("amplitude", 160)));

        Vibrator vibrator = resolveVibrator();
        if (vibrator != null && vibrator.hasVibrator()) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    vibrator.vibrate(VibrationEffect.createOneShot(durationMs, amplitude));
                } else {
                    //noinspection deprecation
                    vibrator.vibrate(durationMs);
                }
            } catch (Exception ignored) {
                // No interrumpir el juego si el dispositivo restringe háptica
            }
        }
        call.resolve();
    }

    private Vibrator resolveVibrator() {
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            VibratorManager vm = (VibratorManager) ctx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
            return vm != null ? vm.getDefaultVibrator() : null;
        }
        //noinspection deprecation
        return (Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
    }
}
