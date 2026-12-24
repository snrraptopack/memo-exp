// The Android app that runs an Auwla app's Lynx bundle. `auwla android` copies this project into
// the app's `.auwla/android/` folder, puts the bundle in it, and builds it (`src/android/android.ts`).

pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        // Lynx's Android libraries are on Maven Central; Android's own on Google's repository.
        google()
        mavenCentral()
    }
}

rootProject.name = "auwla-android"
include(":app")
