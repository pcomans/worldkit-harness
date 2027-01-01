//! The published world as a Bevy asset source.
//!
//! `world://<sha256>.<kind>` is an immutable object. The reader fetches it, checks
//! its digest and keeps it on disk (the store has it deflated); everything else (sharing, unloading) is Bevy's.
//! `world://<sha256>/<first byte>-<bytes>.<kind>` is a part of one: small tiles share a file.

use std::{
    collections::VecDeque,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};

use base64::Engine;
use bevy::{
    asset::{
        AssetLoader, LoadContext,
        io::{AssetReader, AssetReaderError, AssetSourceBuilder, PathStream, Reader, VecReader},
    },
    platform::{collections::HashMap, time::Instant},
    prelude::*,
};
use serde::Deserialize;
#[cfg(not(target_arch = "wasm32"))]
use sha2::{Digest, Sha256};

use crate::{
    geo::{COARSEST, FINEST, TileId},
    options::Place,
};

pub type Error = Box<dyn std::error::Error + Send + Sync>;

/// Of the channel and the release (tools/lib/world-host.mjs). No other is read.
pub const VERSION: u32 = 4;

/// Registers `world://` for a channel URL or a build's folder. Add before `DefaultPlugins`.
pub struct WorldSourcePlugin {
    pub world: String,
}

impl Plugin for WorldSourcePlugin {
    fn build(&self, app: &mut App) {
        #[cfg(not(target_arch = "wasm32"))]
        if !self.world.starts_with("https://") {
            let build = PathBuf::from(&self.world);
            app.register_asset_source(
                "world",
                AssetSourceBuilder::new(move || {
                    Box::new(crate::mips::Prepared::world(Box::new(
                        crate::folder::FolderReader::new(
                            &build,
                            concat!(env!("CARGO_MANIFEST_DIR"), "/../assets").as_ref(),
                        ),
                    )))
                }),
            );
            return;
        }
        if let Some(cache) = cache_dir().filter(|c| c.exists()) {
            std::thread::spawn(move || {
                if let Err(e) = prune(&cache, CACHE_BYTES) {
                    warn!("the world cache could not be tidied: {e}");
                }
            });
        }
        let base = self
            .world
            .trim_start_matches("https://")
            .trim_end_matches("/channels/v1.json")
            .to_owned();
        app.register_asset_source(
            "world",
            AssetSourceBuilder::new(move || {
                Box::new(crate::mips::Prepared::world(Box::new(WorldReader {
                    base: base.clone().into(),
                    cache: cache_dir(),
                    closed_until: Mutex::new(None),
                    shared: default(),
                })))
            }),
        );
    }
}

/// Where the store has an object, as `objectAt` in tools/lib/world-host.mjs puts it there.
fn object_at(name: &str) -> PathBuf {
    Path::new("objects").join(format!("{name}.deflate"))
}

fn cache_dir() -> Option<PathBuf> {
    // The browser's own HTTP cache does this job on the web.
    (!cfg!(target_arch = "wasm32")).then(|| {
        std::env::home_dir()
            .unwrap_or_default()
            .join("Library/Caches/worldkit/objects")
    })
}

/// The most the kept objects may take on disk.
const CACHE_BYTES: u64 = 4 << 30;

/// Lets go of the objects unused the longest until the rest fit in `limit`.
fn prune(cache: &Path, limit: u64) -> std::io::Result<()> {
    let mut files = Vec::new();
    for entry in std::fs::read_dir(cache)? {
        let entry = entry?;
        let about = entry.metadata()?;
        if about.is_file() {
            files.push((about.modified()?, about.len(), entry.path()));
        }
    }
    let mut total: u64 = files.iter().map(|f| f.1).sum();
    files.sort();
    for (_, size, path) in files {
        if total <= limit {
            break;
        }
        std::fs::remove_file(path)?;
        total -= size;
    }
    Ok(())
}

struct WorldReader {
    base: PathBuf,
    cache: Option<PathBuf>,
    /// The store turned us away: nothing is asked of it before this moment.
    closed_until: Mutex<Option<Instant>>,
    /// The files whose parts were asked for lately, the last one first.
    shared: Mutex<VecDeque<(String, Arc<SharedFile>)>>,
}

/// Those who ask for its parts at the same time wait for one fetch, and hear of one failure.
type SharedFile = async_lock::OnceCell<Result<Vec<u8>, AssetReaderError>>;

/// So much of the shared files stays in memory for the parts asked for next. A shared file is 2 MB at most; one tile with its pictures can be more.
const SHARED_BYTES: usize = 16 << 20;

/// How long to stay away from a store that refuses us without saying for how long.
const STAY_AWAY: Duration = Duration::from_secs(60);

/// The same where the refusal cannot be told from a connection that stays down.
#[cfg(target_arch = "wasm32")]
const UNREADABLE: Duration = Duration::from_secs(30);

/// A busy or unreachable store is asked again after these waits, each twice as long as the one before.
const FIRST_WAIT: Duration = Duration::from_millis(500);
const LAST_WAIT: Duration = Duration::from_secs(4);

/// Refused for asking too much, not for asking for something that is not there.
fn turned_away(status: u16) -> bool {
    matches!(status, 403 | 429)
}

pub fn failed(what: String) -> AssetReaderError {
    AssetReaderError::Io(std::io::Error::other(what).into())
}

impl WorldReader {
    async fn ask(&self, path: PathBuf) -> Result<Vec<u8>, AssetReaderError> {
        self.may_ask()?;
        self.fetch(path).await
    }

