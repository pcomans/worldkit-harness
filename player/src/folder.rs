//! A world straight from the folder a build wrote, in the shape of a published one.
//!
//! A published world names its files by digest and carries an index of them. A build names them
//! by place. This reader answers for the channel, the release, the asset list and the index pages,
//! made up from the folder as they are asked for, and hands out every other file as it is.

use std::path::{Path, PathBuf};

use base64::Engine;
use bevy::asset::io::{AssetReader, AssetReaderError, PathStream, Reader, VecReader};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

use crate::{
    geo::{COARSEST, FINEST, TileId},
    release::{Error, VERSION, failed, hex, marked},
    street::{DETAIL, DIRECTION, PAINT},
};

/// How many levels a subtree covers; the next ones begin below them.
const SUBTREE_LEVELS: u8 = 7;

pub struct FolderReader {
    /// `tiles/` of the build's output.
    tiles: PathBuf,
    /// Where the build’s models and material textures are.
    assets: PathBuf,
    /// Where its painted streets are, if it has any (tools/paint-streets.mjs).
    streets: PathBuf,
}

impl FolderReader {
    /// `installed` holds the models and textures of a build that did not bring its own.
    pub fn new(build: &Path, installed: &Path) -> Self {
        let own = build.join("assets");
        Self {
            tiles: build.join("tiles"),
            streets: own.join("streets"),
            assets: if own.join("textures").is_dir() {
                own
            } else {
                installed.into()
            },
        }
    }

    fn answer(&self, path: &str) -> Result<Vec<u8>, Error> {
        let (name, kind) = path.rsplit_once('.').ok_or("a world file has a kind")?;
        let made = |value: Value| Ok(serde_json::to_vec(&value)?);
        match (path, name.split_once('/')) {
            ("channels/v1.json", _) => made(json!({ "version": VERSION, "release": "folder" })),
            ("releases/folder.json", _) => made(json!({
                "version": VERSION,
                "tileset": "tiles/tileset",
                "library": "tiles/library",
                "assets": "assets",
                "roots": self.roots()?,
            })),
            ("assets.json", _) => made(self.assets()?),
            (_, Some(("tiles", at))) if kind == "page" => made(self.page(at)?),
            (_, Some(("tiles", at))) => {
                read(
                    &self
                        .tiles
                        .join(at)
                        .with_extension(if kind == "tile" { "glb" } else { kind }),
                )
            }
            // Published maps are compressed for the graphics card. A build has the pictures they are made from.
            (_, Some(("assets", at))) if kind == crate::texture::MAP => {
                let png = self.assets.join(format!("{at}.png"));
                crate::mips::picture(
                    &read(&png)?,
                    if at.ends_with("/basecolor") {
                        crate::mips::Form::Colour
                    } else {
                        crate::mips::Form::Plain
                    },
                )
                .map_err(|e| format!("{}: {e}", png.display()).into())
            }
            (_, Some(("streets", at))) if kind == PAINT => read(&self.streets.join(format!("{at}.webp"))),
            (_, Some(("streets", at))) if kind == DETAIL => read(&self.streets.join(format!("{at}.detail.png"))),
            (_, Some(("streets", at))) if kind == DIRECTION => read(&self.streets.join(format!("{at}.dir.png"))),
            (_, Some(("streets", at))) if kind == "json" => read(&self.streets.join(format!("{at}.json"))),
            (_, Some(("assets", at))) => read(&self.assets.join(format!("{at}.{kind}"))),
            _ => Err(format!("a world has no {path}").into()),
        }
    }

    /// The first index page of each tree in the world, as its tileset lists them.
    fn roots(&self) -> Result<Value, Error> {
        let tileset: Value = serde_json::from_slice(&read(&self.tiles.join("tileset.json"))?)?;
        let trees = tileset["root"]["children"]
            .as_array()
            .ok_or("tileset.json has no trees")?;
        let mut roots = Map::new();
        for tree in trees {
            let pages = tree["implicitTiling"]["subtrees"]["uri"].as_str();
            let at = pages
                .and_then(|uri| uri.strip_suffix("/{level}/{x}/{y}.subtree"))
                .ok_or("tileset.json: a tree does not say where its pages are")?;
            roots.insert(format!("{at}/0/0/0.subtree"), format!("tiles/{at}/0/0/0").into());
        }
        Ok(roots.into())
    }

