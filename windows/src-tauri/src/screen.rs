// "See my screen" in the chat: one picture of the chosen display (or the one
// under the pointer), taken when the user sends a question with the switch on,
// never otherwise.
// Coucou's own windows (the island, the dictation pill, Mochi on the desktop)
// are left out of it. The picture is made smaller (the models read a screen
// fine at 1568 px, and a smaller one costs less), saved as a PNG in the inbox,
// where the chat accepts files from, and only the newest one is kept.
//
// Windows only for now: GDI's BitBlt of the display, no new dependency (the
// PNG is compressed with miniz_oxide, already in the tree).

use std::path::PathBuf;

use serde::Serialize;
use tauri::AppHandle;

/// The longest side of the picture sent, in pixels (what Claude reads without shrinking it).
pub const MAX_SIDE: u32 = 1568;
const FILE_PREFIX: &str = "screen-";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Shot {
    pub name: String,
    pub path: String,
}

/// The size a `w`×`h` picture is brought down to, its longest side at most `max`.
pub fn fit(w: u32, h: u32, max: u32) -> (u32, u32) {
    let long = w.max(h);
    if long <= max || long == 0 {
        return (w, h);
    }
    let scale = max as f64 / long as f64;
    (((w as f64 * scale).round() as u32).max(1), ((h as f64 * scale).round() as u32).max(1))
}

/// BGRA pixels (top-down, `w`×`h`) to RGB at `tw`×`th`, each target pixel the
/// average of the source pixels it covers: text stays readable, unlike a
/// nearest-pixel shrink.
pub fn shrink_bgra_to_rgb(src: &[u8], w: u32, h: u32, tw: u32, th: u32) -> Vec<u8> {
    let (w, h, tw, th) = (w as usize, h as usize, tw as usize, th as usize);
    let mut out = vec![0u8; tw * th * 3];
    for ty in 0..th {
        let y0 = ty * h / th;
        let y1 = ((ty + 1) * h / th).max(y0 + 1).min(h);
        for tx in 0..tw {
            let x0 = tx * w / tw;
            let x1 = ((tx + 1) * w / tw).max(x0 + 1).min(w);
            let (mut r, mut g, mut b) = (0u32, 0u32, 0u32);
            for y in y0..y1 {
                let row = &src[(y * w + x0) * 4..(y * w + x1) * 4];
                for px in row.chunks_exact(4) {
                    b += px[0] as u32;
                    g += px[1] as u32;
                    r += px[2] as u32;
                }
            }
            let n = ((y1 - y0) * (x1 - x0)) as u32;
            let o = (ty * tw + tx) * 3;
            out[o] = (r / n) as u8;
            out[o + 1] = (g / n) as u8;
            out[o + 2] = (b / n) as u8;
        }
    }
    out
}

fn crc32(data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &byte in data {
        crc ^= byte as u32;
        for _ in 0..8 {
            crc = if crc & 1 != 0 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
        }
    }
    !crc
}

fn chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    let start = out.len();
    out.extend_from_slice(kind);
    out.extend_from_slice(data);
    let crc = crc32(&out[start..]);
    out.extend_from_slice(&crc.to_be_bytes());
}

/// An RGB picture as a PNG file's bytes (8-bit RGB, the "Sub" filter, which
/// suits screens: long runs of the same colour).
pub fn encode_png(rgb: &[u8], w: u32, h: u32) -> Vec<u8> {
    let stride = w as usize * 3;
    let mut raw = Vec::with_capacity((stride + 1) * h as usize);
    for row in rgb.chunks_exact(stride) {
        raw.push(1); // Sub
        for i in 0..stride {
            let left = if i >= 3 { row[i - 3] } else { 0 };
            raw.push(row[i].wrapping_sub(left));
        }
    }
    let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&w.to_be_bytes());
    ihdr.extend_from_slice(&h.to_be_bytes());
    ihdr.extend_from_slice(&[8, 2, 0, 0, 0]); // 8-bit, RGB, deflate, no interlace
    chunk(&mut png, b"IHDR", &ihdr);
    chunk(&mut png, b"IDAT", &miniz_oxide::deflate::compress_to_vec_zlib(&raw, 6));
    chunk(&mut png, b"IEND", &[]);
    png
}

