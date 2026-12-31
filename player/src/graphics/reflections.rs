//! Safari on iPhone can lose the GPU device when switching to the deferred pass.
#[cfg(not(target_arch = "wasm32"))]
pub fn available() -> bool {
    true
}

#[cfg(any(target_arch = "wasm32", test))]
fn supported(platform: &str, agent: &str) -> bool {
    let iphone = platform == "iPhone" || agent.contains("(iPhone");
    !(iphone && agent.contains("Version/") && agent.contains("Safari/"))
}

#[cfg(target_arch = "wasm32")]
pub fn available() -> bool {
    let browser = web_sys::window()
        .expect("graphics settings need a browser window")
        .navigator();
    supported(
        &browser.platform().expect("read browser platform"),
        &browser.user_agent().expect("read browser user agent"),
    )
}

#[test]
fn restrict_only_iphone_safari() {
    assert!(!supported(
        "iPhone",
        "Mozilla/5.0 (iPhone) Version/27.3.1 Mobile/15E148 Safari/604.1"
    ));
    assert!(!supported(
        "iPhone",
        "Mozilla/5.0 (Macintosh) Version/27.3 Safari/605.1.15"
    ));
    assert!(supported(
        "iPhone",
        "Mozilla/5.0 (iPhone) CriOS/144.0 Mobile/15E148 Safari/604.1"
    ));
    assert!(supported(
        "MacIntel",
        "Mozilla/5.0 (Macintosh) Version/27.3 Safari/605.1.15"
    ));
    assert!(supported(
        "iPad",
        "Mozilla/5.0 (iPad) Version/27.3 Mobile/15E148 Safari/604.1"
    ));
    assert!(supported(
        "Linux",
        "Mozilla/5.0 (Android) Chrome/144.0 Mobile Safari/537.36"
    ));
}
