//! Ingebouwde VLC-speler voor de Mac-app: speelt alles wat VLC kan (.mkv, .avi, rare codecs).
//! libvlc wordt bij het starten geladen: eerst uit de app zelf (Contents/MacOS/lib),
//! anders uit een geïnstalleerde VLC. Het beeld komt in een NSView ónder de (doorzichtige) webweergave,
//! zodat de bediening van de app er gewoon bovenop blijft.

use std::ffi::{c_char, c_int, c_void, CStr, CString};
use std::path::PathBuf;
use std::sync::Mutex;

use objc2::runtime::AnyObject;
use objc2::{class, msg_send};
use objc2_foundation::{NSNumber, NSRect, NSString};

type P = *mut c_void;

#[repr(C)]
struct TrackDesc {
    id: c_int,
    name: *mut c_char,
    next: *mut TrackDesc,
}

struct Api {
    new: unsafe extern "C" fn(c_int, *const *const c_char) -> P,
    media_new_location: unsafe extern "C" fn(P, *const c_char) -> P,
    media_add_option: unsafe extern "C" fn(P, *const c_char),
    media_release: unsafe extern "C" fn(P),
    player_new: unsafe extern "C" fn(P) -> P,
    set_media: unsafe extern "C" fn(P, P),
    set_nsobject: unsafe extern "C" fn(P, P),
    play: unsafe extern "C" fn(P) -> c_int,
    set_pause: unsafe extern "C" fn(P, c_int),
    stop: unsafe extern "C" fn(P),
    get_time: unsafe extern "C" fn(P) -> i64,
    set_time: unsafe extern "C" fn(P, i64),
    get_length: unsafe extern "C" fn(P) -> i64,
    get_state: unsafe extern "C" fn(P) -> c_int,
    set_volume: unsafe extern "C" fn(P, c_int) -> c_int,
    set_mute: unsafe extern "C" fn(P, c_int),
    set_rate: unsafe extern "C" fn(P, f32) -> c_int,
    audio_desc: unsafe extern "C" fn(P) -> *mut TrackDesc,
    audio_get: unsafe extern "C" fn(P) -> c_int,
    audio_set: unsafe extern "C" fn(P, c_int) -> c_int,
    spu_desc: unsafe extern "C" fn(P) -> *mut TrackDesc,
    spu_get: unsafe extern "C" fn(P) -> c_int,
    spu_set: unsafe extern "C" fn(P, c_int) -> c_int,
    desc_release: unsafe extern "C" fn(*mut TrackDesc),
    set_crop: unsafe extern "C" fn(P, *const c_char),
}

struct Vlc {
    api: Api,
    player: P,
    view: *mut AnyObject,
}
// libvlc is thread-safe; de NSView wordt alleen vanaf de hoofdthread aangeraakt
unsafe impl Send for Vlc {}

static VLC: Mutex<Option<Vlc>> = Mutex::new(None);

/// Waar libvlc staat: in de app zelf, of in een geïnstalleerde VLC
fn lib_path() -> Option<PathBuf> {
    let mut list = Vec::new();
    if let Some(dir) = std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.to_path_buf())) {
        list.push(dir.join("lib/libvlc.dylib"));
    }
    list.push(PathBuf::from("/Applications/VLC.app/Contents/MacOS/lib/libvlc.dylib"));
    if let Ok(home) = std::env::var("HOME") {
        list.push(PathBuf::from(home).join("Applications/VLC.app/Contents/MacOS/lib/libvlc.dylib"));
    }
    list.into_iter().find(|p| p.exists())
}

pub fn available() -> bool {
    lib_path().is_some()
}