/// Takes the picture and saves it in the inbox, in place of the previous one.
pub fn capture(app: &AppHandle, monitor: Option<&str>) -> Result<Shot, String> {
    let (bgra, w, h) = os::capture(app, monitor)?;
    let (tw, th) = fit(w, h, MAX_SIDE);
    let rgb = shrink_bgra_to_rgb(&bgra, w, h, tw, th);
    let png = encode_png(&rgb, tw, th);
    let dir = crate::files::inbox_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // Only the newest picture is kept: the conversation carries what was sent.
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if name.starts_with(FILE_PREFIX) && name.ends_with(".png") {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
    let millis = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or_default();
    let name = format!("{FILE_PREFIX}{millis}.png");
    let path: PathBuf = dir.join(&name);
    std::fs::write(&path, png).map_err(|e| e.to_string())?;
    Ok(Shot { name, path: path.to_string_lossy().into_owned() })
}

/// The chat's "See my screen" is offered on this system.
pub fn supported() -> bool {
    cfg!(windows)
}

/// One display, for the chat's monitor choice.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Monitor {
    /// The system's name for it (`\.\DISPLAY1`): what the choice remembers.
    pub id: String,
    /// 1, 2… left to right, as the user sees them.
    pub number: u32,
    pub width: u32,
    pub height: u32,
    pub primary: bool,
    /// Its top-left corner on the desktop, physical pixels.
    pub x: i32,
    pub y: i32,
}

/// The displays, left to right (then top to bottom).
pub fn monitors() -> Vec<Monitor> {
    let mut list = os::monitors();
    list.sort_by_key(|(_, rect)| (rect.0, rect.1));
    list.into_iter()
        .enumerate()
        .map(|(i, (mut m, _))| {
            m.number = i as u32 + 1;
            m
        })
        .collect()
}

const IDENTIFY_LABEL: &str = "identify";

/// Shows which display is `id`: its number, large, in its middle, for a
/// moment (as Windows' own "Identify"). The window takes no click and no
/// keyboard, and closes itself.
pub fn identify(app: &AppHandle, id: &str) -> Result<(), String> {
    use tauri::{Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};

    let Some(m) = monitors().into_iter().find(|m| m.id == id) else { return Ok(()) };
    if let Some(old) = app.get_webview_window(IDENTIFY_LABEL) {
        let _ = old.destroy();
    }
    #[cfg(dev)]
    let url = match app.config().build.dev_url.clone() {
        Some(mut base) => {
            base.set_path("/identify.html");
            WebviewUrl::External(base)
        }
        None => WebviewUrl::App("identify.html".into()),
    };
    #[cfg(not(dev))]
    let url = WebviewUrl::App("identify.html".into());
    let win = WebviewWindowBuilder::new(app, IDENTIFY_LABEL, url)
        .additional_browser_args(crate::BROWSER_ARGS)
        .title("Coucou")
        .initialization_script(format!("window.__SCREEN_NUMBER = {};", m.number))
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .resizable(false)
        .visible(false)
        .build()
        .map_err(|e| e.to_string())?;
    let _ = win.set_ignore_cursor_events(true);
    let _ = win.set_position(PhysicalPosition::new(m.x, m.y));
    let _ = win.set_size(PhysicalSize::new(m.width, m.height));
    let _ = win.show();
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(1600));
        if let Some(w) = app.get_webview_window(IDENTIFY_LABEL) {
            let _ = w.destroy();
        }
    });
    Ok(())
}

#[cfg(windows)]
mod os {
    use std::ffi::c_void;
    use std::time::Duration;

