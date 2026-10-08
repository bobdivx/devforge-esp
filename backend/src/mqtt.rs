//! Broker MQTT 3.1.1 minimal : TCP :1883 + WebSocket (sous-protocole `mqtt`).
//! Compatible ESP8266 (TCP) et ESP32 (WSS via MqttTunnel → GET /).

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use axum::extract::ws::{Message, WebSocket};
use futures_util::{SinkExt, StreamExt};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::mpsc::{self, UnboundedSender};
use tracing::{info, warn};

#[derive(Clone)]
struct Sub {
    client: u64,
    filter: String,
    tx: UnboundedSender<Vec<u8>>,
}

struct Hub {
    subs: Vec<Sub>,
    next_id: u64,
}

/// État partagé TCP + WebSocket.
#[derive(Clone)]
pub struct Broker {
    hub: Arc<Mutex<Hub>>,
    ingest: UnboundedSender<(String, Vec<u8>)>,
    clients: Arc<AtomicUsize>,
    up: Arc<AtomicBool>,
}

impl Broker {
    pub fn new(
        ingest: UnboundedSender<(String, Vec<u8>)>,
        clients: Arc<AtomicUsize>,
        up: Arc<AtomicBool>,
    ) -> Self {
        Self {
            hub: Arc::new(Mutex::new(Hub {
                subs: Vec::new(),
                next_id: 1,
            })),
            ingest,
            clients,
            up,
        }
    }

    pub fn spawn_tcp(&self, port: u16) {
        let broker = self.clone();
        tokio::spawn(async move {
            let listener = match TcpListener::bind(("0.0.0.0", port)).await {
                Ok(l) => l,
                Err(err) => {
                    warn!("broker MQTT TCP indisponible sur {port}: {err}");
                    broker.up.store(false, Ordering::Relaxed);
                    return;
                }
            };
            broker.up.store(true, Ordering::Relaxed);
            info!("broker MQTT TCP sur 0.0.0.0:{port}");
            loop {
                match listener.accept().await {
                    Ok((stream, _)) => {
                        let broker = broker.clone();
                        tokio::spawn(async move {
                            if let Err(err) = handle_tcp(stream, broker).await {
                                tracing::debug!("client MQTT TCP: {err}");
                            }
                        });
                    }
                    Err(err) => warn!("accept MQTT: {err}"),
                }
            }
        });
    }
}

pub fn encode_remaining(mut n: usize) -> Vec<u8> {
    let mut out = Vec::new();
    loop {
        let mut byte = (n % 128) as u8;
        n /= 128;
        if n > 0 {
            byte |= 0x80;
        }
        out.push(byte);
        if n == 0 {
            break;
        }
    }
    out
}

enum Len {
    NeedMore,
    Bad,
    Ready { rem: usize, header_end: usize },
}

fn decode_remaining(buf: &[u8]) -> Len {
    if buf.len() < 2 {
        return Len::NeedMore;
    }
    let mut multiplier = 1usize;
    let mut value = 0usize;
    let mut i = 1usize;
    for _ in 0..4 {
        if i >= buf.len() {
            return Len::NeedMore;
        }
        let byte = buf[i];
        i += 1;
        value += (byte & 0x7F) as usize * multiplier;
        if byte & 0x80 == 0 {
            return Len::Ready {
                rem: value,
                header_end: i,
            };
        }
        multiplier *= 128;
        if multiplier > 128 * 128 * 128 {
            return Len::Bad;
        }
    }
    Len::Bad
}

pub fn topic_matches(filter: &str, topic: &str) -> bool {
    let f: Vec<&str> = filter.split('/').collect();
    let t: Vec<&str> = topic.split('/').collect();
    let mut fi = 0;
    let mut ti = 0;
    while fi < f.len() {
        if f[fi] == "#" {
            return true;
        }
        if ti >= t.len() {
            return false;
        }
        if f[fi] != "+" && f[fi] != t[ti] {
            return false;
        }
        fi += 1;
        ti += 1;
    }
    ti == t.len()
}

pub fn publish_packet(topic: &str, payload: &[u8]) -> Vec<u8> {
    let mut body = Vec::new();
    let tb = topic.as_bytes();
    body.extend_from_slice(&(tb.len() as u16).to_be_bytes());
    body.extend_from_slice(tb);
    body.extend_from_slice(payload);
    let mut pkt = vec![0x30];
    pkt.extend(encode_remaining(body.len()));
    pkt.extend(body);
    pkt
}

fn read_str(buf: &[u8], i: usize) -> Option<(String, usize)> {
    if i + 2 > buf.len() {
        return None;
    }
    let len = u16::from_be_bytes([buf[i], buf[i + 1]]) as usize;
    let start = i + 2;
    let end = start + len;
    if end > buf.len() {
        return None;
    }
    let s = String::from_utf8_lossy(&buf[start..end]).to_string();
    Some((s, end))
}

