# Release builds run R8 (android.enableMinifyInReleaseBuilds=true in the
# generated gradle.properties). The UniFFI bindings reach libvault_ffi.so
# through JNA's reflective library loading, so keep both sides.
-keep class uniffi.** { *; }
-keep class com.sun.jna.** { *; }
-keep interface com.sun.jna.** { *; }
-dontwarn java.awt.**