    fn may_ask(&self) -> Result<(), AssetReaderError> {
        match *self.closed_until.lock().unwrap() {
            Some(until) if Instant::now() < until => Err(failed("the store refuses requests for now".into())),
            _ => Ok(()),
        }
    }

    fn stay_away(&self, why: impl std::fmt::Display, wait: Duration) {
        let mut closed = self.closed_until.lock().unwrap();
        let until = Instant::now() + wait;
        if closed.is_none_or(|c| c < Instant::now()) {
            warn!("the store refused a request ({why}); asking nothing for {wait:?}");
        }
        *closed = Some(closed.map_or(until, |c| c.max(until)));
    }

    /// The browser's own fetch shares one HTTP/2 connection between requests.
    #[cfg(target_arch = "wasm32")]
    async fn fetch(&self, path: PathBuf) -> Result<Vec<u8>, AssetReaderError> {
        let mut wait = FIRST_WAIT;
        loop {
            let answer = async {
                let mut bytes = Vec::new();
                let mut reader = bevy::asset::io::web::WebAssetReader::Https.read(&path).await?;
                reader.read_to_end(&mut bytes).await?;
                Ok(bytes)
            }
            .await;
            match &answer {
                Err(AssetReaderError::HttpError(status)) if turned_away(*status) => self.stay_away(*status, STAY_AWAY),
                Err(AssetReaderError::Io(_) | AssetReaderError::HttpError(500..)) if wait <= LAST_WAIT => {
                    sleep(wait).await;
                    wait *= 2;
                    self.may_ask()?;
                    continue;
                }
                // A refusal without CORS headers reaches a page as a failed connection, its status hidden.
                Err(AssetReaderError::Io(_)) => self.stay_away("no readable answer", UNREADABLE),
                _ => {}
            }
            return answer;
        }
    }

    /// Bevy's native reader speaks HTTP/1.1 and keeps three connections. Tiles are many and
    /// small, so they share one HTTP/2 connection here instead.
    #[cfg(not(target_arch = "wasm32"))]
    async fn fetch(&self, path: PathBuf) -> Result<Vec<u8>, AssetReaderError> {
        let url = format!(
            "https://{}",
            path.to_str()
                .ok_or_else(|| failed("the world's address is not text".into()))?
        );
        self.get(url).await
    }

    #[cfg(not(target_arch = "wasm32"))]
    async fn get(&self, url: String) -> Result<Vec<u8>, AssetReaderError> {
        use std::sync::LazyLock;
        static NET: LazyLock<(tokio::runtime::Runtime, reqwest::Client)> = LazyLock::new(|| {
            let runtime = tokio::runtime::Builder::new_multi_thread()
                .worker_threads(1)
                .enable_all()
                .build();
            let client = reqwest::Client::builder()
                .connect_timeout(Duration::from_secs(10))
                .read_timeout(Duration::from_secs(20))
                .build();
            (
                runtime.expect("the network thread starts"),
                client.expect("the network client starts"),
            )
        });
        let task = NET.0.spawn(async move {
            let mut wait = FIRST_WAIT;
            loop {
                let answer = async {
                    let answer = NET.1.get(&url).send().await?;
                    let status = answer.status().as_u16();
                    if turned_away(status) {
                        let said = answer.headers().get(reqwest::header::RETRY_AFTER);
                        let said = said.and_then(|s| s.to_str().ok()?.parse().ok());
                        return Ok(Err((
                            status,
                            said.map_or(STAY_AWAY, |s: u64| Duration::from_secs(s.min(3600))),
                        )));
                    }
                    answer.error_for_status()?.bytes().await.map(Ok)
                }
                .await;
                // Any other answer is final.
                let passing = |e: &reqwest::Error| !e.is_builder() && e.status().is_none_or(|s| s.is_server_error());
                match answer {
                    Err(e) if passing(&e) && wait <= LAST_WAIT => {
                        warn!("{e}; trying again in {wait:?}");
                        tokio::time::sleep(wait).await;
                        wait *= 2;
                    }
                    answer => return answer,
                }
            }
        });
        match task.await {
            Ok(Ok(Ok(bytes))) => Ok(bytes.into()),
            Ok(Ok(Err((status, wait)))) => {
                self.stay_away(status, wait);
                Err(AssetReaderError::HttpError(status))
            }
            Ok(Err(e)) => Err(match e.status() {
                Some(status) => AssetReaderError::HttpError(status.as_u16()),
                None => failed(e.to_string()),
            }),
            Err(e) => Err(failed(e.to_string())),
        }
    }

    /// An immutable object, from the disk or the store.
    async fn whole(&self, path: &Path, name: &str) -> Result<Vec<u8>, AssetReaderError> {
        let kept = self.cache.as_ref().map(|c| c.join(name));
        if let Some(bytes) = kept.as_ref().and_then(|k| std::fs::read(k).ok())
            && digest(&bytes).await? == name
        {
            // Its age is the time since it was last used.
            if let Some(file) = kept.and_then(|k| std::fs::File::options().append(true).open(k).ok()) {
                let _ = file.set_modified(std::time::SystemTime::now());
            }
            return Ok(bytes);
        }
        let bytes = if path.starts_with("releases") {
            self.ask(self.base.join(path)).await?
        } else {
            inflate(self.ask(self.base.join(object_at(name))).await?).await?
        };
        if digest(&bytes).await? != name {
            return Err(failed(format!(
                "world object {name}: its bytes do not match its digest"
            )));
        }
        if let Some(kept) = &kept {
            // Two loads of one object may run at once.
            static PART: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
            let part = kept.with_extension(format!(
                "{}-{}.part",
                std::process::id(),
                PART.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
            ));
            std::fs::create_dir_all(kept.parent().unwrap())?;
            std::fs::write(&part, &bytes)?;
            std::fs::rename(&part, kept)?;
        }
        Ok(bytes)
    }