/// Traite un flux d'octets MQTT ; renvoie false si le client doit se déconnecter.
fn feed_packets(
    buf: &mut Vec<u8>,
    broker: &Broker,
    tx: &UnboundedSender<Vec<u8>>,
    client_id: &mut u64,
    counted: &mut bool,
) -> bool {
    loop {
        let (rem, header_end) = match decode_remaining(buf) {
            Len::NeedMore => return true,
            Len::Bad => return false,
            Len::Ready { rem, header_end } => (rem, header_end),
        };
        let total = header_end + rem;
        if buf.len() < total {
            return true;
        }
        let packet: Vec<u8> = buf.drain(..total).collect();
        let kind = packet[0] >> 4;
        let body = &packet[header_end..];
        match kind {
            1 => {
                let _ = tx.send(vec![0x20, 0x02, 0x00, 0x00]);
                if !*counted {
                    *counted = true;
                    broker.clients.fetch_add(1, Ordering::Relaxed);
                    let mut hub = broker.hub.lock().unwrap_or_else(|e| e.into_inner());
                    *client_id = hub.next_id;
                    hub.next_id += 1;
                }
            }
            3 => {
                if let Some((topic, next)) = read_str(body, 0) {
                    let qos = (packet[0] & 0x06) >> 1;
                    let mut offset = next;
                    if qos > 0 {
                        if offset + 2 > body.len() {
                            continue;
                        }
                        let pid = [body[offset], body[offset + 1]];
                        offset += 2;
                        let _ = tx.send(vec![0x40, 0x02, pid[0], pid[1]]);
                    }
                    let payload = body.get(offset..).unwrap_or_default().to_vec();
                    let _ = broker.ingest.send((topic.clone(), payload.clone()));
                    let encoded = publish_packet(&topic, &payload);
                    let targets: Vec<_> = {
                        let hub = broker.hub.lock().unwrap_or_else(|e| e.into_inner());
                        hub.subs
                            .iter()
                            .filter(|s| topic_matches(&s.filter, &topic))
                            .map(|s| s.tx.clone())
                            .collect()
                    };
                    for target in targets {
                        let _ = target.send(encoded.clone());
                    }
                }
            }
            8 => {
                if body.len() >= 2 {
                    let pid = [body[0], body[1]];
                    let mut i = 2;
                    let mut codes = Vec::new();
                    let mut hub = broker.hub.lock().unwrap_or_else(|e| e.into_inner());
                    if *client_id == 0 {
                        *client_id = hub.next_id;
                        hub.next_id += 1;
                    }
                    while i < body.len() {
                        let Some((filter, next)) = read_str(body, i) else {
                            break;
                        };
                        i = next;
                        if i < body.len() {
                            i += 1;
                        }
                        hub.subs.push(Sub {
                            client: *client_id,
                            filter,
                            tx: tx.clone(),
                        });
                        codes.push(0u8);
                    }
                    let mut ack = vec![0x90];
                    let mut rest = vec![pid[0], pid[1]];
                    rest.extend(codes);
                    ack.extend(encode_remaining(rest.len()));
                    ack.extend(rest);
                    let _ = tx.send(ack);
                }
            }
            12 => {
                let _ = tx.send(vec![0xD0, 0x00]);
            }
            14 => return false,
            _ => {}
        }
    }
}

fn cleanup_client(broker: &Broker, client_id: u64, counted: bool) {
    if counted {
        broker.clients.fetch_sub(1, Ordering::Relaxed);
    }
    if client_id != 0 {
        let mut hub = broker.hub.lock().unwrap_or_else(|e| e.into_inner());
        hub.subs.retain(|s| s.client != client_id);
    }
}

async fn handle_tcp(stream: TcpStream, broker: Broker) -> std::io::Result<()> {
    stream.set_nodelay(true).ok();
    let (mut read, mut write) = stream.into_split();
    let (tx, mut rx) = mpsc::unbounded_channel::<Vec<u8>>();
    tokio::spawn(async move {
        while let Some(buf) = rx.recv().await {
            if write.write_all(&buf).await.is_err() {
                break;
            }
        }
    });

    let mut client_id = 0u64;
    let mut counted = false;
    let mut buf = Vec::new();
    let result = async {
        loop {
            let mut tmp = [0u8; 2048];
            let n = read.read(&mut tmp).await?;
            if n == 0 {
                break;
            }
            buf.extend_from_slice(&tmp[..n]);
            if buf.len() > 1_000_000 {
                break;
            }
            if !feed_packets(&mut buf, &broker, &tx, &mut client_id, &mut counted) {
                break;
            }
        }
        Ok(())
    }
    .await;

    cleanup_client(&broker, client_id, counted);
    result
}

/// Session MQTT over WebSocket (trames binaires = paquets MQTT).
pub async fn accept_websocket(socket: WebSocket, broker: Broker) {
    info!("client MQTT WebSocket connecté");
    let (mut sink, mut stream) = socket.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<Vec<u8>>();

    let writer = tokio::spawn(async move {
        while let Some(buf) = rx.recv().await {
            if sink.send(Message::Binary(buf.into())).await.is_err() {
                break;
            }
        }
    });

    let mut client_id = 0u64;
    let mut counted = false;
    let mut buf = Vec::new();

    while let Some(msg) = stream.next().await {
        let Ok(msg) = msg else { break };
        match msg {
            Message::Binary(data) => {
                buf.extend_from_slice(&data);
                if buf.len() > 1_000_000 {
                    break;
                }
                if !feed_packets(&mut buf, &broker, &tx, &mut client_id, &mut counted) {
                    break;
                }
            }
            Message::Ping(_) | Message::Pong(_) => {}
            Message::Close(_) | Message::Text(_) => break,
        }
    }

    cleanup_client(&broker, client_id, counted);
    drop(tx);
    let _ = writer.await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remaining_roundtrip() {
        for n in [0usize, 1, 127, 128, 16_384] {
            let enc = encode_remaining(n);
            let mut buf = vec![0x30];
            buf.extend(enc);
            match decode_remaining(&buf) {
                Len::Ready { rem, .. } => assert_eq!(rem, n),
                _ => panic!("decode {n}"),
            }
        }
    }

    #[test]
    fn filters() {
        assert!(topic_matches(
            "dfesp/device/+/telemetry",
            "dfesp/device/a/telemetry"
        ));
        assert!(!topic_matches(
            "dfesp/device/+/telemetry",
            "dfesp/device/a/b"
        ));
        assert!(topic_matches("dfesp/#", "dfesp/device/a/telemetry"));
        assert!(!topic_matches("dfesp/device/a", "dfesp/device/b"));
    }
}
