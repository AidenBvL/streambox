// StreamBox voor Windows en Mac – klein venster rond de ingebouwde webweergave (WebView2 / WebKit).
// Geen installatie en geen administratorrechten nodig.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::time::Duration;

const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

/// Opdracht starten zonder zwart consolevenster
fn quiet(program: &str) -> Command {
    #[allow(unused_mut)]
    let mut c = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    c
}

/// Eén gedeelde verbinding voor alle verzoeken
fn client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .user_agent(UA)
            .danger_accept_invalid_certs(true)
            .connect_timeout(Duration::from_secs(20))
            .build()
            .expect("netwerk kon niet starten")
    })
}

/// Gegevens ophalen bij de IPTV-server (via Windows zelf, dus zonder browserbeperkingen)
#[tauri::command]
async fn http_get(url: String, timeout_ms: Option<u64>) -> Result<String, String> {
    let resp = client()
        .get(&url)
        .timeout(Duration::from_millis(timeout_ms.unwrap_or(45_000)))
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                "Time-out: server reageert niet".to_string()
            } else {
                "Netwerkfout: server niet bereikbaar".to_string()
            }
        })?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("Server gaf HTTP {}", status.as_u16()));
    }
    resp.text().await.map_err(|e| format!("Netwerkfout: {}", e))
}

/// VLC zoeken: geïnstalleerd, per gebruiker, of portable naast StreamBox
fn find_vlc() -> Option<PathBuf> {
    let mut list: Vec<PathBuf> = Vec::new();
    for var in ["ProgramFiles", "ProgramFiles(x86)", "ProgramW6432"] {
        if let Ok(p) = std::env::var(var) {
            list.push(PathBuf::from(p).join("VideoLAN").join("VLC").join("vlc.exe"));
        }
    }
    if let Ok(p) = std::env::var("LOCALAPPDATA") {
        list.push(PathBuf::from(p).join("Programs").join("VideoLAN").join("VLC").join("vlc.exe"));
    }
    // Mac: VLC in Programma's of in je eigen Programma's-map
    list.push(PathBuf::from("/Applications/VLC.app/Contents/MacOS/VLC"));
    if let Ok(home) = std::env::var("HOME") {
        list.push(PathBuf::from(home).join("Applications/VLC.app/Contents/MacOS/VLC"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            list.push(dir.join("VLC").join("vlc.exe"));
            list.push(dir.join("vlc").join("vlc.exe"));
            list.push(dir.join("VLCPortable").join("App").join("vlc").join("vlc.exe"));
            list.push(dir.join("VLCPortable").join("VLCPortable.exe"));
        }
    }
    list.into_iter().find(|p| p.exists())
}

#[tauri::command]
fn vlc_available() -> bool {
    find_vlc().is_some()
}

#[tauri::command]
fn open_vlc(url: String, title: String, start: f64) -> bool {
    let Some(vlc) = find_vlc() else { return false };
    let mut c = quiet(vlc.to_string_lossy().as_ref());
    c.arg(&url).arg(format!("--meta-title={}", title));
    if start > 1.0 {
        c.arg(format!("--start-time={}", start.floor() as i64));
    }
    c.spawn().is_ok()
}

/// Tekst naar het klembord (Windows: clip, Mac: pbcopy)
#[tauri::command]
fn copy_text(text: String) -> bool {
    let tool = if cfg!(target_os = "macos") { "pbcopy" } else { "clip" };
    match quiet(tool).stdin(Stdio::piped()).spawn() {
        Ok(mut child) => {
            if let Some(mut stdin) = child.stdin.take() {
                let _ = stdin.write_all(text.as_bytes());
            }
            child.wait().is_ok()
        }
        Err(_) => false,
    }
}

/// Link openen in de gewone browser
#[tauri::command]
fn open_external(url: String) -> bool {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return false;
    }
    if cfg!(target_os = "macos") {
        return quiet("open").arg(&url).spawn().is_ok();
    }
    quiet("rundll32").arg("url.dll,FileProtocolHandler").arg(&url).spawn().is_ok()
}

