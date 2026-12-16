fn main() {
    // Mac: de meegeleverde VLC-bibliotheken staan in Contents/MacOS/lib
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rustc-link-arg=-Wl,-rpath,@executable_path/lib");
    }
    tauri_build::build()
}