    async fn part(&self, file: &str, at: usize, size: usize) -> Result<Vec<u8>, AssetReaderError> {
        let shared = {
            let mut lately = self.shared.lock().unwrap();
            let known = lately.iter().position(|(name, _)| name == file);
            let known = known.and_then(|i| lately.remove(i));
            let known = known.unwrap_or_else(|| (file.to_owned(), default()));
            lately.push_front(known.clone());
            known.1
        };
        let bytes = shared.get_or_init(|| self.whole(file.as_ref(), file)).await;
        let mut room = SHARED_BYTES;
        self.shared.lock().unwrap().retain(|(_, file)| match file.get() {
            None => true,
            Some(Err(_)) => false,
            Some(Ok(bytes)) => {
                let fits = bytes.len() <= room;
                room = room.saturating_sub(bytes.len());
                fits
            }
        });
        let bytes = bytes.as_ref().map_err(Clone::clone)?;
        let part = bytes.get(at..at.saturating_add(size)).map(<[u8]>::to_vec);
        part.ok_or_else(|| failed(format!("world object {file} has no {size} bytes at {at}")))
    }
}

/// The file, first byte and length that `<file>/<first byte>-<bytes>.<kind>` names.
fn part(path: &Path) -> Option<(&str, usize, usize)> {
    let (at, size) = path.file_stem()?.to_str()?.split_once('-')?;
    let file = path.parent()?.to_str().filter(|file| !file.is_empty())?;
    Some((file, at.parse().ok()?, size.parse().ok()?))
}

fn kept_channel(objects: &Path, url: &str) -> PathBuf {
    objects.with_file_name("channels").join(url.replace('/', "_"))
}

/// The release the channel named has opened: from now on it is the one to fall back to.
pub fn opened(channel: &str) -> std::io::Result<()> {
    let Some(objects) = cache_dir() else { return Ok(()) };
    let kept = kept_channel(&objects, channel.trim_start_matches("https://"));
    match std::fs::rename(kept.with_extension("next"), kept) {
        // It was the kept answer itself that opened.
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        done => done,
    }
}

#[cfg(not(target_arch = "wasm32"))]
async fn digest(bytes: &[u8]) -> Result<String, AssetReaderError> {
    Ok(hex(&Sha256::digest(bytes)))
}

#[cfg(not(target_arch = "wasm32"))]
async fn inflate(bytes: Vec<u8>) -> Result<Vec<u8>, AssetReaderError> {
    let mut whole = Vec::new();
    std::io::Read::read_to_end(&mut flate2::read::DeflateDecoder::new(&bytes[..]), &mut whole)?;
    Ok(whole)
}

/// The browser does this itself, faster than a program in it.
#[cfg(target_arch = "wasm32")]
async fn inflate(bytes: Vec<u8>) -> Result<Vec<u8>, AssetReaderError> {
    use wasm_bindgen::{JsCast, prelude::*};
    // web-sys has it, but only for programs built with its unstable parts.
    #[wasm_bindgen]
    extern "C" {
        type DecompressionStream;
        #[wasm_bindgen(constructor, catch)]
        fn new(format: &str) -> Result<DecompressionStream, JsValue>;
    }
    let whole = async {
        let parts = js_sys::Array::of1(&js_sys::Uint8Array::from(&bytes[..]));
        drop(bytes);
        let packed = web_sys::Blob::new_with_u8_array_sequence(&parts)?.stream();
        let whole = packed.pipe_through(DecompressionStream::new("deflate-raw")?.unchecked_ref());
        let whole = web_sys::Response::new_with_opt_readable_stream(Some(&whole))?;
        wasm_bindgen_futures::JsFuture::from(whole.array_buffer()?).await
    };
    let whole = whole.await.map_err(|e: JsValue| failed(format!("inflate: {e:?}")))?;
    Ok(js_sys::Uint8Array::new(&whole).to_vec())
}

#[cfg(target_arch = "wasm32")]
async fn sleep(wait: Duration) {
    let over = js_sys::Promise::new(&mut |done, _| {
        web_sys::window()
            .unwrap()
            .set_timeout_with_callback_and_timeout_and_arguments_0(&done, wait.as_millis() as i32)
            .unwrap();
    });
    wasm_bindgen_futures::JsFuture::from(over).await.unwrap();
}

