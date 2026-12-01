use anyhow::{ensure, Context, Result};
use serde::{Deserialize, Serialize};
use std::time::Duration;

const RELEASES: &str = "https://api.github.com/repos/oneder2/Vana/releases/latest";
const RELEASE_PAGE: &str = "https://github.com/oneder2/Vana/releases/tag/";

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    html_url: String,
    draft: bool,
    prerelease: bool,
}

#[derive(Serialize)]
pub struct ReleaseUpdate {
    latest_version: String,
    available: bool,
}

fn version_parts(version: &str) -> Result<[u64; 3]> {
    let parts = version
        .split('.')
        .map(|component| {
            ensure!(
                !component.is_empty()
                    && component.bytes().all(|byte| byte.is_ascii_digit())
                    && (component.len() == 1 || !component.starts_with('0')),
                "版本号无效"
            );
            Ok(component.parse::<u64>()?)
        })
        .collect::<Result<Vec<_>>>()?;
    parts.try_into().ok().context("版本号无效")
}

fn compare_release(release: Release, current: &str) -> Result<ReleaseUpdate> {
    ensure!(!release.draft && !release.prerelease, "发布版本尚未转正");
    let tag = release.tag_name;
    ensure!(
        release.html_url == format!("{RELEASE_PAGE}{tag}"),
        "发布来源无效"
    );
    let latest = tag.strip_prefix('v').context("发布标签无效")?;
    let available = version_parts(latest)? > version_parts(current)?;
    Ok(ReleaseUpdate {
        latest_version: latest.to_owned(),
        available,
    })
}

pub async fn check(current: &str) -> Result<ReleaseUpdate> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("Vana-Update-Check")
        .build()?;
    let mut response = client
        .get(RELEASES)
        .header(reqwest::header::ACCEPT, "application/vnd.github+json")
        .send()
        .await?
        .error_for_status()?;
    let mut metadata = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        ensure!(metadata.len() + chunk.len() <= 2_000_000, "发布信息过大");
        metadata.extend_from_slice(&chunk);
    }
    compare_release(serde_json::from_slice(&metadata)?, current)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release(tag: &str) -> Release {
        Release {
            tag_name: tag.to_owned(),
            html_url: format!("{RELEASE_PAGE}{tag}"),
            draft: false,
            prerelease: false,
        }
    }

    #[test]
    fn compares_stable_versions_numerically() {
        assert!(
            compare_release(release("v0.10.0"), "0.9.9")
                .unwrap()
                .available
        );
        assert!(
            !compare_release(release("v0.8.1"), "0.8.1")
                .unwrap()
                .available
        );
        assert!(
            !compare_release(release("v0.8.1"), "0.9.0")
                .unwrap()
                .available
        );
    }

    #[test]
    fn rejects_draft_preview_and_unrelated_releases() {
        let mut draft = release("v1.0.0");
        draft.draft = true;
        assert!(compare_release(draft, "0.8.1").is_err());
        let mut preview = release("v1.0.0");
        preview.prerelease = true;
        assert!(compare_release(preview, "0.8.1").is_err());
        assert!(compare_release(release("v1.0.0-rc.1"), "0.8.1").is_err());
        let mut other = release("v1.0.0");
        other.html_url = "https://example.com/v1.0.0".into();
        assert!(compare_release(other, "0.8.1").is_err());
    }
}
