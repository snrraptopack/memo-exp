import java.util.Properties

plugins {
    id("com.android.application")
}

// What `auwla android` writes for the app being built (`auwla.properties` beside this project's
// `settings.gradle.kts`): its id, its name on the phone, its version and its look.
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
// which is what the native build makes (`src/build/native-build.ts`).
val lynxVersion = "4.3.0"

android {
    // The package the app's Java code is in. The app's id, below, is the app's own.
    namespace = "dev.auwla.host"
    // Android 16, which Google Play asks new apps and updates to target.
    compileSdk = 36
    buildToolsVersion = "36.0.0"

    defaultConfig {
        applicationId = setting("applicationId")
        minSdk = 27
        targetSdk = 36
        versionCode = setting("versionCode").toInt()
        versionName = setting("versionName")

        // The app's name under its icon (`AndroidManifest.xml`).
        resValue("string", "app_name", setting("appName"))

        // What is behind the page, and whether the page goes under the phone's bars (`SystemBars`).
        resValue("color", "auwla_background", setting("background"))
        resValue("bool", "auwla_edge_to_edge", setting("edgeToEdge"))

        // Native code for phones, 64 and 32-bit. A debug build adds the PC emulator's, below.
        ndk {
            abiFilters += listOf("arm64-v8a", "armeabi-v7a")
        }
    }

    // The key a release is signed with. `auwla android --release` hands it over in the build's
    // environment, so no password is ever written into the project.
    val keystore: String? = System.getenv("AUWLA_KEYSTORE")
    if (keystore != null) {
        signingConfigs {
            create("release") {
                storeFile = file(keystore)
                storePassword = System.getenv("AUWLA_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("AUWLA_KEY_ALIAS")
                keyPassword = System.getenv("AUWLA_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        debug {
            // Android runs the Java of an app marked debuggable without its usual speed-ups, so that a
            // debugger can stop it anywhere. Lynx makes every element in Java: such an app took twice as
            // long to open. So only a build that Android Studio makes is, whose debugger needs it.
            // The page's own JavaScript is not affected, nor is its log.
            isDebuggable = providers.gradleProperty("android.injected.invoked.from.ide").isPresent

            // The bundle in a debug build may reach a server on the PC over plain HTTP
            // (`http://localhost:3001`, with `adb reverse`).
            manifestPlaceholders["usesCleartextTraffic"] = "true"

            // Where `auwla android --watch` gives each change to the app (`LiveUpdates`), 0 without it.
            resValue("integer", "auwla_watch_port", setting("watchPort"))

            // For the emulator on a PC. A release leaves this out: Fresco's libraries for it load
            // only with 4 KB memory pages, and Google Play asks for 16 KB in all 64-bit ones.
            // Its libraries for phones have both.
            ndk {
                abiFilters += "x86_64"
            }
        }
        release {
            // A released app's server is reached over HTTPS only.
            manifestPlaceholders["usesCleartextTraffic"] = "false"
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release")
        }
    }

    lint {
        // The project is the same for every app and checked with this package, so a release build
        // spends no time on checking it again.
        checkReleaseBuilds = false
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

    // The page's requests and its WebSockets (`PageNetwork`, `WebSocketModule`).
    implementation("com.squareup.okhttp3:okhttp:4.9.0")

    // Lynx's log, where the page's `console` goes (`adb logcat`).
    implementation("org.lynxsdk.lynx:lynx-service-log:$lynxVersion")

    // The text field (`TextFieldBehavior`).
    implementation("org.lynxsdk.lynx:xelement-input:$lynxVersion")

    // auwla:libraries: those of the other elements the app uses, which `auwla android` writes here.
}