    /// The materials there are, and the models the world was built with.
    fn assets(&self) -> Result<Value, Error> {
        let mut swatches = Map::new();
        let folder = self.assets.join("textures/swatches");
        for entry in std::fs::read_dir(&folder).map_err(|e| self.missing(&folder, e))? {
            let entry = entry?;
            if !entry.path().is_dir() {
                continue;
            }
            for file in ["texture.json", "basecolor.png", "normal.png", "roughness.png"] {
                let path = entry.path().join(file);
                std::fs::metadata(&path).map_err(|e| self.missing(&path, e))?;
            }
            let id = entry
                .file_name()
                .into_string()
                .map_err(|_| "a material's name is not text")?;
            let about: Value = serde_json::from_slice(&read(&entry.path().join("texture.json"))?)?;
            let map = |kind: &str| format!("assets/textures/swatches/{id}/{kind}");
            let swatch = json!({
                "tile_m": about["tile_m"],
                "basecolor": map("basecolor"), "normal": map("normal"), "roughness": map("roughness"),
            });
            swatches.insert(id.clone(), swatch);
        }
        let mut streamed = Map::new();
        let library: Value = serde_json::from_slice(&read(&self.tiles.join("library.json"))?)?;
        for (dir, model) in models(&library) {
            let (Some(file), Some(digest)) = (model["file"].as_str(), model["sha256"].as_str()) else {
                return Err("library.json: a model has no file or digest".into());
            };
            if file
                .split('/')
                .any(|s| s.is_empty() || s == ".." || s == "." || s.contains('\\'))
            {
                return Err(format!("library.json: invalid model path {file}").into());
            }
            let path = self.assets.join(dir).join(file);
            let bytes = std::fs::read(&path).map_err(|e| self.missing(&path, e))?;
            if hex(&Sha256::digest(&bytes)) != digest {
                return Err(format!("{} is not the model this world was built with", path.display()).into());
            }
            let name = file.strip_suffix(".glb").ok_or("library.json: a model is a .glb")?;
            streamed.insert(format!("{dir}/{file}"), json!(format!("assets/{dir}/{name}")));
        }
        let mut streets = Map::new();
        let cars = self.assets.join("models/cars");
        if cars.try_exists()? {
            let mut models = Map::new();
            for entry in std::fs::read_dir(cars)? {
                let file = entry?.file_name().into_string().map_err(|_| "invalid car filename")?;
                if let Some(stem) = file.strip_suffix(".glb") {
                    models.insert(file.clone(), format!("assets/models/cars/{stem}").into());
                }
            }
            streets.insert("models".into(), models.into());
        }
        for list in ["objects", "rocks"] {
            if self.streets.join(format!("{list}.json")).exists() {
                streets.insert(list.into(), format!("streets/{list}").into());
            }
        }
        Ok(json!({ "swatches": swatches, "models": streamed, "streets": streets }))
    }

    fn missing(&self, path: &Path, e: std::io::Error) -> String {
        format!(
            "{}: {e}. `node tools/world-assets.mjs install` fetches the models and textures",
            path.display()
        )
    }

    /// The index page at `w/s/<level>/<x>/<y>`: what its subtree file says is there.
    fn page(&self, at: &str) -> Result<Value, Error> {
        let bytes = read(&self.tiles.join(at).with_extension("subtree"))?;
        let root = TileId::from_uri(&format!("{at}.subtree")).ok_or_else(|| format!("{at}: not an index address"))?;
        let (mut tiles, mut children, mut streets) = (Map::new(), Map::new(), Map::new());
        let mut files = Vec::new();
        if root.level < COARSEST {
            for id in marked(
                root,
                &bytes,
                "childSubtreeAvailability",
                SUBTREE_LEVELS..=SUBTREE_LEVELS,
            )? {
                let at = id.uri('s');
                children.insert(format!("{at}.subtree"), format!("tiles/{at}").into());
            }
        } else {
            for id in marked(root, &bytes, "contentAvailability", 0..=FINEST - root.level)? {
                let at = id.uri('t');
                tiles.insert(format!("{at}.glb"), json!([files.len()]));
                files.push(format!("tiles/{at}"));
                let map = format!("{}_{}_{}", id.level, id.x, id.y);
                if self.streets.join(format!("{map}.webp")).exists() {
                    files.push(format!("streets/{map}"));
                    let map = json!([files.len() - 1]);
                    streets.insert(
                        format!("{at}.glb"),
                        json!({ "paint": map, "direction": map, "detail": map }),
                    );
                }
            }
        }
        let subtree = base64::engine::general_purpose::STANDARD.encode(bytes);
        let subtrees = json!({ format!("{at}.subtree"): subtree });
        Ok(json!({ "subtrees": subtrees, "files": files, "tiles": tiles, "children": children, "streets": streets }))
    }
}