/// The browser does this away from the one thread that also draws.
#[cfg(target_arch = "wasm32")]
async fn digest(bytes: &[u8]) -> Result<String, AssetReaderError> {
    let promise = web_sys::window()
        .and_then(|w| w.crypto().ok())
        .and_then(|c| c.subtle().digest_with_str_and_u8_array("SHA-256", bytes).ok())
        .ok_or_else(|| failed("the browser cannot check digests: the page needs https".into()))?;
    let answer = wasm_bindgen_futures::JsFuture::from(promise)
        .await
        .map_err(|e| failed(format!("digest: {e:?}")))?;
    Ok(hex(&js_sys::Uint8Array::new(&answer).to_vec()))
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// A channel names the newest release. While the store cannot say which that is, the one it
/// named last still opens, from the objects kept with it.
fn or_last_seen(answer: Result<Vec<u8>, AssetReaderError>, kept: &Path) -> Result<Vec<u8>, AssetReaderError> {
    match answer {
        Ok(bytes) => {
            std::fs::create_dir_all(kept.parent().unwrap())?;
            let part = kept.with_extension(format!("{}.part", std::process::id()));
            std::fs::write(&part, &bytes)?;
            // It replaces the last one only when its release has opened.
            std::fs::rename(&part, kept.with_extension("next"))?;
            Ok(bytes)
        }
        // The store works and has no such channel: an old answer would hide that.
        Err(AssetReaderError::HttpError(status)) if !turned_away(status) && status < 500 => {
            Err(AssetReaderError::HttpError(status))
        }
        Err(e) => {
            let bytes = std::fs::read(kept).map_err(|_| e.clone())?;
            warn!("the store cannot be asked for the newest world ({e}); opening the one seen last");
            Ok(bytes)
        }
    }
}

impl AssetReader for WorldReader {
    async fn read<'a>(&'a self, path: &'a Path) -> Result<impl Reader + 'a, AssetReaderError> {
        let name = path.file_stem().and_then(|s| s.to_str()).unwrap_or_default();
        if path.starts_with("channels") {
            let url = self.base.join(path);
            let kept = self.cache.as_ref().map(|c| kept_channel(c, &url.to_string_lossy()));
            let answer = self.ask(url).await;
            return Ok(VecReader::new(match kept {
                Some(kept) => or_last_seen(answer, &kept)?,
                None => answer?,
            }));
        }
        Ok(VecReader::new(match part(path) {
            Some((file, at, size)) => self.part(file, at, size).await?,
            None => self.whole(path, name).await?,
        }))
    }

    async fn read_meta<'a>(&'a self, path: &'a Path) -> Result<impl Reader + 'a, AssetReaderError> {
        Err::<VecReader, _>(AssetReaderError::NotFound(path.to_owned()))
    }

    async fn read_directory<'a>(&'a self, path: &'a Path) -> Result<Box<PathStream>, AssetReaderError> {
        Err(AssetReaderError::NotFound(path.to_owned()))
    }

    async fn is_directory<'a>(&'a self, _: &'a Path) -> Result<bool, AssetReaderError> {
        Ok(false)
    }
}

impl Release {
    /// Where the world itself says to begin, dropped in from just above.
    pub fn start(&self) -> Place {
        let start = &self.starts[0];
        Place {
            lonlat: start.lonlat,
            height: Some(start.height + 1.0),
            heading_deg: start.heading_deg,
            pitch_deg: 0.0,
        }
    }
}

/// A place the world can be entered at.
#[derive(Clone, Debug)]
pub struct Start {
    pub lonlat: bevy::math::DVec2,
    pub height: f32,
    pub heading_deg: f32,
}

/// A textured material: how much ground its square covers, and its maps.
#[derive(Clone, Deserialize)]
pub struct Swatch {
    pub tile_m: f32,
    #[serde(flatten)]
    pub maps: Maps,
    /// The same without their largest level. A published world has them, a build's folder does not.
    small: Option<Maps>,
}

#[derive(Clone, Deserialize)]
pub struct Maps {
    pub basecolor: String,
    pub normal: String,
    pub roughness: String,
}

/// Takes the small maps, which are all a phone has room for.
fn shrink(swatches: &mut HashMap<String, Swatch>) -> Result<(), Error> {
    for (name, swatch) in swatches {
        swatch.maps = swatch
            .small
            .take()
            .ok_or_else(|| format!("this world has no small maps of {name}, which a phone needs"))?;
    }
    Ok(())
}

/// One pinned release: everything needed to find a tile and dress it.
#[derive(Asset, TypePath)]
pub struct Release {
    pub id: String,
    pub water_level: Option<f32>,
    pub starts: Vec<Start>,
    pub roots: HashMap<TileId, String>,
    pub swatches: HashMap<String, Swatch>,
    pub model_hashes: HashMap<String, String>,
    pub library: serde_json::Value,
    pub streets: StreetLists,
}

/// The models, materials and street lists a release names.
#[derive(Deserialize)]
struct Assets {
    models: HashMap<String, String>,
    swatches: HashMap<String, Swatch>,
    streets: StreetLists,
}

/// What stands on the world's streets: the files that list it, where there are any.
#[derive(Clone, Default, Deserialize)]
pub struct StreetLists {
    #[serde(default)]
    pub models: HashMap<String, String>,
    pub objects: Option<String>,
    pub rocks: Option<String>,
}

/// The pictures of what is painted on one tile's streets.
#[derive(Clone, Debug, PartialEq)]
pub struct StreetMap {
    pub paint: String,
    pub direction: String,
    pub detail: String,
}

#[derive(Default, TypePath)]
pub struct ReleaseLoader;

impl AssetLoader for ReleaseLoader {
    type Asset = Release;
    type Settings = ();
    type Error = Error;

