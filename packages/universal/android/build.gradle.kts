// The Android Gradle plugin, which `app/` builds with. Gradle itself comes from the wrapper
// (`gradle/wrapper/gradle-wrapper.properties`): 8.14, which runs on Java 17 to 24.
plugins {
    id("com.android.application") version "8.11.1" apply false
    // The app's plugins, each a module of its own (`src/android/android-plugins.ts`).
    id("com.android.library") version "8.11.1" apply false
}
