//! Models as the player wants them: with smaller copies of their textures, which glTF files carry
//! none of. Without them a distant leaf reads the whole image: slow, and it shimmers.

use bevy::{
    asset::io::{AssetReader, AssetReaderError, ErasedAssetReader, PathStream, Reader, VecReader},
    utils::default,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::Path;
use texpresso::{Algorithm, Format, Params};

use crate::{
    release::{Error, failed},
    tile::Glb,
    touch::fingers,
    work::{Job, plain},
};

/// Is an image's largest level left out? A phone draws too few dots for it, and has not the memory.
/// Smaller textures stay whole.
pub fn halved(fingers: bool, width: u32, levels: u32) -> bool {
    fingers && width >= 1024 && levels > 1
}

/// Reads as `from` does, and prepares models on the way.
pub struct Prepared {
    from: Box<dyn ErasedAssetReader>,
    source: Source,
}

#[derive(PartialEq)]
enum Source {
    Own,
    World,
    Streets,
}

impl Prepared {
    pub fn models(from: Box<dyn ErasedAssetReader>) -> Self {
        Self {
            from,
            source: Source::Own,
        }
    }

    pub fn world(from: Box<dyn ErasedAssetReader>) -> Self {
        Self {
            from,
            source: Source::World,
        }
    }

    /// Prepares WebP pictures too. They come out as KTX2, which their loader must be told.
    pub fn models_and_pictures(from: Box<dyn ErasedAssetReader>) -> Self {
        Self {
            from,
            source: Source::Streets,
        }
    }
}

impl AssetReader for Prepared {
    async fn read<'a>(&'a self, path: &'a Path) -> Result<impl Reader + 'a, AssetReaderError> {
        let kind = path.extension().and_then(|e| e.to_str());
        if kind != Some("glb") && !(self.source == Source::Streets && kind == Some("webp")) {
            return self.from.read(path).await;
        }
        // These folders select a queue position, never a different object in the store.
        let under = |folder| path.strip_prefix(folder).ok().filter(|_| self.source == Source::World);
        let (ahead, simplest) = (under("ahead"), under("simplest"));
        let path = ahead.or(simplest).unwrap_or(path);
        let (ahead, simplest) = (ahead.is_some(), simplest.is_some());
        #[cfg(target_arch = "wasm32")]
        if self.source == Source::World && !ahead {
            // What stands farther off can wait for the opening street. Don't reserve model slots while waiting.
            crate::pace::shown().await;
        }

        // The tree species around the start become eligible together, and all others when
        // the cover lifts. Bound the fetch-to-prepare interval, before hundreds of MB of
        // input can accumulate behind the workers. Phones have a separate limit for the
        // pictures needed by the ground. The simplest buildings wait for none of these: those of a
        // whole city come to a dozen megabytes, unpacked.
        #[cfg(target_arch = "wasm32")]
        let _slot = if simplest {
            None
        } else if fingers() || self.source == Source::World {
            Some(if kind == Some("glb") {
                static MODELS: async_lock::Semaphore = async_lock::Semaphore::new(3);
                static ORDINARY: async_lock::Mutex<()> = async_lock::Mutex::new(());
                // Let just one ordinary request queue for a slot before one that goes ahead.
                // Drop the turn as soon as we have the slot so all three run in parallel.
                let _turn = if ahead { None } else { Some(ORDINARY.lock().await) };
                MODELS.acquire().await
            } else {
                static PICTURES: async_lock::Semaphore = async_lock::Semaphore::new(4);
                PICTURES.acquire().await
            })
        } else {
            None
        };
        let mut file = self.from.read(path).await?;
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes).await?;
        drop(file);
        let made = if path.ends_with(crate::water::SHEET) {
            crate::work::run::<Sheet>(bytes).await
        } else if kind == Some("webp") {
            crate::work::run::<Picture>(bytes).await
        } else {
            crate::work::submit::<Prepare>(bytes, ahead || simplest).await
        };
        let made = made.map_err(|e| failed(format!("{}: {e}", path.display())))?;
        Ok(Box::new(VecReader::new(made.0)))
    }

    async fn read_meta<'a>(&'a self, path: &'a Path) -> Result<impl Reader + 'a, AssetReaderError> {
        // The street files have none: a page would ask its server for each in vain.
        if self.source == Source::Streets {
            return Err(AssetReaderError::NotFound(path.to_owned()));
        }
        self.from.read_meta(path).await
    }

    async fn read_directory<'a>(&'a self, path: &'a Path) -> Result<Box<PathStream>, AssetReaderError> {
        self.from.read_directory(path).await
    }

    async fn is_directory<'a>(&'a self, path: &'a Path) -> Result<bool, AssetReaderError> {
        self.from.is_directory(path).await
    }
}

