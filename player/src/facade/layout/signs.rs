//! Position rigid Blender glyphs on the actual sign boards. A shallow
//! curve often consists of several short ways sharing one shop doorway.
use super::{Facade, Front, Part, Tenant, Wall, frame, place};
use bevy::prelude::*;
use unicode_segmentation::UnicodeSegmentation;

#[derive(Clone, Copy, PartialEq)]
pub(in crate::facade) enum Setting {
    Line,
    Print,
    Arc,
    Column,
}

#[derive(Clone, Copy)]
pub(in crate::facade) enum Ink {
    Over(&'static str),
    Fixed(&'static str),
}

pub(crate) struct Sign<'a> {
    pub pose: Transform,
    pub width: f32,
    pub height: f32,
    pub text: &'a str,
    pub seed: u16,
    pub setting: Setting,
    pub ink: Ink,
    pub(super) path: Vec<Panel>,
}

#[derive(Clone)]
pub(super) struct Panel {
    // Horizontal distance from the left of this board to the line centre.
    centre: f32,
    length: f32,
    at: Transform,
}

impl Sign<'_> {
    pub(in crate::facade) fn glyph(&self, key: &str, x: f32, y: f32, width: f32, em: f32) -> Part {
        // Choose by the middle of the glyph so only the small overhang
        // straddles a joint. Each mesh remains rigid and instanceable.
        let panel = self.path.iter().find(|p| p.centre + x + width * 0.5 <= p.length);
        let mut at = if let Some(p) = panel {
            place(p.at, [p.centre + x, y, 0.], [em; 3])
        } else {
            place(self.pose, [x, y, 0.], [em; 3])
        };
        if self.setting == Setting::Arc {
            // Rotate each rigid glyph about its centre along a shallow
            // parabola. Keep descenders free of the gold rule below.
            let mid = x + width * 0.5;
            let t = 2. * mid / self.width;
            let raise = (0.14 - 0.31 * t * t) * self.height;
            let slope = -1.24 * t * self.height / self.width;
            let centre = Vec3::new(width / 2., 0.34 * em, 0.);
            let roll = Quat::from_rotation_z(slope.atan());
            at.translation += at.rotation * (centre - roll * centre + Vec3::Y * raise);
            at.rotate_local_z(slope.atan());
        }
        if matches!(self.setting, Setting::Print | Setting::Arc) {
            // Preserve the shared letter mesh and a non-singular transform.
            // A 55 mm/em raised face becomes less than 1 mm of print.
            at.scale.z *= 0.02;
        }
        Part {
            key: key.into(),
            at,
            paint: None,
        }
    }
}

pub(super) fn band(f: &Facade, edge: &Front, width: f32, start: f32, end: f32, base: f32) -> (f32, f32, f32) {
    let at = |x| edge.ground(x, width);
    // A short rise between the endpoints and midpoint can be right under
    // the door. Include all the sampled grades on this tenant's span.
    let mut high = at(start).max(at(end));
    for (index, &height) in edge.grade.iter().enumerate() {
        let x = width * index as f32 / (edge.grade.len() - 1) as f32;
        if (start..end).contains(&x) {
            high = high.max(height);
        }
    }
    let clearance = if edge.gallery.is_some() {
        0.35
    } else if f.floors > 1 && matches!(f.style.as_str(), "victorian" | "edwardian") {
        0.34
    } else if f.floors == 1 {
        0.29
    } else {
        0.12
    };
    // Fit the doorway and the level room first. On a low lintel, give
    // up the strip above the sign, then narrow the sign itself.
    let spare = (base - high - 2.26).max(0.16);
    let top = (high + 3.82).min(base - (spare - 0.42).clamp(0., clearance));
    let height = ((top - high) * 0.224)
        .clamp(0.46, 0.86)
        .min((top - high - 2.26).max(0.16));
    (high, top, height)
}