    use tauri::{AppHandle, Manager};
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM, POINT, RECT};
    use windows::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, EnumDisplayMonitors, GetDC,
        GetDIBits, GetMonitorInfoW, MonitorFromPoint, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
        CAPTUREBLT, DIB_RGB_COLORS, HDC, HMONITOR, MONITORINFO, MONITORINFOEXW, MONITOR_DEFAULTTONEAREST, SRCCOPY,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetCursorPos, SetWindowDisplayAffinity, MONITORINFOF_PRIMARY, WDA_EXCLUDEFROMCAPTURE, WDA_NONE,
    };

    use super::Monitor;

    /// Coucou's windows that sit over the screen: left out of the picture.
    const OURS: [&str; 3] = [crate::island::WINDOW_LABEL, crate::flow::pill::LABEL, crate::desktop::LABEL];

    fn our_windows(app: &AppHandle) -> Vec<HWND> {
        OURS.iter()
            .filter_map(|label| app.get_webview_window(label))
            .filter_map(|w| w.hwnd().ok())
            .map(|h| HWND(h.0))
            .collect()
    }

    /// A display's name, rectangle and whether it is the main one.
    fn describe(monitor: HMONITOR) -> Option<(String, RECT, bool)> {
        let mut info = MONITORINFOEXW::default();
        info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
        let ok = unsafe { GetMonitorInfoW(monitor, &mut info as *mut MONITORINFOEXW as *mut MONITORINFO) };
        if !ok.as_bool() {
            return None;
        }
        let len = info.szDevice.iter().position(|&c| c == 0).unwrap_or(info.szDevice.len());
        let name = String::from_utf16_lossy(&info.szDevice[..len]);
        Some((name, info.monitorInfo.rcMonitor, info.monitorInfo.dwFlags & MONITORINFOF_PRIMARY != 0))
    }

    fn all() -> Vec<HMONITOR> {
        unsafe extern "system" fn collect(m: HMONITOR, _: HDC, _: *mut RECT, data: LPARAM) -> BOOL {
            let list = unsafe { &mut *(data.0 as *mut Vec<HMONITOR>) };
            list.push(m);
            BOOL(1)
        }
        let mut list: Vec<HMONITOR> = Vec::new();
        unsafe {
            let _ = EnumDisplayMonitors(None, None, Some(collect), LPARAM(&mut list as *mut Vec<HMONITOR> as isize));
        }
        list
    }

    pub fn monitors() -> Vec<(Monitor, (i32, i32))> {
        all()
            .into_iter()
            .filter_map(describe)
            .map(|(id, r, primary)| {
                let m = Monitor {
                    id,
                    number: 0,
                    width: (r.right - r.left).max(0) as u32,
                    height: (r.bottom - r.top).max(0) as u32,
                    primary,
                    x: r.left,
                    y: r.top,
                };
                (m, (r.left, r.top))
            })
            .collect()
    }

    /// The chosen display (by its system name), or the one under the pointer.
    fn target(choice: Option<&str>) -> Result<RECT, String> {
        if let Some(id) = choice.filter(|c| !c.is_empty()) {
            if let Some((_, r, _)) = all().into_iter().filter_map(describe).find(|(name, _, _)| name == id) {
                return Ok(r);
            }
            // Unplugged since: the one under the pointer.
        }
        let mut pt = POINT::default();
        unsafe { GetCursorPos(&mut pt) }.map_err(|e| e.to_string())?;
        let monitor = unsafe { MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST) };
        describe(monitor).map(|(_, r, _)| r).ok_or_else(|| "No display under the pointer".to_string())
    }

    /// The chosen display, as BGRA pixels, top-down.
    pub fn capture(app: &AppHandle, choice: Option<&str>) -> Result<(Vec<u8>, u32, u32), String> {
        let rect = target(choice)?;
        let hidden = our_windows(app);
        for &hwnd in &hidden {
            // Windows 10 2004 and later; older ones keep the window in the picture.
            let _ = unsafe { SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE) };
        }
        // The compositor applies it on its next frame.
        std::thread::sleep(Duration::from_millis(80));
        let result = grab(rect);
        for &hwnd in &hidden {
            let _ = unsafe { SetWindowDisplayAffinity(hwnd, WDA_NONE) };
        }
        result
    }

    fn grab(r: RECT) -> Result<(Vec<u8>, u32, u32), String> {
        let (x, y, w, h) = (r.left, r.top, r.right - r.left, r.bottom - r.top);
        if w <= 0 || h <= 0 {
            return Err("No display to capture".into());
        }
        unsafe {
            let screen = GetDC(None);
            let mem = CreateCompatibleDC(Some(screen));
            let bitmap = CreateCompatibleBitmap(screen, w, h);
            let old = SelectObject(mem, bitmap.into());
            let copied = BitBlt(mem, 0, 0, w, h, Some(screen), x, y, SRCCOPY | CAPTUREBLT);
            let mut bmi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: w,
                    biHeight: -h, // top-down
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut pixels = vec![0u8; w as usize * h as usize * 4];
            let lines = GetDIBits(mem, bitmap, 0, h as u32, Some(pixels.as_mut_ptr() as *mut c_void), &mut bmi, DIB_RGB_COLORS);
            SelectObject(mem, old);
            let _ = DeleteObject(bitmap.into());
            let _ = DeleteDC(mem);
            ReleaseDC(None, screen);
            copied.map_err(|e| e.to_string())?;
            if lines == 0 {
                return Err("The screen could not be read".into());
            }
            Ok((pixels, w as u32, h as u32))
        }
    }
}