#[derive(Serialize, Deserialize)]
pub struct Bytes(#[serde(with = "plain")] pub Vec<u8>);

/// Unpacks the images in a glTF binary and adds their smaller copies, as KTX2, which Bevy only copies.
/// Leaves out what nothing reads.
pub struct Prepare;

impl Job for Prepare {
    const NAME: &str = "model";
    type Made = Bytes;

    fn run(bytes: &[u8]) -> Result<Bytes, Error> {
        let Glb { mut json, bin, .. } = Glb::open(bytes)?;
        // The structure exporter uses the same lossless buffer views as world tiles.
        // Expand them here, before appending textures. Bevy expects a single ordinary buffer.
        let mut bin = if json["extensionsRequired"]
            .as_array()
            .is_some_and(|list| list.iter().any(|ext| ext == "EXT_meshopt_compression"))
        {
            bevy_3d_tiles_prepare::decode_meshopt_views(&mut json, Some(bin))?
        } else {
            bin.to_vec()
        };
        // Avoid the extra vertex transfer on memory-constrained touch devices.
        #[cfg(target_arch = "wasm32")]
        if !fingers() {
            prepare_tangents(&mut json, &mut bin)?;
        }
        let index = |v: &Value| v.as_u64().map(|i| i as usize);
        // Colours are stored bent to the eye; what else a texture holds is not.
        let colours: Vec<usize> = json["materials"]
            .as_array()
            .into_iter()
            .flatten()
            .flat_map(|m| [&m["pbrMetallicRoughness"]["baseColorTexture"], &m["emissiveTexture"]])
            .filter_map(|t| index(&json["textures"][index(&t["index"])?]["source"]))
            .collect();
        for i in 0..json["images"].as_array().map_or(0, Vec::len) {
            let Some(view) = index(&json["images"][i]["bufferView"]) else {
                continue;
            };
            let view = &json["bufferViews"][view];
            let from = index(&view["byteOffset"]).unwrap_or(0);
            let packed = bin
                .get(from..from + index(&view["byteLength"]).ok_or("an image has no length")?)
                .ok_or("an image leaves the file")?;
            let image = image::load_from_memory(packed)?.into_rgba8();
            let (width, height) = image.dimensions();
            let (texels, levels) = chain(image.into_raw(), width as usize, height as usize);
            let form = if colours.contains(&i) {
                Form::Colour
            } else {
                Form::Plain
            };
            let file = ktx2(&texels, width, height, levels, form, fingers())?;
            bin.resize(bin.len().next_multiple_of(16), 0);
            let views = json["bufferViews"].as_array_mut().ok_or("no buffer views")?;
            views.push(json!({ "buffer": 0, "byteOffset": bin.len(), "byteLength": file.len() }));
            let view = views.len() - 1;
            json["images"][i]["bufferView"] = view.into();
            json["images"][i]["mimeType"] = "image/ktx2".into();
            bin.extend(file);
        }
        // Second texture coordinates that no texture reads cost a vertex 8 bytes, and a drawing program of their own.
        let second = json["materials"].to_string().contains("\"texCoord\":1");
        let meshes = json
            .get_mut("meshes")
            .and_then(Value::as_array_mut)
            .into_iter()
            .flatten();
        for part in meshes.flat_map(|m| m["primitives"].as_array_mut().into_iter().flatten()) {
            if let Some(attributes) = part["attributes"].as_object_mut().filter(|_| !second) {
                attributes.remove("TEXCOORD_1");
            }
        }
        Ok(Bytes(glb(json, bin)?))
    }
}

/// Bevy otherwise computes these synchronously as each glTF arrives on the
/// browser's drawing thread. Use its own attribute conversion and MikkTSpace
/// in the model worker, before the texture copies enlarge the buffer.
#[cfg(target_arch = "wasm32")]
fn prepare_tangents(json: &mut Value, bin: &mut Vec<u8>) -> Result<(), Error> {
    use bevy::{
        gltf::{
            gltf::{Document, Semantic, mesh::Mode},
            vertex_attributes::convert_attribute,
        },
        mesh::{Indices, Mesh, PrimitiveTopology, VertexAttributeValues},
    };
    // A material in the library need not be used by any primitive. Do
    // not decode a geometry document unless a mesh can actually use it.
    let needed = json["meshes"]
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|m| m["primitives"].as_array().into_iter().flatten())
        .any(|part| {
            let Some(material) = part["material"].as_u64() else {
                return false;
            };
            let attrs = &part["attributes"];
            json["materials"][material as usize].get("normalTexture").is_some()
                && attrs.get("TANGENT").is_none()
                && ["POSITION", "NORMAL", "TEXCOORD_0"]
                    .iter()
                    .all(|a| attrs.get(*a).is_some())
        });
    if !needed {
        return Ok(());
    }
    json["buffers"] = json!([{ "byteLength": bin.len() }]);
    let doc = Document::from_json(serde_json::from_value(json.clone())?)?;
    let mut buffers = vec![std::mem::take(bin)];
    let custom = default();
    for model in doc.meshes() {
        for part in model.primitives() {
            // Leave non-triangles and missing attributes to the loader. It
            // may need to duplicate vertices before computing flat normals.
            let inputs = [Semantic::Positions, Semantic::Normals, Semantic::TexCoords(0)];
            if part.material().normal_texture().is_none()
                || part.get(&Semantic::Tangents).is_some()
                || part.mode() != Mode::Triangles
                || inputs.iter().any(|a| part.get(a).is_none())
            {
                continue;
            }
            let mut mesh = Mesh::new(PrimitiveTopology::TriangleList, default());
            for semantic in inputs {
                let accessor = part.get(&semantic).unwrap();
                let (attr, values) = convert_attribute(semantic, accessor, &buffers, &custom, false)?;
                mesh.insert_attribute(attr, values);
            }
            let reader = part.reader(|buffer| buffers.get(buffer.index()).map(Vec::as_slice));
            if let Some(indices) = reader.read_indices() {
                mesh.insert_indices(Indices::U32(indices.into_u32().collect()));
            }
            mesh.generate_tangents()
                .map_err(|e| format!("mesh {} primitive {} tangents: {e}", model.index(), part.index()))?;
            let Some(VertexAttributeValues::Float32x4(tangents)) = mesh.remove_attribute(Mesh::ATTRIBUTE_TANGENT)
            else {
                return Err("generated tangents must be four floats".into());
            };
            let bytes: &[u8] = bytemuck::cast_slice(&tangents);
            let data = &mut buffers[0];
            data.resize(data.len().next_multiple_of(4), 0);
            let views = json["bufferViews"].as_array_mut().ok_or("model has no buffer views")?;
            let view = views.len();
            views.push(json!({"buffer": 0, "byteOffset": data.len(), "byteLength": bytes.len()}));
            data.extend_from_slice(bytes);
            let accessors = json["accessors"].as_array_mut().ok_or("model has no accessors")?;
            let accessor = accessors.len();
            accessors.push(json!({"bufferView": view, "type": "VEC4", "count": tangents.len(), "componentType": 5126}));
            json["meshes"][model.index()]["primitives"][part.index()]["attributes"]["TANGENT"] = accessor.into();
        }
    }
    *bin = buffers.swap_remove(0);
    Ok(())
}

