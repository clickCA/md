import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "com.clickca.md"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.clickca.md"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0"

        // The engine ships as libvault_ffi.so (core/vault-ffi, arm64).
        // ABI filters keep the debug APK to the shipped architecture.
        ndk {
            abiFilters += listOf("arm64-v8a")
        }
    }

    // Signed release builds read platforms/android/keystore.properties
    // (gitignored; same keys the legacy Tauri build used):
    //   storeFile=~/.android/upload-keystore.jks
    //   storePassword=...
    //   keyAlias=upload
    //   keyPassword=...
    // Without it, assembleRelease produces an unsigned APK that Android
    // refuses to install — the debug APK (assembleDebug) installs fine
    // on a clean device but conflicts by signature with any previously
    // installed release-signed md (same applicationId).
    val keystoreProps = Properties().apply {
        val f = rootProject.file("keystore.properties")
        if (f.exists()) f.inputStream().use { load(it) }
    }
    signingConfigs {
        if (keystoreProps.getProperty("storeFile") != null) {
            create("release") {
                storeFile = file(keystoreProps.getProperty("storeFile"))
                storePassword = keystoreProps.getProperty("storePassword")
                keyAlias = keystoreProps.getProperty("keyAlias")
                keyPassword = keystoreProps.getProperty("keyPassword")
            }
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
            if (keystoreProps.getProperty("storeFile") != null) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }
    sourceSets {
        getByName("main") {
            // UniFFI bindings (moved to apps/mobile/generated for the Expo
            // module in #126; the Compose shell keeps consuming them from
            // there until #136 deletes it) + generated design tokens.
            java.srcDirs(
                "src/main/java",
                "../generated",
                "../../mobile/generated/kotlin-bindings",
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        compose = true
    }
}

dependencies {
    // JNA loads libvault_ffi.so for the generated bindings.
    implementation("net.java.dev.jna:jna:5.14.0@aar")
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation(platform("androidx.compose:compose-bom:2024.12.01"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    // Engine: libvault_ffi.so is staged into src/main/jniLibs/arm64-v8a/
    // by `make android-native-lib` (built from core/vault-ffi).
}
