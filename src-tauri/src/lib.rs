use serde::Serialize;
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

struct SidecarState {
    child: Mutex<Option<CommandChild>>,
    port: Mutex<u16>,
    backups_dir: Mutex<String>,
}

#[derive(Serialize)]
struct DesktopInfo {
    is_desktop: bool,
    os: String,
    arch: String,
    port: u16,
    backups_dir: String,
}

#[tauri::command]
fn get_desktop_info(state: tauri::State<'_, SidecarState>) -> DesktopInfo {
    let port = *state.port.lock().unwrap_or_else(|e| e.into_inner());
    let backups_dir = state
        .backups_dir
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();

    DesktopInfo {
        is_desktop: true,
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        port,
        backups_dir,
    }
}

fn clean_windows_path(path: PathBuf) -> String {
    let raw = path.to_string_lossy().to_string();
    if let Some(stripped) = raw.strip_prefix(r"\\?\") {
        stripped.to_string()
    } else {
        raw
    }
}

fn find_preferred_loopback_port() -> u16 {
    for port in 39481..=39505 {
        if let Ok(listener) = TcpListener::bind(("127.0.0.1", port)) {
            if let Ok(addr) = listener.local_addr() {
                return addr.port();
            }
        }
    }
    TcpListener::bind("127.0.0.1:0")
        .and_then(|listener| listener.local_addr())
        .map(|addr| addr.port())
        .unwrap_or(39481)
}

fn wait_for_health(port: u16, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    let addr = format!("127.0.0.1:{}", port);
    let sock_addr = match addr.parse() {
        Ok(a) => a,
        Err(_) => return false,
    };

    while Instant::now() < deadline {
        if let Ok(mut stream) = TcpStream::connect_timeout(&sock_addr, Duration::from_millis(250)) {
            let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
            let req = format!(
                "GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\r\n",
                port
            );
            if stream.write_all(req.as_bytes()).is_ok() {
                let mut body = Vec::new();
                let _ = stream.read_to_end(&mut body);
                let text = String::from_utf8_lossy(&body);
                if text.contains("200 OK") && text.contains("fremote-bridge") {
                    return true;
                }
            }
        }
        std::thread::sleep(Duration::from_millis(120));
    }
    false
}

fn resolve_dist_dir(handle: &tauri::AppHandle) -> PathBuf {
    if let Ok(res_dir) = handle.path().resource_dir() {
        let candidate = res_dir.join("dist");
        if candidate.join("index.html").exists() {
            return candidate;
        }
    }
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            let candidate = exe_dir.join("dist");
            if candidate.join("index.html").exists() {
                return candidate;
            }
        }
    }
    PathBuf::from("dist")
}

fn resolve_backups_dir(app: &tauri::AppHandle) -> PathBuf {
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            let portable_marker = exe_dir.join("portable.mode");
            if portable_marker.exists() {
                let candidate = exe_dir.join("FRemote-Backups");
                if fs::create_dir_all(&candidate).is_ok() {
                    return candidate;
                }
            }
        }
    }

    let base = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("FRemote"));
    let backups = base.join("backups");
    let _ = fs::create_dir_all(&backups);
    backups
}

fn write_startup_log(backups_dir: &PathBuf, message: &str) {
    if let Some(parent) = backups_dir.parent() {
        let log_path = parent.join("fremote-startup.log");
        let _ = fs::write(&log_path, message);
    }
}

fn is_allowed_webview_url(url: &Url, allowed_port: u16) -> bool {
    match url.scheme() {
        "about" | "blob" | "data" => true,
        "http" | "https" => {
            matches!(url.host_str(), Some("127.0.0.1") | Some("localhost"))
                && url.port().unwrap_or(80) == allowed_port
        }
        "tauri" => true,
        _ => false,
    }
}

fn kill_sidecar(app: &tauri::AppHandle) {
    if let Some(state) = app.try_state::<SidecarState>() {
        if let Ok(mut guard) = state.child.lock() {
            if let Some(child) = guard.take() {
                #[cfg(target_os = "windows")]
                {
                    use std::os::windows::process::CommandExt;
                    let pid = child.pid();
                    let _ = std::process::Command::new("taskkill")
                        .args(["/F", "/T", "/PID", &pid.to_string()])
                        .creation_flags(0x0800_0000)
                        .status();
                }
                let _ = child.kill();
            }
        }
    }
}

