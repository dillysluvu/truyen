mod mpris;

use crate::mpris::{MprisCommand, MprisHandle, MprisMetadata};
use std::fs::{create_dir_all, OpenOptions};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::Manager;

const SERVER_PORT: u16 = 41937;
const APP_URL: &str = "http://127.0.0.1:41937/library";

struct ServerProcessGuard {
    child: Mutex<Option<Child>>,
}

impl ServerProcessGuard {
    fn new(child: Option<Child>) -> Self {
        Self {
            child: Mutex::new(child),
        }
    }

    fn shutdown(&self) {
        if let Ok(mut guard) = self.child.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

impl Drop for ServerProcessGuard {
    fn drop(&mut self) {
        self.shutdown();
    }
}

struct AppState {
    mpris: MprisHandle,
    _server: Arc<ServerProcessGuard>,
}

fn find_node_binary() -> Option<PathBuf> {
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let candidate = dir.join("node");
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }

    let mut extra_candidates: Vec<PathBuf> = Vec::new();
    if let Ok(home) = std::env::var("HOME") {
        let home_path = PathBuf::from(home);
        extra_candidates.push(home_path.join(".local/share/mise/installs/node/latest/bin/node"));
        extra_candidates.push(home_path.join(".local/share/mise/shims/node"));
        extra_candidates.push(home_path.join(".local/bin/node"));
    }
    extra_candidates.push(PathBuf::from("/usr/local/bin/node"));
    extra_candidates.push(PathBuf::from("/usr/bin/node"));

    extra_candidates.into_iter().find(|p| p.is_file())
}

fn find_standalone_server() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Ok(dir) = std::env::var("MAC_THANH_STANDALONE_DIR") {
        candidates.push(PathBuf::from(dir).join("server.js"));
    }

    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            // /usr/bin/mac-thanh -> /usr/lib/mac-thanh/standalone/server.js
            candidates.push(exe_dir.join("../lib/mac-thanh/standalone/server.js"));
            // linux/target/release/mac-thanh -> linux/bundle/standalone/server.js
            candidates.push(exe_dir.join("../../bundle/standalone/server.js"));
            // linux/target/release/mac-thanh -> repo/.next/standalone/server.js
            candidates.push(exe_dir.join("../../../.next/standalone/server.js"));
        }
    }

    if let Ok(home) = std::env::var("HOME") {
        candidates.push(PathBuf::from(home).join(".local/share/mac-thanh/standalone/server.js"));
    }

    candidates.push(PathBuf::from(
        "/home/uyvu/Project/truyen/.next/standalone/server.js",
    ));

    candidates
        .into_iter()
        .find_map(|p| p.canonicalize().ok().filter(|cp| cp.is_file()))
}

fn server_is_listening() -> bool {
    let addr: SocketAddr = ([127, 0, 0, 1], SERVER_PORT).into();
    TcpStream::connect_timeout(&addr, Duration::from_millis(120)).is_ok()
}

fn spawn_local_server(node_bin: &Path, server_js: &Path) -> Result<Child, String> {
    let standalone_dir = server_js
        .parent()
        .ok_or_else(|| "Không xác định được thư mục standalone.".to_string())?;

    let (stdout_cfg, stderr_cfg) = if let Ok(home) = std::env::var("HOME") {
        let log_dir = PathBuf::from(home).join(".cache/mac-thanh");
        let _ = create_dir_all(&log_dir);
        let log_path = log_dir.join("server.log");
        match OpenOptions::new().create(true).write(true).truncate(true).open(&log_path) {
            Ok(file) => {
                let err_file = file.try_clone().map(Stdio::from).unwrap_or_else(|_| Stdio::null());
                (Stdio::from(file), err_file)
            }
            Err(_) => (Stdio::null(), Stdio::null()),
        }
    } else {
        (Stdio::null(), Stdio::null())
    };

    Command::new(node_bin)
        .arg(server_js)
        .current_dir(standalone_dir)
        .env("HOSTNAME", "127.0.0.1")
        .env("PORT", SERVER_PORT.to_string())
        .env("NODE_ENV", "production")
        .stdin(Stdio::null())
        .stdout(stdout_cfg)
        .stderr(stderr_cfg)
        .spawn()
        .map_err(|e| format!("Không khởi chạy được Next.js server: {e}"))
}

#[tauri::command]
fn mpris_update(
    state: tauri::State<'_, AppState>,
    status: String,
    title: String,
    artist: String,
    album: String,
    rate: f64,
) {
    state.mpris.update(MprisMetadata {
        playback_status: status,
        title,
        artist,
        album,
        rate: rate.clamp(0.5, 3.0),
    });
}