/// A glTF binary of these two parts.
pub fn glb(mut json: Value, mut bin: Vec<u8>) -> Result<Vec<u8>, Error> {
    bin.resize(bin.len().next_multiple_of(4), 0);
    json["buffers"] = json!([{ "byteLength": bin.len() }]);
    let mut text = serde_json::to_vec(&json)?;
    text.resize(text.len().next_multiple_of(4), b' ');
    let word = |n: usize| (n as u32).to_le_bytes();
    Ok([
        b"glTF",
        &word(2)[..],
        &word(28 + text.len() + bin.len()),
        &word(text.len()),
        b"JSON",
        &text,
        &word(bin.len()),
        b"BIN\0",
        &bin,
    ]
    .concat())
}

/// How the graphics card holds a picture.
#[derive(Clone, Copy, PartialEq)]
pub enum Form {
    /// As it is, four bytes a texel.
    Plain,
    /// Compressed to a half or one byte a texel, bent to the eye.
    Colour,
    /// Compressed to two bytes a texel, in two layers of two channels that keep out of each other's way.
    Pairs,
}

/// An RGBA image and its smaller copies in a KTX2 file.
fn ktx2(
    mut texels: &[u8],
    mut width: u32,
    mut height: u32,
    mut levels: u32,
    form: Form,
    fingers: bool,
) -> Result<Vec<u8>, Error> {
    if halved(fingers, width, levels) {
        texels = &texels[(width * height * 4) as usize..];
        (width, height, levels) = (width / 2, (height / 2).max(1), levels - 1);
    }
    if form != Form::Plain && (!width.is_multiple_of(4) || !height.is_multiple_of(4)) {
        return Err(format!("{width} by {height}: a compressed picture's sides are multiples of 4").into());
    }
    let opaque = || texels.as_chunks::<4>().0.iter().all(|t| t[3] == 255);
    // The numbers Vulkan gives RGBA8, BC1, BC3 and BC5, the middle two bent to the eye.
    let (format, layers, block) = match form {
        Form::Plain => (37, 0, None),
        Form::Colour if opaque() => (134, 0, Some(Format::Bc1)),
        Form::Colour => (138, 0, Some(Format::Bc3)),
        Form::Pairs => (141, 2, Some(Format::Bc5)),
    };
    let described = 80 + 24 * levels;
    let mut out = b"\xABKTX 20\xBB\r\n\x1A\n".to_vec();
    // One flat image; its description is empty but for its own length.
    for word in [
        format, 1, width, height, 0, layers, 1, levels, 0, described, 4, 0, 0, 0, 0, 0, 0,
    ] {
        out.extend(word.to_le_bytes());
    }
    let sizes = (0..levels).map(|l| [width, height].map(|side| (side >> l).max(1) as usize));
    let length = |[w, h]: [usize; 2]| match block {
        None => w * h * 4,
        Some(block) => block.compressed_size(w, h) * layers.max(1) as usize,
    };
    let mut from = described as usize + 16 - described as usize % 16;
    let first = from;
    for size in sizes.clone() {
        for word in [from, length(size), length(size)] {
            out.extend((word as u64).to_le_bytes());
        }
        from += length(size);
    }
    out.extend(4u32.to_le_bytes());
    out.resize(first, 0);
    let Some(block) = block else {
        out.extend(texels);
        return Ok(out);
    };
    let how = Params {
        algorithm: Algorithm::RangeFit,
        ..default()
    };
    for [w, h] in sizes {
        let level;
        (level, texels) = texels.split_at(w * h * 4);
        if form == Form::Pairs {
            for channels in [[0, 1], [2, 3]] {
                pairs(level.as_chunks().0, w, h, channels, &mut out);
            }
            continue;
        }
        let at = out.len();
        out.resize(at + block.compressed_size(w, h), 0);
        block.compress(level, w, h, how, &mut out[at..]);
    }
    Ok(out)
}