const HEIGHT_LIMIT: f32 = 0.72;
const REPEAT_AT: f32 = 5.2;
const OFFSET: f32 = 0.095;

impl<'a> Wall<'a, '_> {
    fn board(&self, edge: usize, first: f32, last: f32) -> Panel {
        let v = self.volume;
        let a = v.outline[edge];
        let delta = v.outline[v.next(edge)] - a;
        let [l, r] = v.joints(edge);
        let left = if first == 0. { -l * OFFSET } else { first };
        let right = if last == delta.length() {
            last + r * OFFSET
        } else {
            last
        };
        let at = place(frame(a, delta), [left, 0., OFFSET], [1.; 3]);
        Panel {
            centre: 0.,
            length: right - left,
            at,
        }
    }

    pub(super) fn shop_sign(
        &mut self,
        f: &Facade,
        edge: &Front,
        t: &'a Tenant,
        first: f32,
        last: f32,
        base: f32,
        top: f32,
        band_height: f32,
        entry: f32,
        mount: Mount,
    ) {
        if t.name.trim().is_empty() || (edge.display.is_some() && edge.end - edge.start < REPEAT_AT) {
            return;
        }
        let ink = Ink::Over(if mount == Mount::Masonry { self.color } else { f.trim(t) });
        let (mut bottom, mut upper) = (top - band_height, top);
        let mut w = last - first;
        let mut panels = Vec::new();
        if edge.display.is_none() && w < REPEAT_AT {
            let v = self.volume;
            let n = v.holes.first().copied().unwrap_or(v.outline.len());
            let start = self.board(edge.edge, first, last);
            let heading = start.at.rotation;
            panels.push(start);
            // Do not carry a word around a square corner, across a step
            // in grade, a party wall, a lobby, or another tenant's sign.
            for (forward, allowed) in [(false, first == 0.), (true, last == self.width)] {
                if !allowed {
                    continue;
                }
                let mut i = edge.edge;
                let mut previous = heading;
                while panels.len() < n && w < 9. {
                    i = if forward { (i + 1) % n } else { (i + n - 1) % n };
                    let Ok(index) = v.fronts.binary_search_by_key(&i, |e| e.edge) else {
                        break;
                    };
                    let next = &v.fronts[index];
                    let Some([owner, k]) = next.display else { break };
                    if !std::ptr::eq(&v.fronts[owner].shops[k].tenant, t) || next.end - next.start >= REPEAT_AT {
                        break;
                    }
                    let length = v.outline[i].distance(v.outline[v.next(i)]);
                    let panel = self.board(i, 0., length);
                    let rotation = panel.at.rotation;
                    if rotation.angle_between(heading) > 1.16 || rotation.angle_between(previous) > 0.77 {
                        break;
                    }
                    let (_, hi, h) = band(f, next, length, next.start, next.end, base);
                    let (a, b) = (bottom.max(hi - h), upper.min(hi));
                    if b - a < band_height * HEIGHT_LIMIT {
                        break;
                    }
                    (bottom, upper) = (a, b);
                    w += panel.length;
                    previous = rotation;
                    if forward {
                        panels.push(panel)
                    } else {
                        panels.insert(0, panel)
                    }
                }
            }
            if panels.len() == 1 {
                panels.clear();
            } else {
                w = panels.iter().map(|p| p.length).sum();
            }
        }
        let band = upper - bottom;
        // A name marks the entrance, even in a store that runs the
        // length of a block. The other bays can carry the window display.
        let centred = !panels.is_empty() || edge.display.is_some() || t.family == "bank";
        let span = if centred {
            w
        } else {
            let limit = if t.secondary.is_some() { 11.5 } else { 8.6 };
            w.min(if (t.seed / 19) % 3 == 1 { limit * 0.72 } else { limit })
        };
        let offset = if centred {
            0.
        } else {
            let delta = entry - (first + last) * 0.5;
            delta.clamp((span - w) * 0.5, (w - span) * 0.5)
        };
        // Leave a clear sight line past a projecting lantern when
        // approaching at an angle. Its bracket sits on the outside pier.
        let (w, offset) = if mount == Mount::Lantern {
            let inset = (span * 0.29).min(1.18);
            let side = if entry < (first + last) * 0.5 { 1. } else { -1. };
            (span - inset, offset + side * inset / 2.)
        } else {
            (span, offset)
        };
        // Let some of the board show. Vary the cap height independently
        // of the choice of typeface, even on centred or curved signs.
        let mut size = [0.72, 0.78, 0.84, 0.89][usize::from(t.seed / 43) % 4];
        // Only part of a curved fascia is face-on from any one approach.
        // Keep the strokes legible across its angled returns.
        if !panels.is_empty() {
            size = 0.96;
        }
        let mut label = |text: &'a str, x: f32, y: f32, width: f32, height: f32| {
            let x = x + offset;
            let mut path = panels.clone();
            let mut centre = w * 0.5 + x;
            for p in &mut path {
                p.centre = centre;
                p.at.translation.y = bottom + band * y;
                centre -= p.length;
            }
            self.out.signs.push(Sign {
                pose: place(
                    self.origin,
                    [(first + last) * 0.5 + x, bottom + band * y, OFFSET],
                    [1.; 3],
                ),
                width: width * 0.86,
                height: band * height * size,
                text,
                seed: t.seed,
                ink,
                setting: Setting::Line,
                path,
            });
        };
        if let Some(other) = &t.secondary
            && mount == Mount::Fascia
        {
            if (t.seed / 7) % 3 == 1 && w > 3.8 * band {
                label(other, 0., 0.65, w * 0.85, 0.51);
                label(&t.name, 0., 0.22, w * 0.9, 0.275);
            } else if w > 8. * band {
                label(&t.name, -w * 0.17, 0.5, w * 0.566, 0.79);
                label(other, w * 0.31, 0.5, w * 0.296, 0.72);
            } else {
                label(&t.name, 0., 0.69, w * 0.89, 0.42);
                label(other, 0., 0.278, w * 0.89, 0.321);
            }
        } else {
            let (align, size) = if centred || w < 2.4 {
                (0., 0.72)
            } else {
                match (t.seed / 3) % 5 {
                    0 => (0.07, 0.58),
                    1 => (0., 0.72),
                    2 => (-0.075, 0.61),
                    3 => (0., 0.68),
                    _ => (0.044, 0.52),
                }
            };
            let side = if entry < (first + last) * 0.5 { -1. } else { 1. };
            let shift = side * align * w;
            let rise = if centred { 0.5 } else { 0.5 + align * 0.75 };
            label(&t.name, shift, rise, w * 0.87 - 2. * shift.abs(), size);
        }
    }
}