fn read(path: &Path) -> Result<Vec<u8>, Error> {
    std::fs::read(path).map_err(|e| format!("{}: {e}", path.display()).into())
}

/// Every streamed model in the library, however deep it lists them.
fn models(library: &Value) -> Vec<(&'static str, &Value)> {
    match library {
        Value::Object(fields) => fields
            .iter()
            .flat_map(|(name, value)| match value {
                Value::Array(list) if name == "models" => list.iter().map(|m| ("trees", m)).collect(),
                Value::Array(list) if name == "lods" => list.iter().map(|m| ("models/structures", m)).collect(),
                _ => models(value),
            })
            .collect(),
        Value::Array(list) => list.iter().flat_map(models).collect(),
        _ => vec![],
    }
}

impl AssetReader for FolderReader {
    async fn read<'a>(&'a self, path: &'a Path) -> Result<impl Reader + 'a, AssetReaderError> {
        let name = path
            .to_str()
            .ok_or_else(|| failed("a world file's name is not text".into()))?;
        self.answer(name).map(VecReader::new).map_err(|e| failed(e.to_string()))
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::release::{Content, Page};

    /// A subtree file that marks these places, each `(levels below the root, Morton number)`.
    fn subtree(tiles: &[(u32, usize)], contents: &[(u32, usize)], children: &[usize]) -> Vec<u8> {
        let mut bin = Vec::new();
        let mut views = Vec::new();
        let mut list = |bits: usize, marks: Vec<usize>| {
            let mut bytes = vec![0u8; bits.div_ceil(64) * 8];
            marks.iter().for_each(|m| bytes[m / 8] |= 1 << (m % 8));
            views.push(json!({ "buffer": 0, "byteOffset": bin.len(), "byteLength": bytes.len() }));
            bin.extend(bytes);
            json!({ "bitstream": views.len() - 1 })
        };
        let first = |depth: u32| (4usize.pow(depth) - 1) / 3;
        let at = |marks: &[(u32, usize)]| marks.iter().map(|(depth, morton)| first(*depth) + morton).collect();
        let mut json = json!({
            "tileAvailability": list(first(7), at(tiles)),
            "contentAvailability": [list(first(7), at(contents))],
            "childSubtreeAvailability": list(4usize.pow(7), children.to_vec()),
        });
        json["bufferViews"] = views.into();
        let mut text = json.to_string();
        text.push_str(&" ".repeat(text.len().next_multiple_of(8) - text.len()));
        let word = |n: usize| (n as u64).to_le_bytes();
        [
            b"subt\x01\0\0\0",
            &word(text.len())[..],
            &word(bin.len()),
            text.as_bytes(),
            &bin,
        ]
        .concat()
    }

    /// A build's output in a folder of its own, gone when the test is.
    struct Build(PathBuf);

    impl Build {
        fn new(name: &str) -> Self {
            Self(std::env::temp_dir().join(format!("worldkit-folder-{name}-{}", std::process::id())))
        }

        fn put(&self, path: &str, bytes: impl AsRef<[u8]>) {
            let path = self.0.join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, bytes).unwrap();
        }

        fn reader(&self) -> FolderReader {
            FolderReader::new(&self.0, &self.0.join("installed"))
        }
    }

    impl Drop for Build {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn json_of(reader: &FolderReader, path: &str) -> Value {
        serde_json::from_slice(&reader.answer(path).unwrap()).unwrap()
    }