/// Two channels as BC5. Each block's eight steps go from its least to its greatest value. A search for
/// better ends took most of the time a street map needs, and shows nothing more of a map of wear.
fn pairs(texels: &[[u8; 4]], w: usize, h: usize, channels: [usize; 2], out: &mut Vec<u8>) {
    for y in (0..h).step_by(4) {
        for x in (0..w).step_by(4) {
            let block: [[u8; 4]; 16] =
                std::array::from_fn(|i| texels[(y + i / 4).min(h - 1) * w + (x + i % 4).min(w - 1)]);
            for channel in channels {
                let values = block.map(|t| t[channel]);
                let least = values.into_iter().fold(u8::MAX, u8::min) as u32;
                let most = values.into_iter().fold(0, u8::max) as u32;
                let range = (most - least).max(1);
                let steps = values.iter().rev().fold(0u64, |steps, v| {
                    let down = ((most - *v as u32) * 14 + range) / (2 * range);
                    // The two ends come first, then what lies between them from the greatest down.
                    let step = [0, 2, 3, 4, 5, 6, 7, 1][down as usize];
                    steps << 3 | step
                });
                out.extend([most as u8, least as u8]);
                out.extend(&steps.to_le_bytes()[..6]);
            }
        }
    }
}

/// Unpacks a picture and adds its smaller copies.
pub struct Picture;

