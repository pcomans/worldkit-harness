//! Mix a small set of lettering pigments once per kit. A street shares
//! both the Blender glyphs and materials, even across unrelated tenants.
use super::layout::{Ink, Sign};
use bevy::prelude::*;
use std::collections::HashMap;

#[derive(Default)]
pub(super) struct Paints {
    pub materials: HashMap<String, Handle<StandardMaterial>>,
    choices: HashMap<String, [&'static str; 4]>,
}

fn luminance(c: LinearRgba) -> f32 {
    0.2126 * c.red + 0.7152 * c.green + 0.0722 * c.blue
}

fn contrast(a: f32, b: f32) -> f32 {
    (a.max(b) + 0.05) / (a.min(b) + 0.05)
}

impl Paints {
    pub fn prepare(&mut self, materials: &mut Assets<StandardMaterial>) -> Result<()> {
        let ink = |name: &str| -> Result<StandardMaterial> {
            self.materials
                .get(name)
                .and_then(|h| materials.get(h))
                .cloned()
                .ok_or_else(|| format!("missing lettering pigment {name}").into())
        };
        let chalk = ink("ink-chalk")?;
        let dark = ink("ink-iron")?.base_color.to_linear();
        let light = chalk.base_color.to_linear();
        let mut palette = Vec::new();
        for name in ["ink-iron", "ink-wine", "ink-honey", "ink-chalk"] {
            palette.push((name, luminance(ink(name)?.base_color.to_linear())));
        }
        for (name, amount) in [
            ("ink-ash", 0.055),
            ("ink-stone", 0.11),
            ("ink-pewter", 0.225),
            ("ink-flax", 0.335),
            ("ink-bone", 0.5),
            ("ink-shell", 0.73),
        ] {
            let c = dark.mix(&light, amount);
            palette.push((name, luminance(c)));
            self.materials.insert(
                name.into(),
                materials.add(StandardMaterial {
                    base_color: c.into(),
                    ..chalk.clone()
                }),
            );
        }

        for (name, handle) in &self.materials {
            let paint = materials
                .get(handle)
                .ok_or_else(|| format!("missing sign substrate {name}"))?;
            let mut base = luminance(paint.base_color.to_linear());
            if paint.base_color_texture.is_some() {
                // The Blender exporter centres its monochrome wood, canvas
                // and masonry swatches on sRGB 224 before applying pigment.
                base *= 0.745;
            }
            // Pale cloth and plaster lose separation in direct sun.
            // Ask for darker ink there and retain the softer range on
            // dark wood and paint. Use the strongest available pigment
            // if a middle grey cannot reach the minimum.
            let pale = base > 0.30;
            let targets = if pale {
                [4.65, 5.25, 6.15, 6.95]
            } else {
                [3.05, 3.85, 4.5, 5.25]
            };
            let choices = targets.map(|target| {
                let mut best = ("", f32::INFINITY);
                for &(key, y) in &palette {
                    let ratio = contrast(base, y);
                    let error = (ratio - target).abs() + if pale && ratio < 4.5 { 10. } else { 0. };
                    if error < best.1 {
                        best = (key, error);
                    }
                }
                best.0
            });
            self.choices.insert(name.clone(), choices);
        }
        Ok(())
    }

    pub fn lettering(&self, sign: &Sign) -> Result<&'static str> {
        match sign.ink {
            Ink::Fixed(ink) => Ok(ink),
            Ink::Over(surface) => {
                let shades = self
                    .choices
                    .get(surface)
                    .ok_or_else(|| format!("unknown sign substrate {surface}"))?;
                // Keep the two lines of a bilingual sign together. Tiny
                // valances need more contrast than a full-size fascia.
                let i = usize::from(sign.seed / 97) % shades.len();
                Ok(shades[if sign.height < 0.27 { i.max(1) } else { i }])
            }
        }
    }
}