    #[test]
    fn the_index_leads_from_the_root_to_every_tile_and_its_file() {
        let build = Build::new("index");
        // A block in the east half: its tile, a child with a file, and one of open water.
        let block = TileId {
            level: COARSEST,
            x: (1 << 14) + 3 * 128 + 5,
            y: 90 * 128 + 6,
        };
        let morton =
            |x: usize, y: usize| (0..7).fold(0, |m, i| m | (x >> i & 1) << (2 * i) | (y >> i & 1) << (2 * i + 1));
        build.put("tiles/w/s/0/0/0.subtree", subtree(&[], &[], &[]));
        build.put("tiles/e/s/0/0/0.subtree", subtree(&[(0, 0)], &[], &[morton(3, 90)]));
        build.put("tiles/e/s/7/3/90.subtree", subtree(&[(0, 0)], &[], &[morton(5, 6)]));
        build.put(
            "tiles/e/s/14/389/11526.subtree",
            subtree(&[(0, 0), (1, 1), (1, 2)], &[(0, 0), (1, 1)], &[]),
        );
        build.put("tiles/e/t/15/779/23052.glb", "a tile");
        for file in [
            "15_33547_23052.webp",
            "15_33547_23052.dir.png",
            "15_33547_23052.detail.png",
            "15_1_1.webp",
            "objects.json",
        ] {
            build.put(&format!("assets/streets/{file}"), file);
        }
        let tree = |at: &str| json!({ "implicitTiling": { "subtrees": { "uri": format!("{at}/{{level}}/{{x}}/{{y}}.subtree") } } });
        let trees = ["w/s", "e/s", "7/36/107/s"].map(tree);
        build.put(
            "tiles/tileset.json",
            json!({ "root": { "children": trees } }).to_string(),
        );
        // Beside the hemispheres, a tree under a widened tile: its first page leads to its blocks.
        build.put(
            "tiles/7/36/107/s/0/0/0.subtree",
            subtree(&[(0, 0)], &[], &[morton(0, 1)]),
        );
        build.put("tiles/7/36/107/s/7/0/1.subtree", subtree(&[(0, 0)], &[(0, 0)], &[]));
        let reader = build.reader();

        let release = json_of(&reader, "releases/folder.json");
        let mut at = release["roots"]["e/s/0/0/0.subtree"].as_str().unwrap().to_owned();
        let page = |at: &str| Page::parse(&reader.answer(&format!("{at}.page")).unwrap()).unwrap();
        for level in [0, 7] {
            let page = page(&at);
            assert_eq!((page.children.len(), page.tiles.len()), (1, 0));
            at = page.children[&block.ancestor(level + 7)].clone();
        }
        let far = TileId {
            level: COARSEST,
            x: 36 << 7,
            y: (107 << 7) + 1,
        };
        let root = release["roots"]["7/36/107/s/0/0/0.subtree"].as_str().unwrap();
        let below = page(root).children[&far].clone();
        assert_eq!(page(&below).tiles.len(), 1);
        let page = page(&at);
        let [south_west, south_east, north_west, _] = block.children();
        assert_eq!(page.tiles.len(), 3);
        assert_eq!(page.tiles[&north_west], Content::OpenWater);
        assert!(!page.tiles.contains_key(&south_west), "not built");
        let Content::Glb(file) = &page.tiles[&south_east] else {
            panic!("the tile has a file");
        };
        assert_eq!(reader.answer(&format!("{file}.tile")).unwrap(), b"a tile");
        assert_eq!(page.streets.len(), 1);
        let map = &page.streets[&south_east];
        for (name, kind, file) in [
            (&map.paint, PAINT, "webp"),
            (&map.direction, DIRECTION, "dir.png"),
            (&map.detail, DETAIL, "detail.png"),
        ] {
            let bytes = reader.answer(&format!("{name}.{kind}")).unwrap();
            assert_eq!(bytes, format!("15_33547_23052.{file}").as_bytes());
        }
    }

