//! A material's PNG as the graphics card reads it, with all its smaller copies.

use ctt::{
    AlphaMode, ColorSpace, Container, ConvertSettings, Format, FormatDesc, ImageRef, SurfaceRef, TargetFormat,
    TextureKind, encoders::Encoder,
};
use rayon::prelude::*;
use serde::Deserialize;
use std::path::{Path, PathBuf};

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Basecolor,
    Normal,
    Roughness,
}

#[derive(Deserialize)]
pub struct Job {
    kind: Kind,
    png: PathBuf,
    ktx2: PathBuf,
}

pub fn all(jobs: &[Job]) -> Result<(), String> {
    jobs.par_iter().try_for_each(|job| {
        let made = read(&job.png).and_then(|picture| compress(job.kind, &picture));
        let made = made.map_err(|e| format!("{}: {e}", job.png.display()))?;
        std::fs::write(&job.ktx2, made).map_err(|e| format!("{}: {e}", job.ktx2.display()))
    })
}

struct Picture {
    width: u32,
    height: u32,
    /// Red, green, blue and alpha of each point.
    texels: Vec<u8>,
}

fn read(path: &Path) -> Result<Picture, String> {
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut decoder = png::Decoder::new(std::io::BufReader::new(file));
    decoder.set_transformations(png::Transformations::normalize_to_color8() | png::Transformations::ALPHA);
    let mut reader = decoder.read_info().map_err(|e| e.to_string())?;
    let mut bytes = vec![0; reader.output_buffer_size().ok_or("too large")?];
    let info = reader.next_frame(&mut bytes).map_err(|e| e.to_string())?;
    bytes.truncate(info.buffer_size());
    let texels = match info.color_type {
        png::ColorType::Rgba => bytes,
        png::ColorType::GrayscaleAlpha => bytes.as_chunks().0.iter().flat_map(|[g, a]| [*g, *g, *g, *a]).collect(),
        other => return Err(format!("unexpected pixels {other:?}")),
    };
    Ok(Picture {
        width: info.width,
        height: info.height,
        texels,
    })
}

fn compress(kind: Kind, picture: &Picture) -> Result<Vec<u8>, String> {
    let (width, height) = (picture.width, picture.height);
    if !width.is_multiple_of(4) || !height.is_multiple_of(4) {
        return Err(format!(
            "{width} by {height}: a compressed texture's sides are multiples of 4"
        ));
    }
    let transparent = matches!(kind, Kind::Basecolor) && picture.texels.chunks_exact(4).any(|pixel| pixel[3] != 255);
    let (from, to, space) = match kind {
        Kind::Basecolor if transparent => (Format::R8G8B8A8_SRGB, Format::BC3_SRGB_BLOCK, ColorSpace::Srgb),
        Kind::Basecolor => (Format::R8G8B8A8_SRGB, Format::BC1_RGBA_SRGB_BLOCK, ColorSpace::Srgb),
        Kind::Normal => (Format::R8G8B8A8_UNORM, Format::BC5_UNORM_BLOCK, ColorSpace::Linear),
        // Bevy reads roughness from green and metalness from blue.
        Kind::Roughness => (Format::R8G8B8A8_UNORM, Format::BC1_RGBA_UNORM_BLOCK, ColorSpace::Linear),
    };
    let mut texels = std::borrow::Cow::Borrowed(&picture.texels);
    if matches!(kind, Kind::Roughness) {
        // Green alone gets all the precision there is.
        texels
            .to_mut()
            .as_chunks_mut::<4>()
            .0
            .iter_mut()
            .for_each(|t| *t = [0, t[1], 0, 255]);
    }
    let image = ImageRef {
        surfaces: vec![vec![SurfaceRef {
            data: &texels,
            width,
            height,
            depth: 1,
            stride: width * 4,
            slice_stride: 0,
        }]],
        kind: TextureKind::Texture2D,
        desc: FormatDesc {
            format: from,
            color_space: space,
            alpha: if transparent {
                AlphaMode::Straight
            } else {
                AlphaMode::Opaque
            },
        },
    };
    let settings = ConvertSettings {
        format: Some(TargetFormat::Compressed {
            format: to,
            encoder: Encoder::Auto,
        }),
        mipmap: true,
        ..Default::default()
    };
    // Not packed any further: a browser would have to unpack it between two frames.
    ctt::convert_and_encode(image, settings, Container::ktx2()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wire_keeps_its_openings_and_filtered_coverage() {
        let mut picture = Picture {
            width: 16,
            height: 16,
            texels: [150, 150, 150, 0].repeat(256),
        };
        for pixel in picture.texels.chunks_exact_mut(8) {
            pixel[3] = 255;
        }
        let made = compress(Kind::Basecolor, &picture).unwrap();
        let word = |i| u32::from_le_bytes(made[i..i + 4].try_into().unwrap());
        assert_eq!(word(12), 138); // BC3 sRGB
        let last = word(80 + (word(40) as usize - 1) * 24) as usize;
        // The last mip covers equal parts wire and air.
        let [a, b] = [made[last], made[last + 1]];
        assert!(a.abs_diff(128) <= 3 || b.abs_diff(128) <= 3);
    }

    #[test]
    fn a_map_is_compressed_with_all_its_smaller_copies() {
        let picture = Picture {
            width: 16,
            height: 8,
            texels: [90, 60, 200, 255].repeat(16 * 8),
        };
        // The numbers Vulkan gives BC1 with colour bent to the eye, BC5, and BC1 as it is.
        for (kind, format, block) in [
            (Kind::Basecolor, 134, 8),
            (Kind::Normal, 141, 16),
            (Kind::Roughness, 133, 8),
        ] {
            let made = compress(kind, &picture).unwrap();
            let number = |at: usize| u32::from_le_bytes(made[at..at + 4].try_into().unwrap());
            assert_eq!([12, 20, 24, 40, 44].map(number), [format, 16, 8, 5, 0]);
            // 16 by 8, 8 by 4, 4 by 2, 2 by 1 and 1 by 1, in blocks of 4 by 4.
            let sizes: Vec<_> = (0..5).map(|level| number(80 + level * 24 + 8) / block).collect();
            assert_eq!(sizes, [8, 2, 1, 1, 1]);
        }
        let odd = Picture {
            width: 6,
            height: 4,
            texels: vec![0; 96],
        };
        assert!(compress(Kind::Normal, &odd).unwrap_err().contains("multiples of 4"));
    }
}
