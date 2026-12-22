import java.util.Properties

plugins {
  alias(libs.plugins.android.application)
}

val signingPropsFile = rootProject.file("keystore/signing.properties")
val signingProps = Properties().apply {
  if (signingPropsFile.exists()) {
    signingPropsFile.inputStream().use { load(it) }
  }
}

android {
  namespace = "in.smartpantry.app"
  compileSdk = 37

  defaultConfig {
    applicationId = "in.smartpantry.app"
    minSdk = 24
    targetSdk = 36
    versionCode = 1
    versionName = "2.0.0"
  }

  signingConfigs {
    if (signingPropsFile.exists()) {
      create("release") {
        storeFile = rootProject.file("keystore/${signingProps.getProperty("storeFile")}")
        storePassword = signingProps.getProperty("storePassword")
        keyAlias = signingProps.getProperty("keyAlias")
        keyPassword = signingProps.getProperty("keyPassword")
      }
    }
  }

  buildTypes {
    release {
      isMinifyEnabled = false
      if (signingPropsFile.exists()) {
        signingConfig = signingConfigs.getByName("release")
      }
      proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
    }
    debug {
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
  implementation("com.google.androidbrowserhelper:androidbrowserhelper:2.8.0")
  implementation("androidx.browser:browser:1.8.0")
}