    async fn load(&self, reader: &mut dyn Reader, _: &(), ctx: &mut LoadContext<'_>) -> Result<Release, Error> {
        #[derive(Deserialize)]
        struct Channel {
            version: u32,
            release: String,
        }
        #[derive(Deserialize)]
        struct Manifest {
            version: u32,
            tileset: String,
            library: String,
            assets: String,
            roots: HashMap<String, String>,
        }
        #[derive(Deserialize)]
        struct World {
            format_version: u32,
            water_level_m: Option<f32>,
            starts_lat: Vec<f64>,
            starts_lon: Vec<f64>,
            starts_height_m: Vec<f32>,
            starts_heading_deg: Vec<f32>,
        }

        let mut bytes = Vec::new();
        reader.read_to_end(&mut bytes).await?;
        let channel: Channel = serde_json::from_slice(&bytes)?;
        let manifest: Manifest = serde_json::from_slice(
            &ctx.read_asset_bytes(format!("world://releases/{}.json", channel.release))
                .await?,
        )?;
        if channel.version != VERSION || manifest.version != VERSION {
            return Err(format!(
                "this world is version {} and {}, and this player reads version {VERSION}",
                channel.version, manifest.version
            )
            .into());
        }
        let tileset: serde_json::Value =
            serde_json::from_slice(&ctx.read_asset_bytes(object(&manifest.tileset, "json")).await?)?;
        let world: World = serde_json::from_value(tileset["metadata"]["properties"].clone())?;
        if world.format_version != 13 {
            return Err(format!(
                "the world is format {}: this player reads format 13",
                world.format_version
            )
            .into());
        }
        let mut assets: Assets =
            serde_json::from_slice(&ctx.read_asset_bytes(object(&manifest.assets, "json")).await?)?;
        if crate::touch::fingers() {
            shrink(&mut assets.swatches)?;
        }
        let library: serde_json::Value =
            serde_json::from_slice(&ctx.read_asset_bytes(object(&manifest.library, "json")).await?)?;
        if library["format"] != "world-harness/object-library" || library["version"] != 3 {
            return Err(format!(
                "unsupported object library {}, expected world-harness/object-library version 3",
                library["version"]
            )
            .into());
        }
        let starts: Vec<_> = (0..world.starts_lat.len())
            .map(|i| Start {
                lonlat: (world.starts_lon[i], world.starts_lat[i]).into(),
                height: world.starts_height_m[i],
                heading_deg: world.starts_heading_deg[i],
            })
            .collect();
        if starts.is_empty() {
            return Err("the world has no start".into());
        }
        Ok(Release {
            id: channel.release,
            water_level: world.water_level_m,
            starts,
            roots: addressed(manifest.roots)?,
            swatches: assets.swatches,
            model_hashes: assets.models,
            library,
            streets: assets.streets,
        })
    }

    fn extensions(&self) -> &[&str] {
        &["channel.json", "json"]
    }
}

pub fn object(hash: &str, kind: &str) -> String {
    format!("world://{hash}.{kind}")
}

/// The same object, for the opening street: in a browser it goes ahead of all that can wait (mips.rs).
pub fn ahead(object: &str) -> String {
    object.replacen("://", "://ahead/", 1)
}

/// The same object, for the simplest version of a building: in a browser it comes right after the opening
/// street, so that something stands while the closer version waits its turn (mips.rs).
pub fn simplest(object: &str) -> String {
    object.replacen("://", "://simplest/", 1)
}

fn addressed<T>(by_uri: HashMap<String, T>) -> Result<HashMap<TileId, T>, Error> {
    by_uri
        .into_iter()
        .map(|(uri, v)| {
            Ok((
                TileId::from_uri(&uri).ok_or_else(|| format!("{uri}: not an address in the world's tree"))?,
                v,
            ))
        })
        .collect()
}

#[derive(Clone, Debug, PartialEq)]
pub enum Content {
    Glb(String),
    /// Built, with nothing but flat water: drawn without a file.
    OpenWater,
}

/// One page of the sparse index: the pages below it, or the tiles of one or more coarsest tiles beside each other.
#[derive(Asset, TypePath)]
pub struct Page {
    pub children: HashMap<TileId, String>,
    pub tiles: HashMap<TileId, Content>,
    pub streets: HashMap<TileId, StreetMap>,
}

impl Page {
    pub fn parse(bytes: &[u8]) -> Result<Self, Error> {
        /// One of `files`, or a part of it: `[file]` or `[file, first byte, bytes]`.
        type Place = Vec<usize>;
        #[derive(Deserialize)]
        struct Raw {
            subtrees: HashMap<String, String>,
            files: Vec<String>,
            tiles: HashMap<String, Place>,
            streets: HashMap<String, Map>,
            children: HashMap<String, String>,
        }
        #[derive(Deserialize)]
        struct Map {
            paint: Place,
            direction: Place,
            detail: Place,
        }
        let raw: Raw = serde_json::from_slice(bytes)?;
        let name = |place: Place| {
            let file = place.first().and_then(|file| raw.files.get(*file));
            match (file, place.as_slice()) {
                (Some(file), [_]) => Ok(file.clone()),
                (Some(file), [_, at, size]) => Ok(format!("{file}/{at}-{size}")),
                _ => Err(format!("an index page has no file at {place:?}")),
            }
        };
        let mut tiles = HashMap::default();
        for (id, place) in addressed(raw.tiles)? {
            tiles.insert(id, Content::Glb(name(place)?));
        }
        let mut streets = HashMap::default();
        for (id, map) in addressed(raw.streets)? {
            let map = StreetMap {
                paint: name(map.paint)?,
                direction: name(map.direction)?,
                detail: name(map.detail)?,
            };
            streets.insert(id, map);
        }
        for (root, subtree) in addressed(raw.subtrees)? {
            if root.level == COARSEST {
                let subtree = base64::engine::general_purpose::STANDARD.decode(subtree)?;
                for id in marked(root, &subtree, "tileAvailability", 0..=FINEST - root.level)? {
                    tiles.entry(id).or_insert(Content::OpenWater);
                }
            }
        }
        Ok(Self {
            children: addressed(raw.children)?,
            tiles,
            streets,
        })
    }