#[derive(PartialEq, Eq, Clone, Copy)]
pub(super) enum Mount {
    Fascia,
    Awning,
    Glass,
    Hanging,
    Board,
    Masonry,
    Tent,
    Lantern,
    SecondOnGlass,
    Theatre,
}

impl Mount {
    pub(super) fn for_shop(
        t: &Tenant,
        returning: bool,
        w: f32,
        span: f32,
        clearance: f32,
        band: f32,
        food: bool,
    ) -> Self {
        // Keep a continuous line across facets of a curved front.
        if returning || t.name.trim().is_empty() || w < 2.4 {
            return Self::Fascia;
        }
        let choice = t.seed % 12;
        if let Some(other) = &t.secondary {
            // Stack only ideographs that can stand upright without
            // shaping punctuation or breaking up a Latin word.
            let upright = (2..=6).contains(&other.graphemes(true).count())
                && other
                    .chars()
                    .all(|c| matches!(c as u32, 0x3400..=0x4dbf | 0x4e00..=0x9fff));
            return match choice {
                1 | 6 | 9 if other.graphemes(true).count() <= 12 && span > 1.55 => Self::SecondOnGlass,
                2 | 4 | 7 if upright && clearance > 3.28 => Self::Lantern,
                0 | 2 | 5 | 7 | 10 if clearance > 3.42 && w >= 3.8 => Self::Tent,
                _ => Self::Fascia,
            };
        }
        if band < 0.36 && span > 1.42 && !t.venue() && !t.repair_shop() {
            return Self::Glass;
        }
        if t.theatre() && w >= 3.7 && band >= 0.46 && clearance - band >= 2.19 {
            return Self::Theatre;
        }
        if t.family == "bank" {
            return if choice % 3 == 0 { Self::Fascia } else { Self::Masonry };
        }
        if t.venue() || (t.repair_shop() && w >= 5.1) {
            return if choice % 3 == 0 { Self::Masonry } else { Self::Fascia };
        }
        let short = t.name.graphemes(true).count() <= 20;
        match choice {
            0 | 10 if clearance > 3.42 && w >= 3.8 && (food || choice == 10) => Self::Tent,
            0 | 2 | 10 if clearance > 2.93 && w >= 2.75 && (food || choice != 10) => Self::Awning,
            1 | 9 if short && span > 1.55 && (!food || choice == 9) => Self::Glass,
            3 | 6 if short && span > 1.46 && clearance > 2.95 => Self::Hanging,
            7 | 8 if band > 0.57 => Self::Board,
            5 | 11 => Self::Masonry,
            _ => Self::Fascia,
        }
    }
}

