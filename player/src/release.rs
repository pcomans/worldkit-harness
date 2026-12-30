//! The published world as a Bevy asset source.
//!
//! `world://<sha256>.<kind>` is an immutable object. The reader fetches it, checks
//! its digest and keeps it on disk; everything else (sharing, unloading) is Bevy's.

use std::{
    path::{Path, PathBuf},
    sync::Mutex,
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
                })))
            }),
        );
    }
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
}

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
        let kept = self.cache.as_ref().map(|c| c.join(name));
        if let Some(bytes) = kept.as_ref().and_then(|k| std::fs::read(k).ok())
            && digest(&bytes).await? == name
        {
            // Its age is the time since it was last used.
            if let Some(file) = kept.and_then(|k| std::fs::File::options().append(true).open(k).ok()) {
                let _ = file.set_modified(std::time::SystemTime::now());
            }
            return Ok(VecReader::new(bytes));
        }
        let url = if path.starts_with("releases") {
            self.base.join(path)
        } else {
            self.base.join("objects").join(name)
        };
        let bytes = self.ask(url).await?;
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
        Ok(VecReader::new(bytes))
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

/// The two pictures of what is painted on one tile's streets.
#[derive(Clone, Debug, PartialEq, Deserialize)]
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
        if channel.version != 2 || manifest.version != 2 {
            return Err(format!(
                "this world is version {} and {}, and this player reads version 2",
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
                TileId::from_uri(&uri).ok_or_else(|| format!("{uri}: not a tile address"))?,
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

/// One page of the sparse index: seven levels of availability below its root.
#[derive(Asset, TypePath)]
pub struct Page {
    pub children: HashMap<TileId, String>,
    pub tiles: HashMap<TileId, Content>,
    pub streets: HashMap<TileId, StreetMap>,
}

impl Page {
    pub fn parse(root: TileId, bytes: &[u8]) -> Result<Self, Error> {
        #[derive(Deserialize)]
        struct Raw {
            subtree: String,
            #[serde(default)]
            tiles: HashMap<String, String>,
            #[serde(default)]
            children: HashMap<String, String>,
            streets: HashMap<String, StreetMap>,
        }
        let raw: Raw = serde_json::from_slice(bytes)?;
        let mut tiles: HashMap<_, _> = addressed(raw.tiles)?
            .into_iter()
            .map(|(id, e)| (id, Content::Glb(e)))
            .collect();
        if root.level == COARSEST {
            let subtree = base64::engine::general_purpose::STANDARD.decode(raw.subtree)?;
            for id in marked(root, &subtree, "tileAvailability", 0..=FINEST - root.level)? {
                tiles.entry(id).or_insert(Content::OpenWater);
            }
        }
        Ok(Self {
            children: addressed(raw.children)?,
            tiles,
            streets: addressed(raw.streets)?,
        })
    }
}

/// How many levels a subtree covers; the next ones begin below them.
#[cfg(not(target_arch = "wasm32"))]
pub const SUBTREE_LEVELS: u8 = 7;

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
    type Settings = Option<(u8, u32, u32)>;
    type Error = Error;

    async fn load(
        &self,
        reader: &mut dyn Reader,
        root: &Self::Settings,
        _: &mut LoadContext<'_>,
    ) -> Result<Page, Error> {
        let mut bytes = Vec::new();
        reader.read_to_end(&mut bytes).await?;
        let (level, x, y) = root.ok_or("an index page is loaded by its address")?;
        Page::parse(TileId { level, x, y }, &bytes)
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

    #[test]
    fn a_store_that_refuses_is_left_alone_and_a_missing_file_is_not_a_refusal() {
        let ask = |answer| {
            let reader = WorldReader {
                base: default(),
                cache: None,
                closed_until: Mutex::new(None),
            };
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
            y: 20,
        };
        let page = serde_json::json!({
            "subtree": base64::engine::general_purpose::STANDARD.encode(subtree(&bits)),
            "tiles": { "w/t/14/10/20.glb": "abc" },
            "streets": {},
        });
        let page = Page::parse(root, page.to_string().as_bytes()).unwrap();
        assert_eq!(page.tiles.get(&root), Some(&Content::Glb("abc".into())));
        assert_eq!(
            page.tiles.get(&TileId {
                level: 15,
                x: 21,
                y: 40
            }),
            Some(&Content::OpenWater)
        );
        assert_eq!(page.tiles.len(), 2);
    }

    #[test]
    fn a_world_from_before_worlds_brought_their_streets_is_refused() {
        let root = TileId { level: 21, x: 0, y: 0 };
        let page = Page::parse(root, br#"{ "subtree": "", "tiles": {} }"#).err().unwrap();
        assert!(page.to_string().contains("streets"), "{page}");
        let assets = serde_json::from_str::<Assets>(r#"{ "models": {}, "swatches": {} }"#)
            .err()
            .unwrap();
        assert!(assets.to_string().contains("streets"), "{assets}");
    }
}