unsafe fn load(path: &PathBuf) -> Result<Api, String> {
    // plug-ins staan naast lib/ (zelfde indeling als VLC.app)
    if let Some(root) = path.parent().and_then(|l| l.parent()) {
        std::env::set_var("VLC_PLUGIN_PATH", root.join("plugins"));
    }
    let lib = libloading::Library::new(path).map_err(|e| format!("VLC laden mislukt: {e}"))?;
    let lib: &'static libloading::Library = Box::leak(Box::new(lib));
    macro_rules! f {
        ($name:literal) => {
            *lib.get(concat!($name, "\0").as_bytes()).map_err(|_| format!("VLC mist {}", $name))?
        };
    }
    Ok(Api {
        new: f!("libvlc_new"),
        media_new_location: f!("libvlc_media_new_location"),
        media_add_option: f!("libvlc_media_add_option"),
        media_release: f!("libvlc_media_release"),
        player_new: f!("libvlc_media_player_new"),
        set_media: f!("libvlc_media_player_set_media"),
        set_nsobject: f!("libvlc_media_player_set_nsobject"),
        play: f!("libvlc_media_player_play"),
        set_pause: f!("libvlc_media_player_set_pause"),
        stop: f!("libvlc_media_player_stop"),
        get_time: f!("libvlc_media_player_get_time"),
        set_time: f!("libvlc_media_player_set_time"),
        get_length: f!("libvlc_media_player_get_length"),
        get_state: f!("libvlc_media_player_get_state"),
        set_volume: f!("libvlc_audio_set_volume"),
        set_mute: f!("libvlc_audio_set_mute"),
        set_rate: f!("libvlc_media_player_set_rate"),
        audio_desc: f!("libvlc_audio_get_track_description"),
        audio_get: f!("libvlc_audio_get_track"),
        audio_set: f!("libvlc_audio_set_track"),
        spu_desc: f!("libvlc_video_get_spu_description"),
        spu_get: f!("libvlc_video_get_spu"),
        spu_set: f!("libvlc_video_set_spu"),
        desc_release: f!("libvlc_track_description_list_release"),
        set_crop: f!("libvlc_video_set_crop_geometry"),
    })
}

/// Webweergave doorzichtig maken, zodat de video eronder zichtbaar is (de pagina tekent zelf haar achtergrond)
unsafe fn clear_webviews(v: *mut AnyObject, depth: u32) {
    let is_web: bool = msg_send![v, isKindOfClass: class!(WKWebView)];
    if is_web {
        let no = NSNumber::new_bool(false);
        let key = NSString::from_str("drawsBackground");
        let _: () = msg_send![v, setValue: &*no, forKey: &*key];
    }
    if depth == 0 {
        return;
    }
    let subs: *mut AnyObject = msg_send![v, subviews];
    let n: usize = msg_send![subs, count];
    for i in 0..n {
        let s: *mut AnyObject = msg_send![subs, objectAtIndex: i];
        clear_webviews(s, depth - 1);
    }
}

/// Moet op de hoofdthread: maakt (de eerste keer) de speler en het videovlak, en start de video.
/// `content_view` is de NSView van het venster.
pub unsafe fn open(content_view: *mut c_void, url: &str) -> Result<(), String> {
    let mut g = VLC.lock().map_err(|_| "VLC bezet")?;
    if g.is_none() {
        let path = lib_path().ok_or("VLC niet gevonden")?;
        let api = load(&path)?;
        let args = [c"--no-video-title-show".as_ptr()];
        let inst = (api.new)(args.len() as c_int, args.as_ptr());
        if inst.is_null() {
            return Err("VLC kon niet starten".into());
        }
        let player = (api.player_new)(inst);

        let cv = content_view as *mut AnyObject;
        let frame: NSRect = msg_send![cv, bounds];
        let view: *mut AnyObject = msg_send![class!(NSView), alloc];
        let view: *mut AnyObject = msg_send![view, initWithFrame: frame];
        let _: () = msg_send![view, setAutoresizingMask: 18usize]; // breedte + hoogte meeschalen
        let _: () = msg_send![view, setHidden: true];
        // achteraan, onder de webweergave
        let _: () = msg_send![cv, addSubview: view, positioned: -1isize, relativeTo: std::ptr::null_mut::<AnyObject>()];
        clear_webviews(cv, 3);
        (api.set_nsobject)(player, view as P);
        *g = Some(Vlc { api, player, view });
    }
    let v = g.as_ref().unwrap();
    let curl = CString::new(url).map_err(|_| "ongeldig adres")?;
    let media = (v.api.media_new_location)(std::ptr::null_mut(), curl.as_ptr());
    if media.is_null() {
        return Err("ongeldig adres".into());
    }
    (v.api.media_add_option)(media, c":network-caching=1500".as_ptr());
    (v.api.set_media)(v.player, media);
    (v.api.media_release)(media);
    let _: () = msg_send![v.view, setHidden: false];
    if (v.api.play)(v.player) != 0 {
        return Err("VLC kon de video niet starten".into());
    }
    Ok(())
}

