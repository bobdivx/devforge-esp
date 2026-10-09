//! Broker MQTT lab (TCP + WebSocket) + API santé minimale.
//! Source de vérité prod : Turso (scripts Node).

mod mqtt;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;

use axum::body::Body;
use axum::extract::ws::WebSocketUpgrade;
use axum::extract::{FromRequestParts, State};
use axum::http::{header, Request, StatusCode};
use axum::response::{IntoResponse, Redirect, Response};
use axum::routing::get;
use axum::{Json, Router};
use tokio::net::TcpListener;
use tower_http::services::ServeDir;
use tracing::info;

#[derive(Clone)]
struct AppState {
    broker: mqtt::Broker,
    mqtt_clients: Arc<AtomicUsize>,
    mqtt_up: Arc<AtomicBool>,
    static_dir: PathBuf,
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info".into()),
        )
        .init();

    let mqtt_clients = Arc::new(AtomicUsize::new(0));
    let mqtt_up = Arc::new(AtomicBool::new(false));
    let (ingest_tx, mut ingest_rx) =
        tokio::sync::mpsc::unbounded_channel::<(String, Vec<u8>)>();

    let broker = mqtt::Broker::new(ingest_tx, mqtt_clients.clone(), mqtt_up.clone());

    let mqtt_port = std::env::var("DFESP_MQTT_PORT")
        .ok()
        .or_else(|| std::env::var("VIGIE_MQTT_PORT").ok())
        .and_then(|s| s.parse().ok())
        .unwrap_or(1883u16);
    broker.spawn_tcp(mqtt_port);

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

    let static_dir = PathBuf::from(
        std::env::var("DFESP_STATIC")
            .or_else(|_| std::env::var("VIGIE_STATIC"))
            .unwrap_or_else(|_| "dist".into()),
    );

    let state = AppState {
        broker,
        mqtt_clients,
        mqtt_up,
        static_dir: static_dir.clone(),
    };

    let app = Router::new()
        .route("/api/health", get(health))
        // ESP32 MqttTunnel : GET / + Sec-WebSocket-Protocol: mqtt
        .route("/", get(mqtt_ws_or_index))
        .route("/mqtt", get(mqtt_ws))
        .fallback_service(
            ServeDir::new(static_dir)
                .append_index_html_on_directories(true)
                .not_found_service(get(flotte_fiche_fallback)),
        )
        .with_state(state);

    let listener = TcpListener::bind(("0.0.0.0", api_port)).await?;
    info!(
        "DevForgeESP lab API 0.0.0.0:{api_port} ; MQTT TCP {mqtt_port} ; MQTT WS / et /mqtt"
    );
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}

async fn health(State(app): State<AppState>) -> Json<serde_json::Value> {
    Json(serde_json::json!({
        "ok": true,
        "service": "dfesp-lab",
        "mqtt": app.mqtt_up.load(Ordering::Relaxed),
        "mqttClients": app.mqtt_clients.load(Ordering::Relaxed),
        "mqttWebsocket": true,
        "mqttWebsocketPaths": ["/", "/mqtt"],
        "note": "Turso est la source de vérité. MQTT : TCP 1883 + WebSocket (sous-protocole mqtt).",
    }))
}

async fn mqtt_ws(ws: WebSocketUpgrade, State(app): State<AppState>) -> Response {
    ws.protocols(["mqtt", "mqttv3.1", "mqttv3.1.1"])
        .on_upgrade(move |socket| mqtt::accept_websocket(socket, app.broker.clone()))
        .into_response()
}

async fn mqtt_ws_or_index(State(app): State<AppState>, req: Request<Body>) -> Response {
    let (mut parts, _body) = req.into_parts();
    let wants_ws = parts
        .headers
        .get(header::UPGRADE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.eq_ignore_ascii_case("websocket"));

    if wants_ws {
        match WebSocketUpgrade::from_request_parts(&mut parts, &app).await {
            Ok(ws) => {
                return ws
                    .protocols(["mqtt", "mqttv3.1", "mqttv3.1.1"])
                    .on_upgrade(move |socket| {
                        mqtt::accept_websocket(socket, app.broker.clone())
                    })
                    .into_response();
            }
            Err(err) => return err.into_response(),
        }
    }

    let index = app.static_dir.join("index.html");
    match tokio::fs::read(&index).await {
        Ok(bytes) => (
            StatusCode::OK,
            [(header::CONTENT_TYPE, "text/html; charset=utf-8")],
            bytes,
        )
            .into_response(),
        Err(_) => Redirect::temporary("/accueil/").into_response(),
    }
}

/// Les ids d'appareils ne sont pas connus au build. Astro reste statique ;
/// /flotte/:id sert le même HTML que /flotte/fiche/.
async fn flotte_fiche_fallback(req: Request<Body>) -> Response {
    let path = req.uri().path();
    let parts: Vec<&str> = path
        .trim_matches('/')
        .split('/')
        .filter(|s| !s.is_empty())
        .collect();
    let reserved = ["flash", "composants", "nouveau", "fiche"];
    let device = parts.len() == 2 && parts[0] == "flotte" && !reserved.contains(&parts[1]);
    if !device {
        return StatusCode::NOT_FOUND.into_response();
    }
    let static_dir = PathBuf::from(
        std::env::var("DFESP_STATIC")
            .or_else(|_| std::env::var("VIGIE_STATIC"))
            .unwrap_or_else(|_| "dist".into()),
    );
    let file = static_dir.join("flotte/fiche/index.html");
    match tokio::fs::read(&file).await {
        Ok(bytes) => (
            StatusCode::OK,
            [(header::CONTENT_TYPE, "text/html; charset=utf-8")],
            bytes,
        )
            .into_response(),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}
