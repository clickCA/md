//! md-server — static hosting for the web/PWA build, plus `/api/health`.
//!
//! Deliberately NOT a sync backend: md syncs through ordinary git remotes
//! (see `core/vault-core`), and the product boundary forbids a proprietary
//! cloud service (`docs/PRODUCT_REQUIREMENTS.md`). This binary exists so
//! the web build can be self-hosted exactly like the Cloudflare Worker
//! deployment (`platforms/web/worker`), from one Rust binary.
//!
//! Env: `MD_WEB_DIST` (default `platforms/web/dist-web`),
//! `MD_SERVER_ADDR` (default `127.0.0.1:8080`).

use axum::{Json, Router, routing::get};
use serde_json::{Value, json};
use std::path::PathBuf;
use tower_http::services::{ServeDir, ServeFile};

async fn health() -> Json<Value> {
    Json(json!({
        "status": "ok",
        "service": "md-server",
        "version": env!("CARGO_PKG_VERSION"),
        "sync": "git (client-side; see core/vault-core)",
    }))
}

async fn api_not_found() -> (axum::http::StatusCode, Json<Value>) {
    (
        axum::http::StatusCode::NOT_FOUND,
        Json(
            json!({ "ok": false, "error": { "code": "not-found", "message": "unknown api route" } }),
        ),
    )
}

pub fn router(web_dist: PathBuf) -> Router {
    // SPA fallback: unknown paths serve index.html (client-side routing),
    // while real files under dist are served directly. Unknown /api/*
    // paths get a JSON 404, not the HTML shell.
    let index = web_dist.join("index.html");
    let static_files = ServeDir::new(&web_dist).fallback(ServeFile::new(index));
    Router::new()
        .route("/api/health", get(health))
        .route("/api/{*rest}", get(api_not_found))
        .fallback_service(static_files)
}

#[tokio::main]
async fn main() {
    let web_dist = std::env::var("MD_WEB_DIST")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("platforms/web/dist-web"));
    let addr = std::env::var("MD_SERVER_ADDR").unwrap_or_else(|_| "127.0.0.1:8080".to_string());
    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .expect("bind md-server");
    eprintln!(
        "md-server listening on {addr}, serving {}",
        web_dist.display()
    );
    axum::serve(listener, router(web_dist))
        .await
        .expect("md-server exited");
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::{Request, StatusCode};
    use tower::ServiceExt;

    #[tokio::test]
    async fn health_endpoint_shape() {
        let app = router(PathBuf::from("/nonexistent-dist-for-test"));
        let response = app
            .oneshot(
                Request::builder()
                    .uri("/api/health")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let body: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(body["status"], "ok");
        assert_eq!(body["service"], "md-server");
    }

    #[tokio::test]
    async fn unknown_api_paths_get_json_404_not_the_spa_shell() {
        let app = router(PathBuf::from("/nonexistent-dist-for-test"));
        let response = app
            .oneshot(
                Request::builder()
                    .uri("/api/nope")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let body: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(body["error"]["code"], "not-found");
    }
}
