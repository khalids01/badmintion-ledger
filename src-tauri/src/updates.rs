use serde::Serialize;
use serde_json::Value;
use std::time::Duration;

const MANIFEST: &str =
    "https://github.com/khalids01/badmintion-ledger/releases/latest/download/update.json";
const API: &str = "https://api.github.com/repos/khalids01/badmintion-ledger/releases/latest";
#[derive(Serialize)]
pub struct ReleaseCheck {
    platform: &'static str,
    arch: &'static str,
    release: Value,
}

fn validate_release(release: &Value) -> Result<(), String> {
    let version = release["tag_name"]
        .as_str()
        .ok_or("Invalid update version.")?;
    let numbers: Vec<_> = version
        .strip_prefix('v')
        .unwrap_or(version)
        .split('.')
        .collect();
    if numbers.len() != 3
        || numbers
            .iter()
            .any(|n| n.is_empty() || n.parse::<u32>().is_err())
    {
        return Err("Invalid update version.".into());
    }
    if !release["assets"].is_array()
        || release["draft"].as_bool() == Some(true)
        || release["prerelease"].as_bool() == Some(true)
    {
        return Err("The update is not ready yet.".into());
    }
    Ok(())
}
#[tauri::command]
pub async fn check_release() -> Result<ReleaseCheck, String> {
    // Fixed URLs: this command is not a general-purpose native HTTP proxy.
    // Explicit Mozilla roots work on Android without a JVM verifier/Kotlin
    // initialization path. TLS and hostname verification remain mandatory.
    let roots = rustls::RootCertStore::from_iter(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let tls = rustls::ClientConfig::builder()
        .with_root_certificates(roots)
        .with_no_client_auth();
    let client = reqwest::Client::builder()
        .tls_backend_preconfigured(tls)
        .user_agent(concat!("BadmintonLedger/", env!("CARGO_PKG_VERSION")))
        .https_only(true)
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            let host = attempt.url().host_str().unwrap_or("");
            if attempt.previous().len() >= 5
                || attempt.url().scheme() != "https"
                || !matches!(
                    host,
                    "github.com"
                        | "api.github.com"
                        | "release-assets.githubusercontent.com"
                        | "objects.githubusercontent.com"
                )
            {
                attempt.error("Untrusted update redirect")
            } else {
                attempt.follow()
            }
        }))
        .build()
        .map_err(|e| e.to_string())?;
    let mut error =
        "Could not reach the update server. Open Downloads to update manually.".to_string();
    for endpoint in [MANIFEST, API] {
        let result = async {
            let mut response = client.get(endpoint).header("Accept", "application/json").send().await.map_err(|e| e.to_string())?;
            if response.status().as_u16() == 403 || response.status().as_u16() == 429 {
                return Err("GitHub is limiting update checks on this network. Open Downloads or try again later.".to_string());
            }
            if !response.status().is_success() { return Err(format!("Update server returned HTTP {}. Open Downloads to update manually.", response.status().as_u16())); }
            let mut bytes = Vec::new();
            while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
                if bytes.len() + chunk.len() > 131072 { return Err("Update metadata is too large.".into()); }
                bytes.extend_from_slice(&chunk);
            }
            let release: Value = serde_json::from_slice(&bytes).map_err(|_| "Invalid update metadata.".to_string())?;
            validate_release(&release)?;
            Ok(release)
        }.await;
        match result {
            Ok(release) => {
                return Ok(ReleaseCheck {
                    platform: std::env::consts::OS,
                    arch: std::env::consts::ARCH,
                    release,
                });
            }
            Err(message) => error = message,
        }
    }
    Err(error)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "requires the published release and internet access"]
    fn live_release_metadata_uses_native_https() {
        let result = tauri::async_runtime::block_on(check_release()).expect("native update check");
        assert_eq!(result.platform, std::env::consts::OS);
        assert!(result.release["assets"].as_array().unwrap().len() >= 3);
    }
    #[test]
    fn validates_published_release_versions_without_treating_errors_as_current() {
        assert!(validate_release(&serde_json::json!({"tag_name":"v1.11.1","assets":[]})).is_ok());
        assert!(
            validate_release(&serde_json::json!({"message":"API rate limit exceeded"})).is_err()
        );
        assert!(validate_release(&serde_json::json!({"tag_name":"invalid","assets":[]})).is_err());
        assert!(
            validate_release(&serde_json::json!({"tag_name":"v1.11.1","draft":true,"assets":[]}))
                .is_err()
        );
    }
}
