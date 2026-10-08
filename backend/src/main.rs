//! Broker MQTT lab + API santé minimale.
//! La source de vérité prod est Turso (scripts Node). SQLite n'est pas utilisé ici.

mod mqtt;

use std::sync::atomic::{AtomicBool, AtomicUsize};
use std::sync::Arc;

use axum::routing::get;
use axum::Json;
use axum::Router;
use tokio::net::TcpListener;
use tower_http::services::ServeDir;
use tracing::info;

#[derive(Clone)]
struct AppState {
    mqtt_clients: Arc<AtomicUsize>,
    mqtt_up: Arc<AtomicBool>,
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info".into()),
        )
        .init();

    let state = AppState {
        mqtt_clients: Arc::new(AtomicUsize::new(0)),
        mqtt_up: Arc::new(AtomicBool::new(false)),
    };

    let (ingest_tx, mut ingest_rx) =
        tokio::sync::mpsc::unbounded_channel::<(String, Vec<u8>)>();
    let mqtt_port = std::env::var("DFESP_MQTT_PORT")
        .ok()
        .or_else(|| std::env::var("VIGIE_MQTT_PORT").ok())
        .and_then(|s| s.parse().ok())
        .unwrap_or(1883u16);

    mqtt::spawn(
        mqtt_port,
        ingest_tx,
        state.mqtt_clients.clone(),
        state.mqtt_up.clone(),
    );

    tokio::spawn(async move {
        while let Some((topic, payload)) = ingest_rx.recv().await {
            let text = String::from_utf8_lossy(&payload);
            tracing::debug!(%topic, %text, "mqtt ingest (lab — Turso gère l'ingest Node)");
        }
    });

    let api_port = std::env::var("PORT")
        .ok()
        .or_else(|| std::env::var("DFESP_PORT").ok())
        .and_then(|s| s.parse().ok())
        .unwrap_or(8787u16);

    let static_dir = std::env::var("DFESP_STATIC")
        .or_else(|_| std::env::var("VIGIE_STATIC"))
        .unwrap_or_else(|_| "dist".into());

    let app_state = state.clone();
    let app = Router::new()
        .route(
            "/api/health",
            get(move || {
                let s = app_state.clone();
                async move {
                    Json(serde_json::json!({
                        "ok": true,
                        "service": "dfesp-lab",
                        "mqtt": s.mqtt_up.load(std::sync::atomic::Ordering::Relaxed),
                        "mqttClients": s.mqtt_clients.load(std::sync::atomic::Ordering::Relaxed),
                        "note": "Turso est la source de vérité ; ce binaire fournit MQTT lab + health.",
                    }))
                }
            }),
        )
        .fallback_service(ServeDir::new(static_dir).append_index_html_on_directories(true));

    let listener = TcpListener::bind(("0.0.0.0", api_port)).await?;
    info!("DevForgeESP lab API sur 0.0.0.0:{api_port} ; MQTT {mqtt_port}");
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}
