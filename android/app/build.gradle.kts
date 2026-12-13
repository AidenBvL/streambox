plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "nl.aiden.streambox"
    compileSdk = 34

    defaultConfig {
        applicationId = "nl.aiden.streambox"
        minSdk = 21
        targetSdk = 34
        versionCode = 130
        versionName = "1.3.0"
    }

    // vaste sleutel: zo kun je een nieuwe versie over de oude heen installeren
    signingConfigs {
        create("streambox") {
            storeFile = file("streambox.keystore")
            storePassword = "streambox"
            keyAlias = "streambox"
            keyPassword = "streambox"
        }
    }

    buildTypes {
        getByName("debug") {
            signingConfig = signingConfigs.getByName("streambox")
        }
        getByName("release") {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("streambox")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    lint {
        abortOnError = false
        checkReleaseBuilds = false
    }
}

// De schermen komen uit de Samsung-versie (../../tizen): één code voor beide tv's
val copyWebApp by tasks.registering(Copy::class) {
    from(rootProject.file("../tizen")) {
        include("index.html", "icon.png", "css/**", "js/**")
    }
    into(layout.projectDirectory.dir("src/main/assets/web"))
}
tasks.named("preBuild") { dependsOn(copyWebApp) }

dependencies {
    val media3 = "1.4.1"
    implementation("androidx.media3:media3-exoplayer:$media3")
    implementation("androidx.media3:media3-exoplayer-hls:$media3")
    implementation("androidx.media3:media3-ui:$media3")
    implementation("androidx.annotation:annotation:1.8.2")
}
