plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "online.windchant.shiori"
    compileSdk = 36

    defaultConfig {
        applicationId = "online.windchant.shiori"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures { buildConfig = true }
    buildTypes {
        release { isMinifyEnabled = false }
    }
}

kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }

dependencies {
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.webkit:webkit:1.14.0")
    testImplementation("junit:junit:4.13.2")
}

// Compilation can run before the shared client build, but an APK must never ship
// a placeholder or omit the business client that this native shell hosts.
val verifyClientBundle by tasks.registering {
    val entry = layout.projectDirectory.file("src/main/assets/client/index.html")
    inputs.file(entry)
    doLast {
        check(entry.asFile.isFile) {
            "Shared client bundle missing. Build the Android client assets before packaging the APK."
        }
    }
}
tasks.configureEach {
    if (name.startsWith("merge") && name.endsWith("Assets")) dependsOn(verifyClientBundle)
}