impl Job for Picture {
    const NAME: &str = "picture";
    type Made = Bytes;

    fn run(bytes: &[u8]) -> Result<Bytes, Error> {
        Ok(Bytes(picture(bytes, Form::Plain)?))
    }
}

/// Unpacks a street map, whose four channels have nothing to do with each other.
pub struct StreetMap;

impl Job for StreetMap {
    const NAME: &str = "street map";
    type Made = Bytes;

    fn run(bytes: &[u8]) -> Result<Bytes, Error> {
        Ok(Bytes(picture(bytes, Form::Pairs)?))
    }
}

/// Unpacks a picture that is cut up by the texel, which has to stay whole.
pub struct Sheet;

impl Job for Sheet {
    const NAME: &str = "sheet";
    type Made = Bytes;

    fn run(bytes: &[u8]) -> Result<Bytes, Error> {
        let image = image::load_from_memory(bytes)?.into_rgba8();
        let (width, height) = image.dimensions();
        Ok(Bytes(ktx2(&image, width, height, 1, Form::Plain, fingers())?))
    }
}

/// A picture and its smaller copies in a KTX2 file.
pub fn picture(bytes: &[u8], form: Form) -> Result<Vec<u8>, Error> {
    let image = image::load_from_memory(bytes)?.into_rgba8();
    let (width, height) = image.dimensions();
    let (texels, levels) = plain_chain(image.into_raw(), width as usize, height as usize);
    ktx2(&texels, width, height, levels, form, fingers())
}

/// All levels of an image, largest first, each texel the mean of the four it covers.
pub fn plain_chain(mut data: Vec<u8>, width: usize, height: usize) -> (Vec<u8>, u32) {
    let (mut from, mut w, mut h, mut levels) = (0, width, height, 1);
    while w > 1 || h > 1 {
        let (nw, nh, next) = ((w / 2).max(1), (h / 2).max(1), data.len());
        for y in 0..nh {
            for x in 0..nw {
                for c in 0..4 {
                    let texel = |x: usize, y: usize| data[from + (y.min(h - 1) * w + x.min(w - 1)) * 4 + c] as u16;
                    let (x, y) = (x * 2, y * 2);
                    let sum = texel(x, y) + texel(x + 1, y) + texel(x, y + 1) + texel(x + 1, y + 1);
                    data.push(((sum + 2) / 4) as u8);
                }
            }
        }
        (from, w, h, levels) = (next, nw, nh, levels + 1);
    }
    (data, levels)
}