#[tauri::command]
fn toggle_fullscreen(window: tauri::WebviewWindow) -> Result<bool, String> {
    let is_fs = window.is_fullscreen().map_err(|e| e.to_string())?;
    let next = !is_fs;
    window.set_fullscreen(next).map_err(|e| e.to_string())?;
    Ok(next)
}

fn run_preflight_check() -> Result<(), String> {
    let node = find_node_binary()
        .ok_or_else(|| "Không tìm thấy binary Node.js (node) trong PATH hoặc ~/.local/share/mise.".to_string())?;
    let server = find_standalone_server()
        .ok_or_else(|| "Không tìm thấy Next.js standalone server.js. Hãy chạy linux/build-desktop.sh trước.".to_string())?;
    println!(
        "mac-thanh --check OK: Tauri v2 desktop ready (node={}, standalone={})",
        node.display(),
        server.display()
    );
    Ok(())
}

fn main() {
    if std::env::args().any(|a| a == "--check") {
        match run_preflight_check() {
            Ok(()) => std::process::exit(0),
            Err(err) => {
                eprintln!("mac-thanh --check FAILED: {err}");
                std::process::exit(1);
            }
        }
    }

    let child = if server_is_listening() {
        None
    } else {
        let Some(node_bin) = find_node_binary() else {
            eprintln!("Không tìm thấy Node.js để khởi chạy Mặc Thanh.");
            std::process::exit(1);
        };
        let Some(server_js) = find_standalone_server() else {
            eprintln!("Không tìm thấy standalone server.js. Hãy chạy linux/build-desktop.sh.");
            std::process::exit(1);
        };
        match spawn_local_server(&node_bin, &server_js) {
            Ok(c) => Some(c),
            Err(e) => {
                eprintln!("{e}");
                std::process::exit(1);
            }
        }
    };

    let server_guard = Arc::new(ServerProcessGuard::new(child));

    let rt = Arc::new(
        tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
            .expect("tokio runtime"),
    );
    let (mpris, mut mpris_rx) = mpris::spawn_mpris_service(&rt);

    let state = AppState {
        mpris,
        _server: server_guard.clone(),
    };

    let app = tauri::Builder::default()
        .manage(state)
        .invoke_handler(tauri::generate_handler![mpris_update, toggle_fullscreen])
        .setup(move |app| {
            let app_handle = app.handle().clone();

            // Wait briefly for localhost standalone server, then navigate WebView to /library
            let nav_handle = app_handle.clone();
            std::thread::spawn(move || {
                let deadline = Instant::now() + Duration::from_secs(8);
                while Instant::now() < deadline {
                    if server_is_listening() {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(45));
                }
                if let Some(win) = nav_handle.get_webview_window("main") {
                    if let Ok(url) = tauri::Url::parse(APP_URL) {
                        let _ = win.navigate(url);
                    }
                }
            });

            // Forward DMS Dynamic Island / MPRIS2 commands into the frontend WebView
            let mpris_handle = app_handle.clone();
            rt.spawn(async move {
                while let Some(cmd) = mpris_rx.recv().await {
                    let Some(win) = mpris_handle.get_webview_window("main") else {
                        continue;
                    };
                    match cmd {
                        MprisCommand::Raise => {
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                        MprisCommand::Quit => {
                            mpris_handle.exit(0);
                            break;
                        }
                        MprisCommand::Play => {
                            let _ = win.eval("window.dispatchEvent(new CustomEvent('mac-thanh:mpris', { detail: 'play' }))");
                        }
                        MprisCommand::Pause => {
                            let _ = win.eval("window.dispatchEvent(new CustomEvent('mac-thanh:mpris', { detail: 'pause' }))");
                        }
                        MprisCommand::PlayPause => {
                            let _ = win.eval("window.dispatchEvent(new CustomEvent('mac-thanh:mpris', { detail: 'play_pause' }))");
                        }
                        MprisCommand::Stop => {
                            let _ = win.eval("window.dispatchEvent(new CustomEvent('mac-thanh:mpris', { detail: 'stop' }))");
                        }
                        MprisCommand::Next => {
                            let _ = win.eval("window.dispatchEvent(new CustomEvent('mac-thanh:mpris', { detail: 'next' }))");
                        }
                        MprisCommand::Previous => {
                            let _ = win.eval("window.dispatchEvent(new CustomEvent('mac-thanh:mpris', { detail: 'previous' }))");
                        }
                    }
                }
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error building Mặc Thanh Tauri app");

    let exit_guard = server_guard.clone();
    app.run(move |_app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            exit_guard.shutdown();
        }
    });
}