/// Bediening; "stop" moet op de hoofdthread (verbergt het videovlak).
pub unsafe fn cmd(action: &str, value: f64, text: Option<&str>) {
    let g = match VLC.lock() {
        Ok(g) => g,
        Err(_) => return,
    };
    let Some(v) = g.as_ref() else { return };
    let (a, p) = (&v.api, v.player);
    match action {
        "play" => {
            let st = (a.get_state)(p);
            if st >= 5 {
                (a.play)(p); // gestopt/afgelopen: opnieuw
            } else {
                (a.set_pause)(p, 0);
            }
        }
        "pause" => (a.set_pause)(p, 1),
        "stop" => {
            (a.stop)(p);
            let _: () = msg_send![v.view, setHidden: true];
        }
        "seek" => (a.set_time)(p, value.max(0.0) as i64),
        "volume" => {
            (a.set_volume)(p, (value * 100.0).round().clamp(0.0, 100.0) as c_int);
        }
        "mute" => (a.set_mute)(p, (value != 0.0) as c_int),
        "rate" => {
            (a.set_rate)(p, value as f32);
        }
        "audio" => {
            (a.audio_set)(p, value as c_int);
        }
        "spu" => {
            (a.spu_set)(p, value as c_int);
        }
        "crop" => {
            let c = text.filter(|t| !t.is_empty()).and_then(|t| CString::new(t).ok());
            (a.set_crop)(p, c.as_ref().map_or(std::ptr::null(), |c| c.as_ptr()));
        }
        _ => {}
    }
}

/// (tijd ms, lengte ms, toestand: 0 niets, 1 openen, 2 bufferen, 3 speelt, 4 pauze, 5 gestopt, 6 einde, 7 fout)
pub fn status() -> (i64, i64, i32) {
    let Ok(g) = VLC.lock() else { return (0, 0, 0) };
    let Some(v) = g.as_ref() else { return (0, 0, 0) };
    unsafe { ((v.api.get_time)(v.player), (v.api.get_length)(v.player), (v.api.get_state)(v.player)) }
}

unsafe fn list(a: &Api, d: *mut TrackDesc) -> Vec<(i32, String)> {
    let mut out = Vec::new();
    let mut it = d;
    while !it.is_null() {
        let t = &*it;
        if t.id >= 0 {
            let name = if t.name.is_null() { String::new() } else { CStr::from_ptr(t.name).to_string_lossy().into_owned() };
            out.push((t.id, name));
        }
        it = t.next;
    }
    if !d.is_null() {
        (a.desc_release)(d);
    }
    out
}

/// (audiosporen, huidig audiospoor, ondertitels, huidige ondertitel)
pub fn tracks() -> (Vec<(i32, String)>, i32, Vec<(i32, String)>, i32) {
    let Ok(g) = VLC.lock() else { return Default::default() };
    let Some(v) = g.as_ref() else { return Default::default() };
    let (a, p) = (&v.api, v.player);
    unsafe { (list(a, (a.audio_desc)(p)), (a.audio_get)(p), list(a, (a.spu_desc)(p)), (a.spu_get)(p)) }
}