/// All levels of an image, largest first. Colour comes only from what is opaque, so a leaf keeps
/// its own green to the edge and beyond. Alpha rises with each level: averaging a leaf with the
/// gaps round it would otherwise thin a crown out with distance.
fn chain(mut data: Vec<u8>, width: usize, height: usize) -> (Vec<u8>, u32) {
    let mut starts = vec![0];
    let (mut w, mut h) = (width, height);
    data.reserve_exact(data.len() / 3 + 4 * (w + h));
    while w > 1 || h > 1 {
        let (from, nw, nh) = (starts[starts.len() - 1], (w / 2).max(1), (h / 2).max(1));
        starts.push(data.len());
        for y in 0..nh {
            for x in 0..nw {
                let mut sum = [0u32; 4];
                for (right, down) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
                    let at = from + ((y * 2 + down).min(h - 1) * w + (x * 2 + right).min(w - 1)) * 4;
                    let [r, g, b, a] = [0, 1, 2, 3].map(|c| data[at + c] as u32);
                    sum = [sum[0] + r * a, sum[1] + g * a, sum[2] + b * a, sum[3] + a];
                }
                let [r, g, b, a] = sum;
                let mean = |c: u32| ((c + a / 2) / a.max(1)) as u8;
                data.extend([mean(r), mean(g), mean(b), ((a + 2) / 4) as u8]);
            }
        }
        (w, h) = (nw, nh);
    }
    // From the smallest up, what is see-through takes the colour of the level below.
    for level in (0..starts.len() - 1).rev() {
        let w = (width >> level).max(1);
        let (half, half_h) = ((w / 2).max(1), ((height >> level) / 2).max(1));
        let (fine, coarse) = data.split_at_mut(starts[level + 1]);
        for (i, texel) in fine[starts[level]..].as_chunks_mut::<4>().0.iter_mut().enumerate() {
            if texel[3] < 128 {
                let below = ((i / w / 2).min(half_h - 1) * half + (i % w / 2).min(half - 1)) * 4;
                texel[..3].copy_from_slice(&coarse[below..below + 3]);
            }
        }
    }
    let ends = starts.iter().skip(1).copied().chain([data.len()]).collect::<Vec<_>>();
    for (level, (from, to)) in starts.iter().zip(ends).enumerate() {
        for texel in data[*from..to].as_chunks_mut::<4>().0 {
            texel[3] = ((texel[3] as usize * (4 + level) + 2) / 4).min(255) as u8;
        }
    }
    (data, starts.len() as u32)
}

#[cfg(test)]
mod tests {
    use super::*;
    use bevy::{image::*, prelude::*, render::render_resource::TextureFormat};

    #[test]
    fn only_a_large_texture_played_by_touch_loses_its_largest_level() {
        for (fingers, width, levels, made) in [
            (true, 1024, 11, (512, 10)),
            (true, 512, 10, (512, 10)),
            (true, 1024, 1, (1024, 1)),
            (false, 1024, 11, (1024, 11)),
        ] {
            let level = |l: u32| vec![l as u8; (width >> l) as usize * 4];
            let texels: Vec<u8> = (0..levels).flat_map(level).collect();
            let file = ktx2(&texels, width, 1, levels, Form::Plain, fingers).unwrap();
            let image = Image::from_buffer(
                &file,
                ImageType::MimeType("image/ktx2"),
                CompressedImageFormats::NONE,
                false,
                ImageSampler::Default,
                default(),
            )
            .unwrap();
            assert_eq!((image.width(), image.texture_descriptor.mip_level_count), made);
            assert_eq!(
                image.data.unwrap()[0],
                (width / made.0 - 1) as u8,
                "the level it starts with"
            );
        }
    }