/// Tussenschakel voor live-streams: http://sbproxy.localhost/?u=<adres>
/// De speler haalt playlists en videostukjes hierlangs op, zodat de server geen CORS hoeft te ondersteunen.
async fn proxy(uri: String) -> tauri::http::Response<Vec<u8>> {
    fn plain(code: u16, msg: &str) -> tauri::http::Response<Vec<u8>> {
        tauri::http::Response::builder()
            .status(code)
            .header("Access-Control-Allow-Origin", "*")
            .body(msg.as_bytes().to_vec())
            .unwrap()
    }
    let target = reqwest::Url::parse(&uri)
        .ok()
        .and_then(|u| u.query_pairs().find(|(k, _)| k == "u").map(|(_, v)| v.into_owned()));
    let Some(target) = target else { return plain(400, "geen adres") };
    if !(target.starts_with("http://") || target.starts_with("https://")) {
        return plain(400, "ongeldig adres");
    }
    match client().get(&target).timeout(Duration::from_secs(60)).send().await {
        Ok(r) => {
            let status = r.status().as_u16();
            let final_url = r.url().to_string();
            let ct = r
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("application/octet-stream")
                .to_string();
            match r.bytes().await {
                Ok(b) => tauri::http::Response::builder()
                    .status(status)
                    .header("Content-Type", ct)
                    .header("Access-Control-Allow-Origin", "*")
                    .header("Access-Control-Expose-Headers", "X-Final-Url")
                    .header("X-Final-Url", final_url)
                    .body(b.to_vec())
                    .unwrap(),
                Err(_) => plain(502, "lezen mislukt"),
            }
        }
        Err(_) => plain(502, "niet bereikbaar"),
    }
}

/* ---------- ingebouwde VLC-speler (alleen Mac) ---------- */
#[cfg(target_os = "macos")]
mod vlc;

#[tauri::command]
fn vlc_embed_available() -> bool {
    #[cfg(target_os = "macos")]
    return vlc::available();
    #[cfg(not(target_os = "macos"))]
    false
}

// gewone (niet-async) opdrachten draaien op de hoofdthread: nodig voor het videovlak
#[tauri::command]
fn vlc_open(window: tauri::WebviewWindow, url: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let view = window.ns_view().map_err(|e| e.to_string())?;
        return unsafe { vlc::open(view, &url) };
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, url);
        Err("alleen op de Mac".into())
    }
}

#[tauri::command]
fn vlc_cmd(action: String, value: f64, text: Option<String>) {
    #[cfg(target_os = "macos")]
    unsafe {
        vlc::cmd(&action, value, text.as_deref())
    };
    #[cfg(not(target_os = "macos"))]
    let _ = (action, value, text);
}

#[tauri::command]
fn vlc_status() -> (i64, i64, i32) {
    #[cfg(target_os = "macos")]
    return vlc::status();
    #[cfg(not(target_os = "macos"))]
    (0, 0, 0)
}

#[tauri::command]
fn vlc_tracks() -> (Vec<(i32, String)>, i32, Vec<(i32, String)>, i32) {
    #[cfg(target_os = "macos")]
    return vlc::tracks();
    #[cfg(not(target_os = "macos"))]
    Default::default()
}

#[tauri::command]
fn set_fullscreen(window: tauri::WebviewWindow, on: bool) {
    let _ = window.set_fullscreen(on);
}

fn main() {
    tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol("sbproxy", |_ctx, request, responder| {
            let uri = request.uri().to_string();
            tauri::async_runtime::spawn(async move {
                responder.respond(proxy(uri).await);
            });
        })
        .invoke_handler(tauri::generate_handler![
            http_get,
            vlc_available,
            open_vlc,
            copy_text,
            open_external,
            set_fullscreen,
            vlc_embed_available,
            vlc_open,
            vlc_cmd,
            vlc_status,
            vlc_tracks
        ])
        .run(tauri::generate_context!())
        .expect("StreamBox kon niet starten");
}