    #[test]
    fn a_damaged_index_is_no_empty_one() {
        let build = Build::new("damaged");
        let whole = subtree(&[(0, 0)], &[(0, 0)], &[]);
        let at = "tiles/e/s/14/389/11526";
        let hurt = |from: &str, to: &str| {
            let at = whole.windows(from.len()).position(|w| w == from.as_bytes()).unwrap();
            let mut bytes = whole.clone();
            bytes[at..at + from.len()].copy_from_slice(to.as_bytes());
            bytes
        };
        build.put(&format!("{at}.subtree"), &whole);
        assert!(build.reader().answer(&format!("{at}.page")).is_ok());
        build.put(
            &format!("{at}.subtree"),
            hurt("contentAvailability", "contentAvailabilitx"),
        );
        let problem = build.reader().answer(&format!("{at}.page")).unwrap_err().to_string();
        assert!(problem.contains("no contentAvailability"), "{problem}");
        // The first list, the tiles': 5461 places need 688 bytes.
        build.put(
            &format!("{at}.subtree"),
            hurt("\"byteLength\":688", "\"byteLength\":  8"),
        );
        let page = build.reader().answer(&format!("{at}.page")).unwrap();
        let problem = Page::parse(&page).err().unwrap().to_string();
        assert!(problem.contains("tileAvailability is cut short"), "{problem}");
    }

    #[test]
    fn models_and_materials_are_the_builds_own_or_the_installed_ones() {
        let build = Build::new("assets");
        let library = |digest: &str| {
            json!({ "kinds": [{ "variants": [{ "models": [{ "file": "made_up/0.glb", "sha256": digest }] }] }] })
                .to_string()
        };
        build.put("tiles/library.json", library(&hex(&Sha256::digest("a tree"))));
        // Painted streets beside a build do not make it one that brought its own models.
        build.put("assets/streets/objects.json", "[]");
        let problem = build.reader().answer("assets.json").unwrap_err().to_string();
        assert!(
            problem.contains("installed") && problem.contains("world-assets.mjs install"),
            "{problem}"
        );

        for (home, shade) in [("installed", 10u8), ("assets", 20)] {
            build.put(&format!("{home}/trees/made_up/0.glb"), "a tree");
            let mut map = std::io::Cursor::new(Vec::new());
            image::RgbImage::from_pixel(4, 4, image::Rgb([shade; 3]))
                .write_to(&mut map, image::ImageFormat::Png)
                .unwrap();
            let map = map.get_ref();
            build.put(
                &format!("{home}/textures/swatches/slate.0/texture.json"),
                r#"{ "tile_m": 1.5 }"#,
            );
            build.put(&format!("{home}/textures/swatches/slate.0/normal.png"), map);
            build.put(&format!("{home}/textures/swatches/slate.0/basecolor.png"), map);
            let reader = build.reader();
            let problem = reader.answer("assets.json").unwrap_err().to_string();
            assert!(problem.contains("slate.0/roughness.png"), "{problem}");
            build.put(&format!("{home}/textures/swatches/slate.0/roughness.png"), map);
            let assets = json_of(&reader, "assets.json");
            let slate = &assets["swatches"]["slate.0"];
            assert_eq!(slate["tile_m"], 1.5);
            assert_eq!(assets["streets"], json!({ "objects": "streets/objects" }));
            assert_eq!(reader.answer("streets/objects.json").unwrap(), b"[]");
            let file = |name: &Value, kind| reader.answer(&format!("{}.{kind}", name.as_str().unwrap())).unwrap();
            for (kind, colour) in [("basecolor", true), ("normal", false), ("roughness", false)] {
                let formats = bevy::image::CompressedImageFormats::BC;
                let map = bevy::image::ktx2_buffer_to_image(&file(&slate[kind], crate::texture::MAP), formats, colour)
                    .unwrap();
                assert_eq!(map.texture_descriptor.format.is_srgb(), colour, "{kind}");
                assert_eq!(map.texture_descriptor.mip_level_count, 3);
                let data = map.data.unwrap();
                let first = if colour {
                    texpresso::Format::Bc1.decompress_block(&data[..8])[0][1]
                } else {
                    data[0]
                };
                assert!(first.abs_diff(shade) <= 4, "{kind}: {first}, not {shade}");
            }
            assert_eq!(file(&assets["models"]["trees/made_up/0.glb"], "glb"), b"a tree");
        }

        build.put("tiles/library.json", library(&hex(&Sha256::digest("another tree"))));
        let problem = build.reader().answer("assets.json").unwrap_err().to_string();
        assert!(problem.contains("made_up/0.glb is not the model"), "{problem}");
    }
}