    #[test]
    fn packed_model_reaches_bevy_with_the_original_indices() {
        let json = json!({
            "extensionsUsed": ["EXT_meshopt_compression"],
            "extensionsRequired": ["EXT_meshopt_compression"],
            "bufferViews": [{"buffer": 1, "byteLength": 6, "extensions": {
                "EXT_meshopt_compression": {"buffer": 0, "byteOffset": 0, "byteLength": 8,
                                            "count": 3, "byteStride": 2, "mode": "INDICES"}
            }}]
        });
        let file = glb(json, vec![209, 0, 8, 2, 0, 0, 0, 0]).unwrap();
        let made = Prepare::run(&file).unwrap().0;
        let model = Glb::open(&made).unwrap();
        assert_eq!(&model.bin[..6], &[0, 0, 2, 0, 1, 0]);
        assert_eq!(model.json["bufferViews"][0]["buffer"], 0);
        assert!(model.json.get("extensionsRequired").is_none());
    }

    #[test]
    fn a_prepared_model_has_every_image_with_its_smaller_copies() {
        let mut png = std::io::Cursor::new(Vec::new());
        let picture = image::RgbImage::from_pixel(4, 4, image::Rgb([90, 60, 30]));
        picture.write_to(&mut png, image::ImageFormat::Png).unwrap();
        let png = png.into_inner();
        let json = json!({
            "asset": { "version": "2.0" },
            "materials": [{
                "pbrMetallicRoughness": { "baseColorTexture": { "index": 1 } },
                "normalTexture": { "index": 0 },
            }],
            "textures": [{ "source": 0 }, { "source": 1 }],
            "images": [{ "bufferView": 0, "mimeType": "image/png" }, { "bufferView": 0, "mimeType": "image/png" }],
            "bufferViews": [{ "buffer": 0, "byteLength": png.len() }],
            "meshes": [{ "primitives": [{ "attributes": { "POSITION": 0, "TEXCOORD_0": 1, "TEXCOORD_1": 2 } }] }],
        });
        let made = Prepare::run(&glb(json, png).unwrap()).unwrap().0;
        assert_eq!(made[8..12], (made.len() as u32).to_le_bytes());
        let model = Glb::open(&made).unwrap();
        assert_eq!(
            model.json["meshes"][0]["primitives"][0]["attributes"],
            json!({ "POSITION": 0, "TEXCOORD_0": 1 }),
            "no texture reads the second coordinates"
        );
        for (i, format, bytes) in [
            (0, TextureFormat::Rgba8Unorm, (16 + 4 + 1) * 4),
            (1, TextureFormat::Bc1RgbaUnormSrgb, 3 * 8),
        ] {
            let view = &model.json["bufferViews"][model.json["images"][i]["bufferView"].as_u64().unwrap() as usize];
            let from = view["byteOffset"].as_u64().unwrap() as usize;
            let image = Image::from_buffer(
                &model.bin[from..from + view["byteLength"].as_u64().unwrap() as usize],
                ImageType::MimeType(model.json["images"][i]["mimeType"].as_str().unwrap()),
                CompressedImageFormats::BC,
                i == 1,
                ImageSampler::Default,
                default(),
            )
            .unwrap();
            assert_eq!(
                (image.size(), image.texture_descriptor.mip_level_count),
                (UVec2::new(4, 4), 3)
            );
            assert_eq!(image.texture_descriptor.format, format);
            assert_eq!(image.data.unwrap().len(), bytes);
        }
    }

    #[test]
    fn a_plain_copy_is_the_mean_whatever_its_alpha() {
        let image: Vec<u8> = (0..4)
            .flat_map(|i| [i * 40, 100, 0, if i == 0 { 0 } else { 200 }])
            .collect();
        let (data, levels) = plain_chain(image, 2, 2);
        assert_eq!((levels, &data[16..]), (2, &[60, 100, 0, 150][..]));
    }