fn report_fatal(handle: &tauri::AppHandle, backups_dir: &PathBuf, msg: &str) {
    write_startup_log(backups_dir, msg);
    handle
        .dialog()
        .message(msg)
        .title("FRemote Başlatma Hatası")
        .kind(MessageDialogKind::Error)
        .blocking_show();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(SidecarState {
            child: Mutex::new(None),
            port: Mutex::new(3000),
            backups_dir: Mutex::new(String::new()),
        })
        .invoke_handler(tauri::generate_handler![get_desktop_info])
        .setup(|app| {
            let handle = app.handle().clone();
            let backups_dir = resolve_backups_dir(&handle);
            let backups_str = clean_windows_path(backups_dir.clone());

            let target_port: u16 = if cfg!(debug_assertions) {
                3000
            } else {
                let port = find_preferred_loopback_port();
                let dist_dir = resolve_dist_dir(&handle);
                let dist_str = clean_windows_path(dist_dir);

                let sidecar_cmd = match handle.shell().sidecar("fremote-server") {
                    Ok(cmd) => cmd
                        .env("PORT", port.to_string())
                        .env("HOST", "127.0.0.1")
                        .env("NODE_ENV", "production")
                        .env("FREMOTE_DESKTOP", "1")
                        .env("FREMOTE_BACKUPS_DIR", &backups_str)
                        .env("FREMOTE_DIST_DIR", &dist_str),
                    Err(e) => {
                        let msg = format!(
                            "Yerel köprü dosyası (fremote-server.exe) bulunamadı.\n\nDetay: {}",
                            e
                        );
                        report_fatal(&handle, &backups_dir, &msg);
                        return Err(msg.into());
                    }
                };

                let (mut rx, child) = match sidecar_cmd.spawn() {
                    Ok(pair) => pair,
                    Err(e) => {
                        let msg = format!(
                            "Yerel köprü servisi (fremote-server.exe) başlatılamadı.\n\nDetay: {}",
                            e
                        );
                        report_fatal(&handle, &backups_dir, &msg);
                        return Err(msg.into());
                    }
                };

                if let Some(state) = handle.try_state::<SidecarState>() {
                    *state.child.lock().unwrap_or_else(|e| e.into_inner()) = Some(child);
                }

                let stderr_buf = Arc::new(Mutex::new(String::new()));
                let stderr_clone = Arc::clone(&stderr_buf);

                tauri::async_runtime::spawn(async move {
                    while let Some(event) = rx.recv().await {
                        match event {
                            CommandEvent::Stderr(bytes) => {
                                let msg = String::from_utf8_lossy(&bytes);
                                if !msg.trim().is_empty() {
                                    eprintln!("[fremote-server] {}", msg.trim());
                                    if let Ok(mut buf) = stderr_clone.lock() {
                                        if buf.len() < 4000 {
                                            buf.push_str(&msg);
                                        }
                                    }
                                }
                            }
                            CommandEvent::Stdout(bytes) => {
                                let msg = String::from_utf8_lossy(&bytes);
                                if !msg.trim().is_empty() {
                                    println!("[fremote-server] {}", msg.trim());
                                }
                            }
                            _ => {}
                        }
                    }
                });

                let ready = wait_for_health(port, Duration::from_secs(20));
                if !ready {
                    let details = stderr_buf
                        .lock()
                        .map(|s| s.trim().to_string())
                        .unwrap_or_default();
                    kill_sidecar(&handle);
                    let msg = if details.is_empty() {
                        format!(
                            "FRemote yerel köprü servisi (127.0.0.1:{}) zamanında yanıt vermedi.\n\nAntivirüs programınızın fremote-server.exe dosyasını engellemediğinden ve dist\\ klasörünün aynı yerde olduğundan emin olun.",
                            port
                        )
                    } else {
                        format!(
                            "FRemote yerel köprü servisi başlatılamadı (port {}).\n\nHata:\n{}",
                            port, details
                        )
                    };
                    report_fatal(&handle, &backups_dir, &msg);
                    return Err(msg.into());
                }
                port
            };

            if let Some(state) = handle.try_state::<SidecarState>() {
                *state.port.lock().unwrap_or_else(|e| e.into_inner()) = target_port;
                *state.backups_dir.lock().unwrap_or_else(|e| e.into_inner()) = backups_str;
            }

            let url: Url = format!("http://127.0.0.1:{}", target_port)
                .parse()
                .expect("Geçerli yerel URL oluşturulamadı");

            let allowed_port = target_port;
            let build_res = match app.get_webview_window("main") {
                Some(existing) => existing.navigate(url).map(|_| existing),
                None => WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                    .title("FRemote — SSH, SFTP ve RDP Yöneticisi")
                    .inner_size(1440.0, 900.0)
                    .min_inner_size(960.0, 640.0)
                    .center()
                    .resizable(true)
                    .on_navigation(move |nav_url| is_allowed_webview_url(nav_url, allowed_port))
                    .build(),
            };

            if let Err(e) = build_res {
                let msg = format!("FRemote ana penceresi oluşturulamadı.\n\nDetay: {}", e);
                report_fatal(&handle, &backups_dir, &msg);
                kill_sidecar(&handle);
                return Err(msg.into());
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("FRemote masaüstü uygulaması başlatılırken hata oluştu.");

    app.run(|app_handle, event| {
        if matches!(
            event,
            RunEvent::ExitRequested { .. }
                | RunEvent::Exit
                | RunEvent::WindowEvent {
                    event: tauri::WindowEvent::Destroyed,
                    ..
                }
        ) {
            kill_sidecar(app_handle);
        }
    });
}