    /// The page to read after this one, which is `own`'s, on the way to that of a tile, and its file.
    pub fn next(&self, own: TileId, tile: TileId) -> Option<(TileId, &String)> {
        let mut below = (own.level + 1..=COARSEST.min(tile.level)).map(|level| tile.ancestor(level));
        below.find_map(|id| Some((id, self.children.get(&id)?)))
    }
}

/// The addresses a 3D Tiles 1.1 subtree marks in one of its lists, this many levels below its root.
pub fn marked(
    root: TileId,
    subtree: &[u8],
    list: &str,
    depths: std::ops::RangeInclusive<u8>,
) -> Result<Vec<TileId>, Error> {
    let u64_at = |o: usize| {
        subtree
            .get(o..o + 8)
            .map(|b| u64::from_le_bytes(b.try_into().unwrap()) as usize)
    };
    let (Some(b"subt"), Some(json_len)) = (subtree.get(..4), u64_at(8)) else {
        return Err("not a subtree file".into());
    };
    let json: serde_json::Value =
        serde_json::from_slice(subtree.get(24..24 + json_len).ok_or("subtree is cut short")?)?;
    // Of contents there may be several, each with a list; ours have one.
    let marks = match &json[list] {
        serde_json::Value::Array(lists) => lists.first().unwrap_or(&serde_json::Value::Null),
        marks => marks,
    };
    let bits = match marks["bitstream"].as_u64() {
        Some(i) => {
            let view = &json["bufferViews"][i as usize];
            let field = |k: &str| {
                view[k]
                    .as_u64()
                    .map(|v| v as usize)
                    .ok_or("subtree buffer view is incomplete")
            };
            let from = 24 + json_len + field("byteOffset")?;
            Some(
                subtree
                    .get(from..from + field("byteLength")?)
                    .ok_or("subtree is cut short")?,
            )
        }
        None if marks["constant"] == 1 => None,
        None if marks["constant"] == 0 => return Ok(vec![]),
        None => return Err(format!("subtree has no {list}").into()),
    };
    let mut out = Vec::new();
    let mut first = 0usize;
    for depth in depths {
        for morton in 0..1usize << (2 * depth) {
            let bit = first + morton;
            let byte = match bits {
                Some(bits) => *bits
                    .get(bit / 8)
                    .ok_or_else(|| format!("subtree's {list} is cut short"))?,
                None => 0xff,
            };
            if byte >> (bit % 8) & 1 == 1 {
                let pick =
                    |shift: u32| (0..depth as u32).fold(0, |v, i| v | ((morton as u32 >> (2 * i + shift)) & 1) << i);
                out.push(TileId {
                    level: root.level + depth,
                    x: (root.x << depth) + pick(0),
                    y: (root.y << depth) + pick(1),
                });
            }
        }
        first += 1 << (2 * depth);
    }
    Ok(out)
}

#[derive(Default, TypePath)]
pub struct PageLoader;

impl AssetLoader for PageLoader {
    type Asset = Page;
    type Settings = ();
    type Error = Error;

    async fn load(&self, reader: &mut dyn Reader, _: &(), _: &mut LoadContext<'_>) -> Result<Page, Error> {
        let mut bytes = Vec::new();
        reader.read_to_end(&mut bytes).await?;
        Page::parse(&bytes)
    }

