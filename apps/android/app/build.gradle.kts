import groovy.json.JsonSlurper

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val ota = JsonSlurper().parse(rootProject.file("ota.json")) as Map<*, *>
val otaBuildSequence = providers.environmentVariable("SHIORI_ANDROID_BUILD_SEQUENCE").orNull?.toLong()
    ?: System.currentTimeMillis()
check(otaBuildSequence in 1..9007199254740991L) { "Invalid APK update sequence floor" }
check(ota["schema"] == 1) { "Unsupported OTA configuration" }
fun otaString(name: String) = "\"${(ota[name] as String).replace("\\", "\\\\").replace("\"", "\\\"")}\""
val apiSource = rootProject.file("../client/src/api/requests.generated.ts").readText(Charsets.UTF_8)
check(Regex("CLIENT_API_VERSION = (\\d+)").find(apiSource)?.groupValues?.get(1)?.toInt() == ota["clientApi"]) {
    "Android OTA lane must match the generated client API"
}

android {
    namespace = "online.windchant.shiori"
    compileSdk = 36
    // The pre-connection screen uses the same mascot asset as the mobile workspace.
    sourceSets["main"].res.srcDir("../../client/src/mobile/assets/shared")

    defaultConfig {
        applicationId = "online.windchant.shiori"
        minSdk = 26
        targetSdk = 36
        versionCode = 5
        versionName = "0.1.4"
        buildConfigField("long", "OTA_BUILD_SEQUENCE", "${otaBuildSequence}L")
        buildConfigField("String", "OTA_BASE_URL", otaString("baseUrl"))
        buildConfigField("String", "OTA_KEY_ID", otaString("keyId"))
        buildConfigField("String", "OTA_PUBLIC_KEY", otaString("publicKey"))
        for ((field, key) in mapOf("OTA_RUNTIME" to "runtime", "OTA_CLIENT_API" to "clientApi", "OTA_STORAGE_EPOCH" to "storageEpoch")) {
            buildConfigField("int", field, ota[key].toString())
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures { buildConfig = true }
    buildTypes {
        debug { buildConfigField("String", "OTA_CHANNEL", "\"preview\"") }
        release {
            isMinifyEnabled = false
            buildConfigField("String", "OTA_CHANNEL", "\"stable\"")
        }
    }
}

kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }

dependencies {
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
    implementation("androidx.webkit:webkit:1.14.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("com.squareup.okhttp3:mockwebserver:4.12.0")
    testImplementation("com.squareup.okhttp3:okhttp-tls:4.12.0")
    testImplementation("org.json:json:20240303")
}

// Compilation can run before the shared client build, but an APK must never ship
// a placeholder or omit the business client that this native shell hosts.
val verifyClientBundle by tasks.registering {
    val entry = layout.projectDirectory.file("src/main/assets/client/index.html")
    val metadata = layout.projectDirectory.file("src/main/assets/client/bundle-info.json")
    inputs.file(entry)
    inputs.file(metadata)
    doLast {
        check(entry.asFile.isFile) {
            "Shared client bundle missing. Build the Android client assets before packaging the APK."
        }
        val info = JsonSlurper().parse(metadata.asFile) as Map<*, *>
        check(info["schema"] == 1 && listOf("runtime", "clientApi", "storageEpoch").all { info[it] == ota[it] }) {
            "Embedded client bundle does not match the Android OTA lane"
        }
    }
}
tasks.configureEach {
    if (name.startsWith("merge") && name.endsWith("Assets")) dependsOn(verifyClientBundle)
}
