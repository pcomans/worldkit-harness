//! Models as the player wants them: with smaller copies of their textures, which glTF files carry
//! none of. Without them a distant leaf reads the whole image: slow, and it shimmers.

use bevy::asset::io::{AssetReader, AssetReaderError, ErasedAssetReader, PathStream, Reader, VecReader};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::Path;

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
    pictures: bool,
}

impl Prepared {
    pub fn models(from: Box<dyn ErasedAssetReader>) -> Self {
        Self { from, pictures: false }
    }

    /// Prepares WebP pictures too. They come out as KTX2, which their loader must be told.
    pub fn models_and_pictures(from: Box<dyn ErasedAssetReader>) -> Self {
        Self { from, pictures: true }
    }
}

impl AssetReader for Prepared {
    async fn read<'a>(&'a self, path: &'a Path) -> Result<impl Reader + 'a, AssetReaderError> {
        let mut file = self.from.read(path).await?;
        let kind = path.extension().and_then(|e| e.to_str());
        if kind != Some("glb") && !(self.pictures && kind == Some("webp")) {
            return Ok(file);
        }
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes).await?;
        let made = if path.ends_with(crate::water::SHEET) {
            crate::work::run::<Sheet>(bytes).await
        } else if kind == Some("webp") {
            crate::work::run::<Picture>(bytes).await
        } else {
            crate::work::run::<Prepare>(bytes).await
        };
        let made = made.map_err(|e| failed(format!("{}: {e}", path.display())))?;
        Ok(Box::new(VecReader::new(made.0)))
    }

    async fn read_meta<'a>(&'a self, path: &'a Path) -> Result<impl Reader + 'a, AssetReaderError> {
        // The street files have none: a page would ask its server for each in vain.
        if self.pictures {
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
        let Glb { mut json, bin } = Glb::open(bytes)?;
        let mut bin = bin.to_vec();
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
            let (texels, levels) = chain(&image, width as usize, height as usize);
            let file = ktx2(&texels, width, height, levels, colours.contains(&i), fingers());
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

/// A plain RGBA image and its smaller copies in a KTX2 file.
fn ktx2(mut texels: &[u8], mut width: u32, mut height: u32, mut levels: u32, colour: bool, fingers: bool) -> Vec<u8> {
    if halved(fingers, width, levels) {
        texels = &texels[(width * height * 4) as usize..];
        (width, height, levels) = (width / 2, (height / 2).max(1), levels - 1);
    }
    // The Vulkan names of RGBA8, bent to the eye and not.
    let format = if colour { 43 } else { 37 };
    let described = 80 + 24 * levels;
    let mut out = b"\xABKTX 20\xBB\r\n\x1A\n".to_vec();
    // One flat image, not compressed; its description is empty but for its own length.
    for word in [
        format, 1, width, height, 0, 0, 1, levels, 0, described, 4, 0, 0, 0, 0, 0, 0,
    ] {
        out.extend(word.to_le_bytes());
    }
    let mut from = described as u64 + 16 - described as u64 % 16;
    let first = from as usize;
    for level in 0..levels {
        let length = (width >> level).max(1) as u64 * (height >> level).max(1) as u64 * 4;
        for word in [from, length, length] {
            out.extend(word.to_le_bytes());
        }
        from += length;
    }
    out.extend(4u32.to_le_bytes());
    out.resize(first, 0);
    out.extend(texels);
    out
}

/// Unpacks a picture and adds its smaller copies.
pub struct Picture;

impl Job for Picture {
    const NAME: &str = "picture";
    type Made = Bytes;

    fn run(bytes: &[u8]) -> Result<Bytes, Error> {
        Ok(Bytes(picture(bytes, false)?))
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
        Ok(Bytes(ktx2(&image, width, height, 1, false, fingers())))
    }
}

/// A picture and its smaller copies in a KTX2 file.
pub fn picture(bytes: &[u8], colour: bool) -> Result<Vec<u8>, Error> {
    let image = image::load_from_memory(bytes)?.into_rgba8();
    let (width, height) = image.dimensions();
    let (texels, levels) = plain_chain(image.into_raw(), width as usize, height as usize);
    Ok(ktx2(&texels, width, height, levels, colour, fingers()))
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
fn chain(data: &[u8], width: usize, height: usize) -> (Vec<u8>, u32) {
    let first = data.as_chunks::<4>().0.iter().map(|t| t.map(f32::from));
    let mut levels = vec![first.collect::<Vec<_>>()];
    let (mut w, mut h) = (width, height);
    while w > 1 || h > 1 {
        let (fine, nw, nh) = (levels.last().unwrap(), (w / 2).max(1), (h / 2).max(1));
        let mut coarse = Vec::with_capacity(nw * nh);
        for y in 0..nh {
            let rows = [y * 2, (y * 2 + 1).min(h - 1)].map(|y| &fine[y * w..][..w]);
            for x in 0..nw {
                let columns = [x * 2, (x * 2 + 1).min(w - 1)];
                let mut sum = [0.0; 4];
                for texel in rows.iter().flat_map(|row| columns.map(|x| row[x])) {
                    (0..3).for_each(|c| sum[c] += texel[c] * texel[3]);
                    sum[3] += texel[3];
                }
                let by = if sum[3] > 0.0 { 1.0 / sum[3] } else { 0.0 };
                coarse.push([sum[0] * by, sum[1] * by, sum[2] * by, sum[3] / 4.0]);
            }
        }
        levels.push(coarse);
        (w, h) = (nw, nh);
    }
    // From the smallest up, what is see-through takes the colour of the level below.
    for level in (0..levels.len() - 1).rev() {
        let w = (width >> level).max(1);
        let (half, half_h) = ((w / 2).max(1), ((height >> level) / 2).max(1));
        let (fine, coarse) = levels.split_at_mut(level + 1);
        for (y, row) in fine[level].chunks_exact_mut(w).enumerate() {
            let below = &coarse[0][(y / 2).min(half_h - 1) * half..][..half];
            for (x, texel) in row.iter_mut().enumerate().filter(|(_, t)| t[3] < 128.0) {
                let [r, g, b, _] = below[(x / 2).min(half - 1)];
                *texel = [r, g, b, texel[3]];
            }
        }
    }
    let mut bytes = Vec::with_capacity(data.len() * 4 / 3 + 4);
    for (level, texels) in levels.iter().enumerate() {
        let raise = 1.0 + 0.25 * level as f32;
        // Adding a half rounds: the browser has no instruction for `round`.
        bytes.extend(
            texels
                .iter()
                .flat_map(|[r, g, b, a]| [*r, *g, *b, a * raise].map(|v| (v + 0.5) as u8)),
        );
    }
    (bytes, levels.len() as u32)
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
            let file = ktx2(&texels, width, 1, levels, false, fingers);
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
    fn a_prepared_model_has_every_image_with_its_smaller_copies() {
        let mut png = std::io::Cursor::new(Vec::new());
        let picture = image::RgbImage::from_pixel(4, 2, image::Rgb([90, 60, 30]));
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
        for (i, format) in [TextureFormat::Rgba8Unorm, TextureFormat::Rgba8UnormSrgb]
            .into_iter()
            .enumerate()
        {
            let view = &model.json["bufferViews"][model.json["images"][i]["bufferView"].as_u64().unwrap() as usize];
            let from = view["byteOffset"].as_u64().unwrap() as usize;
            let image = Image::from_buffer(
                &model.bin[from..from + view["byteLength"].as_u64().unwrap() as usize],
                ImageType::MimeType(model.json["images"][i]["mimeType"].as_str().unwrap()),
                CompressedImageFormats::NONE,
                i == 1,
                ImageSampler::Default,
                default(),
            )
            .unwrap();
            assert_eq!(
                (image.size(), image.texture_descriptor.mip_level_count),
                (UVec2::new(4, 2), 3)
            );
            assert_eq!(image.texture_descriptor.format, format);
            assert_eq!(image.data.unwrap(), [90, 60, 30, 255].repeat(8 + 2 + 1));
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
        let (data, levels) = chain(&image, 4, 4);
        assert_eq!((data.len(), levels), ((16 + 4 + 1) * 4, 3));
        assert!(data.chunks(4).all(|t| t[..3] == [40, 80, 20]), "{data:?}");
        assert_eq!(data[67], (127.5f32 * 1.25).round() as u8);
    }

    #[test]
    fn an_image_of_any_size_gets_every_level() {
        let (data, levels) = chain(&[90, 60, 30, 255].repeat(5 * 3), 5, 3);
        assert_eq!((data.len(), levels), ((15 + 2 + 1) * 4, 3));
        assert!(data.chunks(4).all(|t| t == [90, 60, 30, 255]), "{data:?}");
    }
}