    fn extensions(&self) -> &[&str] {
        &["page"]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_phone_takes_the_small_maps_and_says_which_are_missing() {
        let maps = |kind: &str| format!(r#""basecolor": "b{kind}", "normal": "n{kind}", "roughness": "r{kind}""#);
        let read = |small: String| -> HashMap<String, Swatch> {
            serde_json::from_str(&format!(r#"{{"brick": {{"tile_m": 2.0, {}{small}}}}}"#, maps(""))).unwrap()
        };
        let mut swatches = read(format!(r#", "small": {{{}}}"#, maps("-small")));
        assert_eq!(swatches["brick"].maps.basecolor, "b");
        shrink(&mut swatches).unwrap();
        let Maps {
            basecolor,
            normal,
            roughness,
        } = &swatches["brick"].maps;
        assert_eq!([basecolor, normal, roughness], ["b-small", "n-small", "r-small"]);
        assert!(
            shrink(&mut read(String::new()))
                .unwrap_err()
                .to_string()
                .contains("brick")
        );
    }

    #[test]
    fn the_cache_forgets_what_was_used_longest_ago() {
        let dir = std::env::temp_dir().join(format!("worldkit-cache-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for (name, age) in [("old", 300), ("new", 10), ("older", 900)] {
            let file = std::fs::File::create(dir.join(name)).unwrap();
            file.set_len(100).unwrap();
            file.set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(age))
                .unwrap();
        }
        prune(&dir, 150).unwrap();
        let left: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(left, ["new"]);
    }

    /// A store on this machine that gives every request the same answer.
    fn store(answer: &'static str) -> String {
        use std::io::{Read, Write};
        let door = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/object", door.local_addr().unwrap());
        std::thread::spawn(move || {
            for guest in door.incoming() {
                let mut guest = guest.unwrap();
                let _ = guest.read(&mut [0; 2048]);
                let _ = guest.write_all(answer.as_bytes());
            }
        });
        url
    }

    fn reader(cache: Option<PathBuf>) -> WorldReader {
        WorldReader {
            base: default(),
            cache,
            closed_until: Mutex::new(None),
            shared: default(),
        }
    }

    /// What a loader gets for this name.
    fn read(reader: &WorldReader, name: &str) -> Result<Vec<u8>, AssetReaderError> {
        bevy::tasks::block_on(async {
            let mut bytes = Vec::new();
            let path = Path::new(name.trim_start_matches("world://"));
            let mut file = reader.read(path).await?;
            file.read_to_end(&mut bytes).await?;
            Ok(bytes)
        })
    }

    #[test]
    fn every_tile_and_street_map_the_publisher_bundled_is_found_from_the_release() {
        #[derive(Deserialize)]
        struct Hosted {
            release: String,
            /// Where the store has one of the files.
            address: String,
            files: HashMap<String, String>,
            tiles: HashMap<String, String>,
            streets: HashMap<String, HashMap<String, String>>,
            water: Vec<String>,
        }
        let hosted: Hosted = serde_json::from_str(include_str!("../../tests/fixtures/hosted-world.json")).unwrap();
        let cache = std::env::temp_dir().join(format!("worldkit-hosted-test-{}", std::process::id()));
        std::fs::create_dir_all(&cache).unwrap();
        for (name, bytes) in &hosted.files {
            let bytes = base64::engine::general_purpose::STANDARD.decode(bytes).unwrap();
            std::fs::write(cache.join(name), bytes).unwrap();
        }
        let name = Path::new(&hosted.address).file_stem().unwrap().to_str().unwrap();
        assert!(hosted.files.contains_key(name));
        assert_eq!(object_at(name), Path::new(&hosted.address));
        let reader = reader(Some(cache.clone()));
        let text = |name: &str| String::from_utf8(read(&reader, name).unwrap()).unwrap();

        let release: serde_json::Value =
            serde_json::from_str(&text(&format!("releases/{}.json", hosted.release))).unwrap();
        assert_eq!(release["version"], VERSION);
        let roots: HashMap<String, String> = serde_json::from_value(release["roots"].clone()).unwrap();
        let roots = addressed(roots).unwrap();
        let page_of = |id: TileId| {
            let root = id.root();
            let mut at = (root, roots[&root].clone());
            loop {
                let page = Page::parse(text(&object(&at.1, "page")).as_bytes()).unwrap();
                match page.next(at.0, id.ancestor(COARSEST)) {
                    Some((next, file)) => at = (next, file.clone()),
                    None => break page,
                }
            }
        };
        for (path, expected) in &hosted.tiles {
            let id = TileId::from_uri(path).unwrap();
            let page = page_of(id);
            let Content::Glb(file) = &page.tiles[&id] else {
                panic!("{path} has a file");
            };
            assert_eq!(&text(&object(file, "tile")), expected);
            match hosted.streets.get(path) {
                None => assert!(!page.streets.contains_key(&id)),
                Some(expected) => {
                    let map = &page.streets[&id];
                    for (kind, file) in [
                        ("paint", &map.paint),
                        ("direction", &map.direction),
                        ("detail", &map.detail),
                    ] {
                        assert_eq!(text(&object(file, kind)), expected[kind]);
                    }
                }
            }
        }
        assert_eq!(
            (hosted.tiles.len(), hosted.streets.len(), hosted.water.len()),
            (6, 1, 1)
        );
        for path in &hosted.water {
            let id = TileId::from_uri(path).unwrap();
            assert_eq!(page_of(id).tiles[&id], Content::OpenWater);
        }
        std::fs::remove_dir_all(&cache).unwrap();
    }

    #[test]
    fn a_file_comes_out_as_it_was_before_the_store_had_it_deflated() {
        // `deflateRawSync("one tile, another tile, another tile")` in Node, as the publisher writes it.
        let packed = base64::engine::general_purpose::STANDARD
            .decode("y89LVSjJzEnVUUjMyy/JSC3CwgMA")
            .unwrap();
        let whole = bevy::tasks::block_on(inflate(packed.clone())).unwrap();
        assert_eq!(whole, b"one tile, another tile, another tile");
        assert!(bevy::tasks::block_on(inflate(packed[..packed.len() / 2].to_vec())).is_err());
    }

    #[test]
    fn a_shared_file_is_read_once_and_one_that_failed_again() {
        let cache = std::env::temp_dir().join(format!("worldkit-shared-test-{}", std::process::id()));
        std::fs::create_dir_all(&cache).unwrap();
        let reader = reader(Some(cache.clone()));
        // Only the disk is asked.
        *reader.closed_until.lock().unwrap() = Some(Instant::now() + Duration::from_secs(3600));
        let keep = |bytes: &[u8]| {
            let name = hex(&Sha256::digest(bytes));
            std::fs::write(cache.join(&name), bytes).unwrap();
            name
        };
        let name = keep(b"one tile, another");
        let (first, second) = (format!("{name}/0-8.tile"), format!("{name}/10-7.tile"));
        std::fs::rename(cache.join(&name), cache.join("away")).unwrap();
        assert!(read(&reader, &first).is_err(), "the disk does not have it");
        std::fs::rename(cache.join("away"), cache.join(&name)).unwrap();
        assert_eq!(read(&reader, &first).unwrap(), b"one tile");
        std::fs::remove_file(cache.join(&name)).unwrap();
        assert_eq!(read(&reader, &second).unwrap(), b"another");
        let problem = read(&reader, &format!("{name}/10-8.tile")).unwrap_err().to_string();
        assert!(problem.contains("no 8 bytes at 10"), "{problem}");

        // Others take its place in memory, and no more than there is room for.
        for i in 0..20 {
            read(&reader, &format!("{}/0-1.tile", keep(&vec![i; SHARED_BYTES / 8]))).unwrap();
        }
        assert_eq!(reader.shared.lock().unwrap().len(), 8);
        assert!(read(&reader, &first).is_err());
        std::fs::remove_dir_all(&cache).unwrap();
    }

    #[test]
    fn a_store_that_refuses_is_left_alone_and_a_missing_file_is_not_a_refusal() {
        let ask = |answer| {
            let reader = reader(None);
            assert!(reader.may_ask().is_ok());
            assert!(bevy::tasks::block_on(reader.get(store(answer))).is_err());
            let left = reader.closed_until.lock().unwrap().map(|c| c - Instant::now());
            (reader.may_ask().is_ok(), left.map(|l| l.as_secs_f32().round()))
        };
        let end = "Content-Length: 0\r\nConnection: close\r\n\r\n";
        let answer = |head: &str| &*format!("HTTP/1.1 {head}\r\n{end}").leak();
        assert_eq!(ask(answer("403 Forbidden\r\nRetry-After: 300")), (false, Some(300.0)));
        assert_eq!(ask(answer("429 Too Many Requests")), (false, Some(60.0)));
        assert_eq!(ask(answer("404 Not Found")), (true, None));
    }

    #[test]
    fn the_last_seen_channel_opens_only_while_the_store_cannot_answer() {
        let dir = std::env::temp_dir().join(format!("worldkit-channel-test-{}", std::process::id()));
        let kept = dir.join("v1.json");
        let mut seen = vec![or_last_seen(Err(failed("offline".into())), &kept).ok()];
        for answer in [
            Ok(b"new".to_vec()),
            Err(failed("offline".into())),
            Err(AssetReaderError::HttpError(403)),
            Err(AssetReaderError::HttpError(503)),
            Err(AssetReaderError::HttpError(404)),
        ] {
            seen.push(or_last_seen(answer, &kept).ok());
            if seen.len() == 2 {
                assert!(!kept.exists(), "kept before its release opened");
                std::fs::rename(kept.with_extension("next"), &kept).unwrap();
            }
        }
        std::fs::remove_dir_all(&dir).unwrap();
        let new = Some(b"new".to_vec());
        assert_eq!(seen, [None, new.clone(), new.clone(), new.clone(), new, None]);
    }

    fn subtree(bits: &[u8]) -> Vec<u8> {
        let mut json = format!(
            r#"{{"tileAvailability":{{"bitstream":0}},"bufferViews":[{{"byteOffset":0,"byteLength":{}}}]}}"#,
            bits.len()
        );
        while !json.len().is_multiple_of(8) {
            json.push(' ');
        }
        let mut out = b"subt\x01\0\0\0".to_vec();
        out.extend((json.len() as u64).to_le_bytes());
        out.extend((bits.len() as u64).to_le_bytes());
        out.extend(json.as_bytes());
        out.extend(bits);
        out
    }

    #[test]
    fn a_tile_without_a_file_is_open_water_and_an_absent_one_is_unknown() {
        // The root and its south-east child (Morton 1).
        let mut bits = [0u8; 48];
        bits[0] = 0b101;
        let root = TileId {
            level: 14,
            x: 10,
            y: 9020,
        };
        let page = serde_json::json!({
            "subtrees": { "w/s/14/10/9020.subtree": base64::engine::general_purpose::STANDARD.encode(subtree(&bits)) },
            "files": ["abc"],
            "tiles": { "w/t/14/10/9020.glb": [0] },
            "streets": {},
            "children": {},
        });
        let page = Page::parse(page.to_string().as_bytes()).unwrap();
        assert_eq!(page.tiles.get(&root), Some(&Content::Glb("abc".into())));
        assert_eq!(
            page.tiles.get(&TileId {
                level: 15,
                x: 21,
                y: 18040
            }),
            Some(&Content::OpenWater)
        );
        assert_eq!(page.tiles.len(), 2);
    }

    #[test]
    fn a_tile_at_no_file_of_its_page_is_a_fault() {
        for place in ["[1]", "[]", "[0, 5]", "[0, 5, 6, 7]"] {
            let page = format!(
                r#"{{ "subtrees": {{}}, "files": ["abc"], "tiles": {{ "w/t/14/1/9002.glb": {place} }}, "streets": {{}}, "children": {{}} }}"#
            );
            let problem = Page::parse(page.as_bytes()).err().unwrap().to_string();
            assert!(problem.contains("no file at"), "{problem}");
        }
    }

    #[test]
    fn a_world_from_before_worlds_brought_their_streets_is_refused() {
        let page = Page::parse(br#"{ "subtrees": {}, "files": [], "tiles": {}, "children": {} }"#);
        let page = page.err().unwrap();
        assert!(page.to_string().contains("streets"), "{page}");
        let assets = serde_json::from_str::<Assets>(r#"{ "models": {}, "swatches": {} }"#)
            .err()
            .unwrap();
        assert!(assets.to_string().contains("streets"), "{assets}");
    }
}