#[cfg(not(windows))]
mod os {
    use tauri::AppHandle;

    use super::Monitor;

    pub fn monitors() -> Vec<(Monitor, (i32, i32))> {
        Vec::new()
    }

    pub fn capture(_app: &AppHandle, _choice: Option<&str>) -> Result<(Vec<u8>, u32, u32), String> {
        Err(crate::i18n::t("Seeing the screen works on Windows only for now."))
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_screen_is_brought_down_to_the_longest_side() {
        assert_eq!(fit(1920, 1080, 1568), (1568, 882));
        assert_eq!(fit(1080, 1920, 1568), (882, 1568));
        assert_eq!(fit(1280, 720, 1568), (1280, 720));
    }

    #[test]
    fn shrinking_averages_the_pixels_it_covers() {
        // 2×1 BGRA: pure blue and pure red → one purple RGB pixel.
        let src = [255, 0, 0, 255, 0, 0, 255, 255];
        assert_eq!(shrink_bgra_to_rgb(&src, 2, 1, 1, 1), vec![127, 0, 127]);
        // Same size: just BGRA to RGB.
        assert_eq!(shrink_bgra_to_rgb(&src, 2, 1, 2, 1), vec![0, 0, 255, 255, 0, 0]);
    }

    #[test]
    fn the_png_has_its_signature_header_and_known_crcs() {
        assert_eq!(crc32(b"IEND"), 0xAE42_6082);
        let png = encode_png(&[10, 20, 30, 40, 50, 60], 2, 1);
        assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));
        assert_eq!(&png[12..16], b"IHDR");
        assert_eq!(u32::from_be_bytes(png[16..20].try_into().unwrap()), 2);
        assert_eq!(u32::from_be_bytes(png[20..24].try_into().unwrap()), 1);
        assert!(png.ends_with(&[0, 0, 0, 0, b'I', b'E', b'N', b'D', 0xAE, 0x42, 0x60, 0x82]));
        // The image data inflates back to the filtered row.
        let idat_len = u32::from_be_bytes(png[33..37].try_into().unwrap()) as usize;
        let data = miniz_oxide::inflate::decompress_to_vec_zlib(&png[41..41 + idat_len]).unwrap();
        assert_eq!(data, vec![1, 10, 20, 30, 30, 30, 30]);
    }
}
