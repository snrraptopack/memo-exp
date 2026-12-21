import java.util.Properties

plugins {
    id("com.android.application")
}

// What `auwla android` writes for the app being built (`auwla.properties` beside this project's
// `settings.gradle.kts`): its id, its name on the phone, and its version.
val app = Properties().apply {
    val file = rootProject.file("auwla.properties")
    if (!file.exists()) {
        throw GradleException("auwla.properties is missing: build this project with `auwla android`.")
    }
    file.inputStream().use { load(it) }
}

/** One setting from `auwla.properties`, which must be there. */
fun setting(name: String): String =
    app.getProperty(name) ?: throw GradleException("auwla.properties has no $name.")

// Lynx's Android libraries, all at one version. It runs bundles that target Lynx 3.2 and later,
// which is what the native build makes (`src/native-build.ts`).
val lynxVersion = "4.3.0"

android {
    // The package the app's Java code is in. The app's id, below, is the app's own.
    namespace = "dev.auwla.host"
    compileSdk = 34

    defaultConfig {
        applicationId = setting("applicationId")
        minSdk = 27
        targetSdk = 34
        versionCode = setting("versionCode").toInt()
        versionName = setting("versionName")

        // The app's name under its icon (`AndroidManifest.xml`).
        resValue("string", "app_name", setting("appName"))

        // Lynx's native code for phones, 64 and 32-bit, and for the emulator on a PC.
        ndk {
            abiFilters += listOf("arm64-v8a", "armeabi-v7a", "x86_64")
        }
    }

    buildTypes {
        debug {
            // The bundle in a debug build may reach a server on the PC over plain HTTP
            // (`http://localhost:3001`, with `adb reverse`).
            manifestPlaceholders["usesCleartextTraffic"] = "true"
        }
        release {
            // A released app's server is reached over HTTPS only.
            manifestPlaceholders["usesCleartextTraffic"] = "false"
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

dependencies {
    // Lynx itself. It brings its JavaScript engine (PrimJS) and its other parts with it.
    implementation("org.lynxsdk.lynx:lynx:$lynxVersion")
    implementation("org.lynxsdk.lynx:lynx-base:$lynxVersion")
    implementation("org.lynxsdk.lynx:service-api:$lynxVersion")

    // Libraries Lynx uses and leaves to the app to add.
    implementation("androidx.annotation:annotation:1.1.0")
    implementation("androidx.appcompat:appcompat:1.0.0")
    implementation("androidx.recyclerview:recyclerview:1.0.0")
    implementation("com.google.code.gson:gson:2.8.5")

    // Pictures (`Image`), which Lynx loads with Fresco.
    implementation("org.lynxsdk.lynx:lynx-service-image:$lynxVersion")
    implementation("com.facebook.fresco:fresco:2.3.0")
    implementation("com.facebook.fresco:animated-base:2.3.0")
    implementation("com.facebook.fresco:animated-gif:2.3.0")
    implementation("com.facebook.fresco:animated-webp:2.3.0")
    implementation("com.facebook.fresco:webpsupport:2.3.0")

    // `fetch` on the background thread, which the app's requests go through (`lynx/network/`),
    // and OkHttp, which it and the app's WebSockets use (`WebSocketModule`).
    implementation("org.lynxsdk.lynx:lynx-service-http:$lynxVersion")
    implementation("com.squareup.okhttp3:okhttp:4.9.0")

    // Lynx's log, where the page's `console` goes (`adb logcat`).
    implementation("org.lynxsdk.lynx:lynx-service-log:$lynxVersion")

    // The text field (`TextFieldBehavior`).
    implementation("org.lynxsdk.lynx:xelement-input:$lynxVersion")
}