impl<'a> Wall<'a, '_> {
    fn lettering(
        &mut self,
        t: &'a Tenant,
        text: &'a str,
        ink: Ink,
        pose: Transform,
        width: f32,
        height: f32,
        setting: Setting,
    ) {
        self.out.signs.push(Sign {
            pose,
            width,
            height,
            text,
            setting,
            seed: t.seed,
            ink,
            path: Vec::new(),
        });
    }

    pub(super) fn glass_name(&mut self, t: &'a Tenant, mount: Mount, x: f32, sill: f32, head: f32, span: f32) {
        // The centre light of wide4-2 is a clear sheet at 64 mm depth.
        let s = (span * 0.42).min(1.33);
        let y = sill + (head - sill) * 0.56;
        let at = [x, y, -0.064 * self.depth / 1.35 + 0.005];
        let second = mount == Mount::SecondOnGlass;
        let text = if second {
            t.secondary.as_deref().unwrap()
        } else {
            &t.name
        };
        let curved =
            !second && (t.seed / 13) % 2 == 0 && (3..=14).contains(&text.graphemes(true).count()) && span > 1.72;
        let (key, setting, ink) = if curved {
            ("scroll", Setting::Arc, Ink::Fixed("ink-honey"))
        } else {
            ("decal", Setting::Print, Ink::Fixed("ink-chalk"))
        };
        let size = (head - sill).min(2.) * 0.5;
        self.part(key, at, [s, 0.98 * size, 1.]);
        self.lettering(
            t,
            text,
            ink,
            place(self.origin, at, [1.; 3]),
            1.52 * s,
            0.31 * size,
            setting,
        );
    }

    pub(super) fn mounted_name(
        &mut self,
        f: &Facade,
        t: &'a Tenant,
        mount: Mount,
        start: f32,
        w: f32,
        door: f32,
        head: f32,
        band: f32,
        clearance: f32,
    ) {
        let centre = |span: f32| door.clamp(start + span / 2., start + w - span / 2.);
        match mount {
            Mount::Theatre => {
                let span = (w - 0.32).min(7.8);
                let x = centre(span + 0.14);
                self.part("ticketCanopy", [x, head, 0.093], [span / 4., band / 0.73, 1.]);
                if self.level < 2 {
                    let at = place(self.origin, [x, head + band * 0.54, 1.547], [1.; 3]);
                    self.lettering(
                        t,
                        &t.name,
                        Ink::Fixed("ink-chalk"),
                        at,
                        span * 0.75,
                        band * 0.48,
                        Setting::Line,
                    );
                }
            }
            Mount::Tent => {
                let span = (w - 0.18).min(8.5);
                let x = centre(span + 0.16);
                let top = head + band - 0.08;
                self.painted("tent", [x, top, 0.107], [span / 4., 1., 1.], Some(f.cloth()));
                if self.level < 2 {
                    // Follow the authored fall from the top rail down to
                    // the welt. The valance hangs plumb under the slope.
                    let mut at = place(self.origin, [x, top - 0.385, 0.738], [1.; 3]);
                    at.rotate_local_x(-0.50f32.atan2(0.78));
                    let face = t.secondary.as_deref().unwrap_or(&t.name);
                    self.lettering(t, face, Ink::Over(f.cloth()), at, span * 0.72, 0.51, Setting::Print);
                    if t.secondary.is_some() {
                        let at = place(self.origin, [x, top - 0.96, 0.991], [1.; 3]);
                        self.lettering(t, &t.name, Ink::Over(f.cloth()), at, span * 0.76, 0.22, Setting::Print);
                    }
                }
            }
            Mount::Lantern if self.level < 2 => {
                let x = if door < start + w / 2. {
                    start + 0.13
                } else {
                    start + w - 0.13
                };
                let height = (clearance - 2.28).min(1.5);
                let y = head + band - 0.07 - height * 0.5;
                self.part("lantern", [x, y, 0.096], [1., height / 1.5, 1.]);
                for side in [-1., 1.] {
                    let mut at = place(self.origin, [x + side * 0.079, y, 0.846], [1.; 3]);
                    at.rotate_local_y(side * std::f32::consts::FRAC_PI_2);
                    self.lettering(
                        t,
                        t.secondary.as_deref().unwrap(),
                        Ink::Over("ink-wine"),
                        at,
                        0.388,
                        height * 0.82,
                        Setting::Column,
                    );
                }
            }
            Mount::Awning => {
                let span = (w - 0.18).min(7.6);
                let x = centre(span + 0.16);
                let top = head + 0.54 * band;
                self.painted("valance", [x, top, 0.108], [span / 4., 1., 1.], Some(f.cloth()));
                if self.level < 2 {
                    let at = place(self.origin, [x, top - 0.506, 1.132], [1.; 3]);
                    self.lettering(t, &t.name, Ink::Over(f.cloth()), at, span * 0.76, 0.237, Setting::Print);
                }
            }
            Mount::Hanging if self.level < 2 => {
                // Mount on the pier beside the entrance. A rigid sign
                // reads from either approach, without mirrored writing.
                let x = door + if door < start + w / 2. { 0.89 } else { -0.89 };
                let y = head + band * 0.20;
                self.part("hanging", [x, y, 0.096], [1.; 3]);
                for side in [-1., 1.] {
                    let mut at = place(self.origin, [x + side * 0.048, y, 0.936], [1.; 3]);
                    at.rotate_local_y(side * std::f32::consts::FRAC_PI_2);
                    self.lettering(t, &t.name, Ink::Over("iron"), at, 0.94, 0.36, Setting::Print);
                }
            }
            Mount::Board if self.level < 2 => {
                let width = (w * 0.78).min(5.8);
                let x = centre(width + 0.12);
                let y = head + band * 0.5;
                self.part("frameBoard", [x, y, 0.084], [width / 2.86, band / 0.67, 1.]);
                self.lettering(
                    t,
                    &t.name,
                    Ink::Over("boardSand"),
                    place(self.origin, [x, y, 0.142], [1.; 3]),
                    width * 0.75,
                    band * 0.46,
                    Setting::Line,
                );
            }
            _ => {}
        }
    }
}
