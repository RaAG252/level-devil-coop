# Capacitor core & local plugins
-keep class com.getcapacitor.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
    @com.getcapacitor.annotation.PermissionCallback <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
}
-keep class com.ramon.leveldevilcoop.** { *; }

# Google Play Services Nearby
-keep class com.google.android.gms.nearby.** { *; }
-keep class com.google.android.gms.common.** { *; }
-keep class com.google.android.gms.tasks.** { *; }

# Dependencias opcionales referenciadas por play-services-nearby:19.5.1
-dontwarn com.google.ar.**
-dontwarn androidx.core.uwb.**
-dontwarn com.google.protobuf.**
-dontwarn kotlin.**
-dontwarn kotlinx.**
-dontwarn org.checkerframework.**
-dontwarn javax.annotation.**
