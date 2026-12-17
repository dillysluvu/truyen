use std::collections::HashMap;
use tokio::sync::mpsc;
use zbus::fdo;
use zbus::object_server::SignalEmitter;
use zbus::zvariant::Value;

#[derive(Debug, Clone)]
pub enum MprisCommand {
    Play,
    Pause,
    PlayPause,
    Stop,
    Next,
    Previous,
    Raise,
    Quit,
}

#[derive(Debug, Clone)]
pub struct MprisMetadata {
    pub playback_status: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub rate: f64,
}

impl Default for MprisMetadata {
    fn default() -> Self {
        Self {
            playback_status: "Stopped".to_string(),
            title: "Mặc Thanh".to_string(),
            artist: "Đọc & Nghe Truyện Chữ".to_string(),
            album: "Thư Các Hiện Đại".to_string(),
            rate: 1.0,
        }
    }
}

struct MediaPlayer2Root {
    cmd_tx: mpsc::UnboundedSender<MprisCommand>,
}

#[zbus::interface(name = "org.mpris.MediaPlayer2")]
impl MediaPlayer2Root {
    fn raise(&self) {
        let _ = self.cmd_tx.send(MprisCommand::Raise);
    }

    fn quit(&self) {
        let _ = self.cmd_tx.send(MprisCommand::Quit);
    }

    #[zbus(property)]
    fn can_quit(&self) -> bool {
        true
    }

    #[zbus(property)]
    fn can_raise(&self) -> bool {
        true
    }

    #[zbus(property)]
    fn has_track_list(&self) -> bool {
        false
    }

    #[zbus(property)]
    fn identity(&self) -> &str {
        "Mặc Thanh"
    }

    #[zbus(property)]
    fn desktop_entry(&self) -> &str {
        "io.macthanh.Reader"
    }

    #[zbus(property)]
    fn supported_uri_schemes(&self) -> Vec<String> {
        vec!["file".to_string()]
    }

    #[zbus(property)]
    fn supported_mime_types(&self) -> Vec<String> {
        vec!["audio/mpeg".to_string(), "audio/wav".to_string()]
    }
}

struct MediaPlayer2Player {
    state: std::sync::Arc<std::sync::Mutex<MprisMetadata>>,
    cmd_tx: mpsc::UnboundedSender<MprisCommand>,
}

#[zbus::interface(name = "org.mpris.MediaPlayer2.Player")]
impl MediaPlayer2Player {
    fn next(&self) {
        let _ = self.cmd_tx.send(MprisCommand::Next);
    }

    fn previous(&self) {
        let _ = self.cmd_tx.send(MprisCommand::Previous);
    }

    fn pause(&self) {
        let _ = self.cmd_tx.send(MprisCommand::Pause);
    }

    fn play_pause(&self) {
        let _ = self.cmd_tx.send(MprisCommand::PlayPause);
    }

    fn stop(&self) {
        let _ = self.cmd_tx.send(MprisCommand::Stop);
    }

    fn play(&self) {
        let _ = self.cmd_tx.send(MprisCommand::Play);
    }

    #[zbus(property)]
    fn playback_status(&self) -> String {
        self.state
            .lock()
            .map(|s| s.playback_status.clone())
            .unwrap_or_else(|_| "Stopped".to_string())
    }

    #[zbus(property)]
    fn rate(&self) -> f64 {
        self.state.lock().map(|s| s.rate).unwrap_or(1.0)
    }

    #[zbus(property)]
    fn metadata(&self) -> HashMap<String, Value<'static>> {
        let snap = self.state.lock().map(|s| s.clone()).unwrap_or_default();
        let mut map = HashMap::new();
        if let Ok(path) = zbus::zvariant::ObjectPath::try_from("/org/mpris/MediaPlayer2/Track/1") {
            map.insert("mpris:trackid".to_string(), Value::from(path));
        }
        map.insert("xesam:title".to_string(), Value::from(snap.title));
        map.insert("xesam:artist".to_string(), Value::from(vec![snap.artist]));
        map.insert("xesam:album".to_string(), Value::from(snap.album));
        map
    }

    #[zbus(property)]
    fn volume(&self) -> f64 {
        1.0
    }

    #[zbus(property)]
    fn can_go_next(&self) -> bool {
        true
    }

    #[zbus(property)]
    fn can_go_previous(&self) -> bool {
        true
    }

    #[zbus(property)]
    fn can_play(&self) -> bool {
        true
    }

    #[zbus(property)]
    fn can_pause(&self) -> bool {
        true
    }

    #[zbus(property)]
    fn can_seek(&self) -> bool {
        false
    }

    #[zbus(property)]
    fn can_control(&self) -> bool {
        true
    }
}

#[derive(Clone)]
pub struct MprisHandle {
    update_tx: mpsc::UnboundedSender<MprisMetadata>,
}

impl MprisHandle {
    pub fn update(&self, meta: MprisMetadata) {
        let _ = self.update_tx.send(meta);
    }
}

pub fn spawn_mpris_service(
    rt: &tokio::runtime::Runtime,
) -> (MprisHandle, mpsc::UnboundedReceiver<MprisCommand>) {
    let (cmd_tx, cmd_rx) = mpsc::unbounded_channel();
    let (update_tx, mut update_rx) = mpsc::unbounded_channel::<MprisMetadata>();
    let state = std::sync::Arc::new(std::sync::Mutex::new(MprisMetadata::default()));
    let state_for_task = state.clone();

    rt.spawn(async move {
        let root = MediaPlayer2Root {
            cmd_tx: cmd_tx.clone(),
        };
        let player = MediaPlayer2Player {
            state: state_for_task.clone(),
            cmd_tx,
        };
        let Ok(conn) = zbus::connection::Builder::session()
            .and_then(|b| b.name("org.mpris.MediaPlayer2.MacThanh"))
            .and_then(|b| b.serve_at("/org/mpris/MediaPlayer2", root))
            .and_then(|b| b.serve_at("/org/mpris/MediaPlayer2", player))
            .map(|b| b.build())
        else {
            return;
        };
        let Ok(conn) = conn.await else {
            return;
        };

        let obj_server = conn.object_server();
        let Ok(iface_ref) = obj_server
            .interface::<_, MediaPlayer2Player>("/org/mpris/MediaPlayer2")
            .await
        else {
            return;
        };

        while let Some(meta) = update_rx.recv().await {
            if let Ok(mut guard) = state_for_task.lock() {
                *guard = meta;
            }
            let emitter = SignalEmitter::new(&conn, "/org/mpris/MediaPlayer2");
            if let Ok(emitter) = emitter {
                let iface = iface_ref.get().await;
                let _ = iface.playback_status_changed(&emitter).await;
                let _ = iface.metadata_changed(&emitter).await;
                let _ = iface.rate_changed(&emitter).await;
            } else {
                let _ = fdo::Error::Failed("signal error".to_string());
            }
        }
    });

    (MprisHandle { update_tx }, cmd_rx)
}