    #[test]
    fn a_picture_gets_its_smaller_copies() {
        let mut file = std::io::Cursor::new(Vec::new());
        image::RgbaImage::from_pixel(4, 2, image::Rgba([9, 8, 7, 0]))
            .write_to(&mut file, image::ImageFormat::WebP)
            .unwrap();
        let made = Picture::run(&file.into_inner()).unwrap().0;
        let read = ktx2_buffer_to_image(&made, CompressedImageFormats::NONE, false).unwrap();
        assert_eq!(
            (read.size(), read.texture_descriptor.mip_level_count),
            (UVec2::new(4, 2), 3)
        );
        assert_eq!(
            read.data.unwrap(),
            [9, 8, 7, 0].repeat(8 + 2 + 1),
            "what is see-through too"
        );
    }

    #[test]
    fn the_channels_of_a_street_map_keep_out_of_each_others_way() {
        // Red and blue rise one way, green the other, and alpha is a chequerboard.
        let texel = |i: u32| {
            let (x, y) = (i % 16, i / 16);
            [x * 16, 255 - y * 16, x * 8, if (x + y) % 2 == 0 { 100 } else { 140 }].map(|v| v as u8)
        };
        let map: Vec<u8> = (0..256).flat_map(texel).collect();
        let file = ktx2(&map, 16, 16, 1, Form::Pairs, false).unwrap();
        let image = ktx2_buffer_to_image(&file, CompressedImageFormats::BC, false).unwrap();
        assert_eq!(image.texture_descriptor.format, TextureFormat::Bc5RgUnorm);
        assert_eq!(image.texture_descriptor.array_layer_count(), 2);
        let data = image.data.unwrap();
        assert_eq!(data.len(), 2 * 256);
        for (layer, channels) in data.chunks(256).zip([[0, 1], [2, 3]]) {
            let mut plain = [0; 1024];
            Format::Bc5.decompress(layer, 16, 16, &mut plain);
            for i in 0..256 {
                for (made, from) in channels.into_iter().enumerate() {
                    let (is, was) = (plain[i * 4 + made], texel(i as u32)[from]);
                    assert!(is.abs_diff(was) <= 4, "texel {i} channel {from}: {is}, not {was}");
                }
            }
        }
    }

    #[test]
    fn only_whole_blocks_are_compressed() {
        assert!(ktx2(&[0; 6 * 4 * 4], 6, 4, 1, Form::Colour, false).is_err());
    }

    #[test]
    fn second_coordinates_stay_when_a_texture_reads_them() {
        let made = |mut json: Value| {
            json["asset"] = json!({ "version": "2.0" });
            let made = Prepare::run(&glb(json, Vec::new()).unwrap()).unwrap().0;
            Glb::open(&made).unwrap().json
        };
        let read = made(json!({
            "materials": [{ "occlusionTexture": { "index": 0, "texCoord": 1 } }],
            "meshes": [{ "primitives": [{ "attributes": { "TEXCOORD_0": 0, "TEXCOORD_1": 1 } }] }],
        }));
        assert_eq!(read["meshes"][0]["primitives"][0]["attributes"]["TEXCOORD_1"], 1);
        assert!(
            made(json!({})).get("meshes").is_none(),
            "nothing is made up for a model without meshes"
        );
    }

    #[test]
    fn a_leaf_keeps_its_own_colour_past_its_edge() {
        // One dark opaque texel in four; the rest see-through and pale.
        let pale = [200, 220, 200, 0];
        let image: Vec<u8> = (0..16)
            .flat_map(|i| if i % 4 == 0 && i < 8 { [40, 80, 20, 255] } else { pale })
            .collect();
        let (data, levels) = chain(image, 4, 4);
        assert_eq!((data.len(), levels), ((16 + 4 + 1) * 4, 3));
        assert!(data.chunks(4).all(|t| t[..3] == [40, 80, 20]), "{data:?}");
        assert_eq!(data[67], 160, "half see-through, and a quarter more");
    }

    #[test]
    fn an_image_of_any_size_gets_every_level() {
        let (data, levels) = chain([90, 60, 30, 255].repeat(5 * 3), 5, 3);
        assert_eq!((data.len(), levels), ((15 + 2 + 1) * 4, 3));
        assert!(data.chunks(4).all(|t| t == [90, 60, 30, 255]), "{data:?}");
    }
}
