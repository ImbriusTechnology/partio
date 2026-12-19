//! Requests to vendors' web APIs (DigiKey, Mouser, element14) for part lookups and prices.
//!
//! The page builds each request with placeholders such as `{{secret:mouser_api_key}}`; Rust fills them in from
//! secure storage (secrets.rs) just before sending, so API keys never reach the web page. Only HTTPS requests to
//! the vendors' API hosts are allowed. Errors are reported without the request's address, which may hold a key.

use serde::{Deserialize, Serialize};
use std::time::Duration;

const ALLOWED_HOSTS: &[&str] = &["api.digikey.com", "api.mouser.com", "api.element14.com"];

#[derive(Deserialize)]
pub struct HttpRequest {
    method: String,
    url: String,
    #[serde(default)]
    headers: Vec<(String, String)>,
    body: Option<String>,
}

#[derive(Serialize)]
pub struct HttpResponse {
    status: u16,
    body: String,
}

/// Replace every `{{secret:name}}` with the stored key.
fn fill_secrets(s: &str) -> Result<String, String> {
    let mut out = String::new();
    let mut rest = s;
    while let Some(start) = rest.find("{{secret:") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 9..];
        let end = after.find("}}").ok_or("Bad secret placeholder")?;
        let name = &after[..end];
        let value = crate::secrets::secret_get(name)
            .ok_or_else(|| format!("No {name} saved. Add it in Settings → Vendor lookups."))?;
        out.push_str(&value);
        rest = &after[end + 2..];
    }
    out.push_str(rest);
    Ok(out)
}

/// The host of an https:// address, if it is one.
fn https_host(url: &str) -> Option<&str> {
    url.strip_prefix("https://")?.split(['/', '?', '#', ':']).next()
}

fn describe(e: reqwest::Error) -> String {
    if e.is_timeout() {
        "The vendor took too long to answer (30 seconds)".into()
    } else if e.is_connect() {
        "Couldn't reach the vendor. Are you online?".into()
    } else {
        e.without_url().to_string()
    }
}

/// Send one request to a vendor API and return its status and body.
#[tauri::command]
pub async fn http_request(req: HttpRequest) -> Result<HttpResponse, String> {
    let host = https_host(&req.url).unwrap_or("");
    if !ALLOWED_HOSTS.contains(&host) {
        return Err(format!("Requests to {host} aren't allowed"));
    }
    let method = match req.method.to_uppercase().as_str() {
        "GET" => reqwest::Method::GET,
        "POST" => reqwest::Method::POST,
        _ => return Err("Only GET and POST are used".into()),
    };
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .user_agent(concat!("Partio/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(describe)?;
    let mut rb = client.request(method, fill_secrets(&req.url)?);
    for (k, v) in &req.headers {
        rb = rb.header(k.as_str(), fill_secrets(v)?);
    }
    if let Some(b) = &req.body {
        rb = rb.body(fill_secrets(b)?);
    }
    let resp = rb.send().await.map_err(describe)?;
    let status = resp.status().as_u16();
    let body = resp.text().await.map_err(describe)?;
    Ok(HttpResponse { status, body })
}
