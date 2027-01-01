//! Layout is purely local. Every part and letter is a handle in the same
//! Blender kit, including the roof, which uses two unit right triangles.
use super::{Facade, Front, Tenant, Volume};
use bevy::prelude::*;

mod room;
mod signs;
use signs::Mount;
pub(super) use signs::{Ink, Setting, Sign};

#[derive(Debug, PartialEq)]
pub(super) struct Part {
    pub key: String,
    pub at: Transform,
    // Only the cloth of a canopy or the face of a letter changes paint.
    // The hardware, trim and binding keep their Blender materials.
    pub paint: Option<&'static str>,
}

#[derive(Default)]
pub(super) struct Layout<'a> {
    pub parts: Vec<Part>,
    pub rooms: Vec<(std::ops::Range<usize>, super::Portal)>,
    pub signs: Vec<Sign<'a>>,
}

fn frame(p: Vec2, axis: Vec2) -> Transform {
    Transform::from_xyz(p.x, 0., -p.y).with_rotation(Quat::from_rotation_y(axis.y.atan2(axis.x)))
}

fn place(frame: Transform, xyz: [f32; 3], scale: [f32; 3]) -> Transform {
    Transform::from_translation(frame.transform_point(xyz.into()))
        .with_rotation(frame.rotation)
        .with_scale(scale.into())
}

struct Wall<'a, 'b> {
    out: &'b mut Layout<'a>,
    volume: &'a Volume,
    origin: Transform,
    width: f32,
    level: u8,
    foot: f32,
    depth: f32,
    color: &'static str,
    displays: Vec<Part>,
}

impl Layout<'_> {
    fn roof(&mut self, f: &Volume) {
        for t in f.roof.chunks_exact(3) {
            let mut p = [t[0], t[1], t[2]].map(|i| f.outline[i as usize]);
            // The longest edge always contains the foot of the altitude.
            let longest = (0..3)
                .max_by(|&i, &j| {
                    p[i].distance_squared(p[(i + 1) % 3])
                        .total_cmp(&p[j].distance_squared(p[(j + 1) % 3]))
                })
                .unwrap();
            p.rotate_left(longest);
            let [a, b, c] = p;
            let axis = (b - a).normalize();
            let foot = (c - a).dot(axis);
            let depth = axis.perp_dot(c - a);
            let at = frame(a + axis * foot, axis);
            for (key, span) in [("roofL", foot), ("roofR", a.distance(b) - foot)] {
                if span > 0.00001 && depth > 0. {
                    self.parts.push(Part {
                        key: key.into(),
                        at: place(at, [0., f.top, 0.], [span, 1., depth]),
                        paint: None,
                    });
                    // A raised volume has an exposed soffit. Turn the
                    // opposite triangle over, keeping positive scales.
                    if f.bottom > 0. {
                        let mut underside = place(at, [0., f.bottom, 0.], [span, 1., depth]);
                        underside.rotate_local_z(std::f32::consts::PI);
                        self.parts.push(Part {
                            key: if key == "roofL" { "roofR" } else { "roofL" }.into(),
                            at: underside,
                            paint: None,
                        });
                    }
                }
            }
        }
    }
}

impl Facade {
    fn stonework(&self) -> bool {
        matches!(self.style.as_str(), "classical" | "deco")
    }

    fn paint(&self) -> &'static str {
        match self.finish.as_str() {
            "brick" => return "brick",
            "slate" => return "slate",
            "plaster" => return "plaster",
            "chalk" => return "chalk",
            _ => {}
        }
        if self.cuteness > 0.77 && self.style == "victorian" {
            return "peach";
        }
        let colors = match self.style.as_str() {
            "victorian" => ["chalk", "plaster", "chalk", "peach", "slate"],
            "edwardian" => ["brick", "chalk", "brick", "plaster", "brick"],
            "deco" | "classical" => return "plaster",
            "timber" => ["boardMist", "boardSand", "boardGrey", "boardPine", "boardMist"],
            "commercial" => ["brick", "plaster", "brick", "slate", "brick"],
            _ => ["slate", "plaster", "chalk", "slate", "plaster"],
        };
        colors[(self.seed >> 3) as usize % colors.len()]
    }

    pub(super) fn layout(&self, level: u8) -> Layout<'_> {
        let mut out = Layout::default();
        let top = self.volumes.iter().map(|v| v.top).fold(0., f32::max);
        // A tower above a lower street block can be higher than the
        // mapped storey count suggests. Keep a plausible bay height
        // on individual setbacks without moving their floors or roofs.
        let pitch = (top / f32::from(self.floors)).clamp(2.4, if self.volumes.len() > 1 { 4.5 } else { 6. });
        for v in &self.volumes {
            out.roof(v);
            v.layout(self, &mut out, level, pitch);
        }
        out
    }
}

impl Volume {
    // Project a continuous trim line along successive public walls. Two
    // offset edges meet a distance depth * tan(turn / 2) beyond the
    // vertex. Limit sharp corners to the projection itself, and let
    // inside corners overlap. Never extend the trim onto a plain wall.
    fn joints(&self, edge: usize) -> [f32; 2] {
        let n = self.holes.first().copied().unwrap_or(self.outline.len());
        let axis = |i: usize| (self.outline[(i + 1) % n] - self.outline[i]).normalize();
        let joint = |i, j| {
            if self.fronts.binary_search_by_key(&i, |f| f.edge).is_err()
                || self.fronts.binary_search_by_key(&j, |f| f.edge).is_err()
            {
                return 0.;
            }
            let (a, b) = (axis(i), axis(j));
            (a.perp_dot(b) / (1. + a.dot(b)).max(0.001)).clamp(0., 1.)
        };
        [joint((edge + n - 1) % n, edge), joint(edge, (edge + 1) % n)]
    }

    fn layout<'a>(&'a self, f: &'a Facade, out: &mut Layout<'a>, level: u8, nominal: f32) {
        let high = self
            .fronts
            .iter()
            .flat_map(|front| front.grade.iter().copied())
            .fold(0., f32::max);
        // One horizontal datum within each street level volume. Preserve
        // every measured setback even if it falls between nominal floors.
        let estimate = (self.top / nominal).round().max(1.) as u8;
        let floors = if f.volumes.len() == 1 { f.floors } else { estimate };
        // Compact upper floors can retain their windows on an incline.
        // Reserve the entrance headroom first, then fit the mapped rows.
        let min_pitch = if floors <= 3 { 2.30 } else { 2.40 };
        let rows = (floors - 1).min(((self.top - high - 2.95) / min_pitch).floor() as u8);
        let base = if rows == 0 {
            self.top
        } else {
            let pitch = (self.top - high) / f32::from(rows + 1);
            (high + (pitch + 0.52).clamp(3.1, 4.8)).min(self.top - min_pitch * f32::from(rows))
        };
        let color = f.paint();
        let mut fronts = self.fronts.iter().peekable();
        for (i, &a) in self.outline.iter().enumerate() {
            let delta = self.outline[self.next(i)] - a;
            let mut wall = Wall {
                volume: self,
                origin: frame(a, delta),
                out,
                width: delta.length(),
                level,
                foot: self.bottom,
                depth: 1.35,
                color,
                displays: Vec::new(),
            };
            if let Some(edge) = fronts.next_if(|front| front.edge == i) {
                wall.front(f, edge, base, rows, high);
            } else {
                wall.block(color, 0., self.bottom, 0., wall.width, self.top - self.bottom, 0.06);
                if level < 3 && self.windows.binary_search(&i).is_ok() {
                    let bottom = if self.bottom > 0. { self.bottom } else { base };
                    let rows = ((self.top - bottom) / nominal).round() as u8;
                    wall.window_banks(f, bottom, rows);
                } else if level < 3
                    && let Ok(k) = self.sides.binary_search_by_key(&i, |side| side.edge)
                {
                    // The rows continue those of the street, from the
                    // first that clears the neighbor's roof.
                    let bottom = if self.bottom > 0. { self.bottom } else { base };
                    let rows = ((self.top - bottom) / nominal).round();
                    let pitch = (self.top - bottom) / rows.max(1.);
                    let hidden = ((self.sides[k].foot - bottom) / pitch - 0.01).ceil().clamp(0., rows);
                    wall.window_banks(f, bottom + hidden * pitch, (rows - hidden) as u8);
                }
            }
        }
    }
}

impl Front {
    // A rolling shutter has a level sill. Every grade vertex under it
    // matters, including a short step between the ends and midpoint.
    fn garage_floor(&self, x: f32, span: f32, width: f32, head: f32) -> Option<f32> {
        if span < 2.61 {
            return None;
        }
        let (low, high) = self.grade_range(x, span, width);
        (high - low <= 0.19 && head - high >= 2.08).then_some(low)
    }

    fn grade_range(&self, x: f32, span: f32, width: f32) -> (f32, f32) {
        let a = self.ground(x, width);
        let b = self.ground(x + span, width);
        let (mut low, mut high) = (a.min(b), a.max(b));
        let spacing = width / (self.grade.len() - 1) as f32;
        for (i, &h) in self.grade.iter().enumerate() {
            let at = i as f32 * spacing;
            if at > x && at < x + span {
                low = low.min(h);
                high = high.max(h);
            }
        }
        (low, high)
    }

    fn ground(&self, x: f32, width: f32) -> f32 {
        let n = self.grade.len() - 1;
        let t = (x / width).clamp(0., 1.) * n as f32;
        let i = (t as usize).min(n - 1);
        self.grade[i] + (self.grade[i + 1] - self.grade[i]) * (t - i as f32)
    }
}

impl Facade {
    // The block selects one range of finishes and a matching piece of
    // dyed canvas. Different shops can weather to different values.
    fn trim(&self, t: &Tenant) -> &'static str {
        const TONES: [[&str; 3]; 6] = [
            ["trim-ink0", "trim-ink1", "trim-ink2"],
            ["trim-spruce0", "trim-spruce1", "trim-spruce2"],
            ["trim-earth0", "trim-earth1", "trim-earth2"],
            ["trim-marine0", "trim-marine1", "trim-marine2"],
            ["trim-oxblood0", "trim-oxblood1", "trim-oxblood2"],
            ["trim-stone0", "trim-stone1", "trim-stone2"],
        ];
        let shade = [0, 1, 1, 2][(usize::from(t.seed) / 7) % 4];
        TONES[self.block as usize % TONES.len()][shade]
    }
    fn cloth(&self) -> &'static str {
        [
            "cloth-ink",
            "cloth-spruce",
            "cloth-earth",
            "cloth-marine",
            "cloth-oxblood",
            "cloth-stone",
        ][self.block as usize % 6]
    }
}

impl Tenant {
    // Keep substantial fittings at their natural scale and leave sightlines
    // to the second row. Small stock can fill more than one slot per pane.
    fn focal_display(&self) -> bool {
        matches!(
            self.stock[0].as_str(),
            "herbal"
                | "cinema"
                | "playbills"
                | "flyers"
                | "portraits"
                | "session"
                | "booth"
                | "exhibit"
                | "sparring"
                | "curio"
                | "playroom"
                | "camera"
                | "nightlife"
                | "press"
                | "shared"
                | "drafts"
                | "consult"
                | "classroom"
                | "archive"
                | "rehab"
                | "clinic"
                | "vet"
                | "waiting"
                | "postcards"
                | "pumps"
                | "salad"
                | "spit"
                | "coldcase"
                | "motors"
                | "kitchen"
                | "listings"
                | "storage"
                | "tattoo"
                | "linens"
                | "spa"
                | "tailor"
                | "sofa"
                | "gallery"
                | "bicycle"
                | "yoga"
                | "arcade"
        )
    }

    fn salon(&self) -> bool {
        self.family == "hairdresser"
            && matches!(
                self.stock[0].as_str(),
                "hairdresser0" | "hairdresser1" | "salon" | "beauty" | "nails"
            )
    }

    fn drinks_counter(&self) -> bool {
        self.family == "bar" && matches!(self.stock[0].as_str(), "bar0" | "pumps")
    }

    // Off-sales and taprooms share a palette. Only the latter needs a bar.
    fn bottle_shop(&self) -> bool {
        self.family == "bar" && self.stock[0] == "bottles"
    }

    // These stores sell a range of goods from a shared shop floor.
    // Fabric rolls and workshop benches have their own spatial requirements.
    fn shop_floor(&self) -> bool {
        matches!(self.family.as_str(), "shop" | "clothing" | "pharmacy")
            && !self.stock.iter().any(|s| matches!(s.as_str(), "bolts" | "pickup"))
            && !matches!(self.stock[0].as_str(), "motors" | "workbench" | "arcade" | "billiards")
    }

    // A mixed assortment can share one broad window. Large equipment
    // and focal pieces need their own bay even with several kinds of stock.
    fn mixed_display(&self) -> bool {
        self.family == "shop" && self.shop_floor() && !self.focal_display() && self.stock.len() >= 3
    }

    fn display_index(&self, slot: usize) -> usize {
        // A resale or variety store needs the complete selection before
        // repeating a rack. Elsewhere retain a recurring focal piece.
        if self.shop_floor() {
            slot % self.stock.len()
        } else if slot % 2 == 0 || self.stock.len() == 1 {
            0
        } else {
            1 + (slot / 2) % (self.stock.len() - 1)
        }
    }

    fn merchandise(&self, i: usize) -> &str {
        match self.stock[i].as_str() {
            "accessories" if self.stock[0] == "rolls" => "rolls",
            "cutting" => "bolts",
            "bar1" if self.bottle_shop() => "grocery1",
            key => key,
        }
    }

    // Older surveys list an espresso machine as merchandise in both
    // coffee shops and breakfast rooms. It belongs on the staff side.
    fn coffee_or_breakfast(&self) -> bool {
        matches!(self.family.as_str(), "cafe" | "restaurant")
            && matches!(self.stock[0].as_str(), "espresso" | "cafe0" | "brunch" | "tea")
    }

    // A dispenser needs standing room in front of its controls. The
    // customer's side of a suite window is the inside of the building.
    fn at_window(&self) -> &str {
        if self.family == "bank" {
            "bank1"
        } else if self.drinks_counter() || matches!(self.stock[0].as_str(), "juice" | "bubble_tea") {
            "plants"
        } else if self.coffee_or_breakfast() {
            if self.stock.iter().any(|s| s == "pastries") {
                "pastries"
            } else {
                "plants"
            }
        } else {
            &self.stock[0]
        }
    }

    // One entrance desk serves a public office. The other windows show
    // self-service brochures or the shared work floor beyond reception.
    fn public_office(&self) -> Option<&'static str> {
        match self.stock[0].as_str() {
            "booth" => Some("stock-postcards"),
            "shared" => Some("stock-shared"),
            _ => None,
        }
    }

    fn backdrop(&self) -> &'static str {
        match self.stock[0].as_str() {
            "archive" | "consult" | "classroom" => "backStudy",
            "cinema" | "playbills" | "nightlife" | "flyers" | "session" | "arcade" | "billiards" | "tattoo" => {
                "backStage"
            }
            "drafts" | "press" | "motors" | "workbench" | "guitar" | "paint" | "storage" | "bicycle" => "backWorkshop",
            "booth" | "portraits" | "camera" | "exhibit" | "curio" | "playroom" | "sparring" | "herbal" | "jewels"
            | "spa" | "beauty" | "listings" | "linens" | "sofa" | "gallery" | "pottery" | "yoga" | "glasses"
            | "phones" | "kitchen" => "backGallery",
            "spit" | "salad" | "grill" | "rotisserie" | "catch" | "cheese" | "fresh" | "sushi" | "wok" => "backKitchen",
            "clothing0" | "clothing1" | "tailor" | "shoes" | "luggage" => "backAtelier",
            "rolls" | "bolts" => "backDrapes",
            "banchan" | "simmer" | "lodging" | "banquet" => "backDining",
            "brunch" | "pizza" | "pickup" | "tacos" | "sandwich" | "burgers" | "pasta" | "noodles" => "backCafe",
            "pumps" | "bottles" | "bar0" | "bar1" => "backCellar",
            "sweets" | "pastries" => "backHearth",
            "coldcase" | "postcards" | "tea" | "mail" => "backShop",
            "desks" | "computers" | "clinic" | "waiting" | "vet" | "rehab" | "shared" => "backStudio",
            _ => match self.family.as_str() {
                "cafe" | "bakery" | "bar" => "backCafe",
                "restaurant" => "backDining",
                "bank" | "office" | "hairdresser" | "gym" | "laundry" => "backStudio",
                _ => "backShop",
            },
        }
    }
    fn theatre(&self) -> bool {
        matches!(self.stock[0].as_str(), "cinema" | "playbills")
    }

    fn venue(&self) -> bool {
        matches!(
            self.stock[0].as_str(),
            "nightlife" | "playbills" | "flyers" | "session" | "cinema"
        )
    }

    fn check_in(&self) -> bool {
        self.family == "office"
            && matches!(
                self.stock[0].as_str(),
                "waiting" | "vet" | "clinic" | "rehab" | "consult"
            )
    }

    fn screened(&self) -> bool {
        self.check_in()
            || matches!(self.stock[0].as_str(), "playroom" | "classroom" | "spa" | "tattoo")
            || (self.family == "shop" && self.stock[0] == "accessories" && self.stock.iter().any(|s| s == "beauty"))
    }

    fn repair_shop(&self) -> bool {
        self.stock[0] == "motors" && self.stock.iter().any(|s| s == "workbench")
    }

    fn display_wall(&self, bay: usize) -> &'static str {
        let main = self.backdrop();
        if bay % 2 == 0 {
            return main;
        }
        match main {
            "backAtelier" => "backDrapes",
            "backKitchen" | "backCafe" => "backHearth",
            "backStage" => "backDrapes",
            "backWorkshop" if self.repair_shop() => "backWorkshop",
            "backShop" if !self.shop_floor() => "backShop",
            "backCellar" => "backDining",
            "backStudio" if self.family == "hairdresser" => "backGallery",
            _ => "backSlats",
        }
    }

    fn canopy(&self, food: bool, cuteness: f32) -> Option<&'static str> {
        let r = usize::from(self.seed);
        let key = match r % 13 {
            0 | 1 => "hood",
            2 | 3 => "awning",
            4 | 5 => "marquee",
            6 if food => "awning",
            7 if food || cuteness > 0.39 => "stripe3",
            8 if cuteness > 0.61 => "hood",
            9 if cuteness > 0.73 => "stripe3",
            _ => return None,
        };
        Some(key)
    }
}

impl<'a> Wall<'a, '_> {
    fn part(&mut self, name: &str, mut xyz: [f32; 3], mut scale: [f32; 3]) {
        // Blender lines a recess from zero to the opening height. Inset
        // the liner within the frame so that neither its oak floor nor
        // its ceiling is coplanar with the wall. Keep through glazing
        // and the level floor of a shared room at their own datums.
        if self.level < 2 {
            let height = match name {
                "wide4-2" | "wood4-2" | "steel4-2" => Some(2.59),
                "shallow2" | "splay2" | "lightDoor" => Some(3.13),
                "suiteWell" => Some(1.),
                "portal" => Some(2.74),
                _ => None,
            };
            if let Some(h) = height {
                const INSET: f32 = 0.008;
                xyz[1] += INSET;
                scale[1] -= 2. * INSET / h;
            }
        }
        // Compress the complete well on short, angled walls. Exterior
        // trim, signs and projecting canopies keep their original depth.
        if self.depth < 1.35
            && (name.starts_with("stock-")
                || name.starts_with("back")
                || matches!(
                    name,
                    "wide4-2"
                        | "wood4-2"
                        | "steel4-2"
                        | "shallow2"
                        | "splay2"
                        | "lightDoor"
                        | "suiteWell"
                        | "portal"
                        | "garageBay"
                        | "garageLift"
                        | "garageRoll"
                        | "screen"
                        | "privacy"
                        | "venueDoor"
                        | "venueBay"
                ))
        {
            scale[2] *= self.depth / 1.35;
        }
        self.painted(name, xyz, scale, None);
    }
    fn painted(&mut self, name: &str, xyz: [f32; 3], scale: [f32; 3], paint: Option<&'static str>) {
        self.out.parts.push(Part {
            key: name.into(),
            at: place(self.origin, xyz, scale),
            paint,
        });
    }
    fn block(&mut self, name: &'static str, x: f32, y: f32, z: f32, w: f32, h: f32, d: f32) {
        if w > 0.001 && h > 0.001 {
            let scale = [w, h, d.min(self.depth)];
            if name.starts_with("trim-") {
                self.painted("trim", [x, y, z], scale, Some(name));
            } else {
                self.part(name, [x, y, z], scale);
            }
        }
    }

    // Window posts meet both the end caps of the side walls and the
    // room's wainscot at the building line. Put the face of the joinery
    // in front of those caps, behind the metal rails. Keep its rear fixed.
    fn post(&mut self, color: &'static str, x: f32, width: f32, head: f32) {
        const PROJECTION: f32 = 0.014;
        self.block(
            color,
            x,
            self.foot,
            PROJECTION,
            width,
            head - self.foot,
            0.13 + PROJECTION,
        );
    }

    fn front(&mut self, f: &'a Facade, edge: &'a Front, base: f32, rows: u8, high: f32) {
        self.depth = edge.depth;
        let w = self.width;
        if self.level == 3 {
            self.block(self.color, 0., self.foot, 0., w, self.volume.top - self.foot, 0.06);
            if edge.display.is_some() || !edge.shops.is_empty() || !edge.suites.is_empty() {
                self.block(
                    "iron",
                    edge.start,
                    self.foot,
                    0.04,
                    edge.end - edge.start,
                    base - self.foot,
                    0.05,
                );
            }
            return;
        }
        self.block(self.color, 0., self.foot, 0., edge.start, base - self.foot, 0.06);
        self.block(
            self.color,
            edge.end,
            self.foot,
            0.,
            w - edge.end,
            base - self.foot,
            0.06,
        );
        if let Some([owner, index]) = edge.display {
            let tenant = &self.volume.fronts[owner].shops[index].tenant;
            self.shop(f, edge, tenant, edge.start, edge.end, base);
        } else if edge.shops.is_empty() && edge.suites.is_empty() {
            self.residential(edge, base, high);
        } else {
            // A broad, deep building with one street entrance under
            // several floors needs independent access upstairs. Use the
            // same narrow lobby as a mapped suite, without inventing a
            // tenant or taking space from any other mapped unit.
            let upstairs = rows >= 2
                && f.volumes.len() == 1
                && self.volume.fronts.len() == 1
                && edge.suites.is_empty()
                && edge.shops.len() == 1
                && edge.end - edge.start >= 14.
                && edge.depth >= 1.35
                && self
                    .volume
                    .available_depth(edge.edge, edge.start + 0.11, edge.end - 0.11)
                    >= room::MIN_DEPTH;
            let mut start = edge.start;
            for shop in &edge.shops {
                let end = if upstairs { shop.end - 1.65 } else { shop.end };
                self.shop(f, edge, &shop.tenant, start, end, base);
                start = end;
            }
            if upstairs || !edge.suites.is_empty() {
                self.lobby(f, edge, start, base);
            }
        }
        // Shallow displays on the same wall share an opening test
        // and an across-street batch, including the shared lobby.
        if !self.displays.is_empty() {
            let start = self.out.parts.len();
            self.out.parts.append(&mut self.displays);
            self.portal(start, edge.start, edge.end - edge.start, self.foot, base - self.foot);
        }
        if rows > 0 {
            self.upstairs(f, edge, base, rows);
            if let Some([start, end]) = edge.gallery {
                let n = ((end - start) / 2.4).round().clamp(1., 64.) as usize;
                let step = (end - start) / n as f32;
                for i in 0..n {
                    self.part("timberRail", [start + step * i as f32, base, 0.], [step / 2.4, 1., 1.]);
                }
                for x in [start, end - 0.124] {
                    self.part("timberEnd", [x, base, 0.], [1.; 3]);
                }
            }
        }
        // On a shortened shop the head rail already caps the wall.
        // A second cornice would hang over the letters or the door.
        if rows == 0
            && (!edge.shops.is_empty() || edge.display.is_some())
            && edge.grade.iter().any(|grade| self.volume.top - grade < 2.86)
        {
            return;
        }
        let [l, r] = self.volume.joints(edge.edge);
        if f.style == "timber" {
            let n = (w / 3.2).round().clamp(1., 64.) as usize;
            let start = -l * 0.6;
            let step = (w + (l + r) * 0.6) / n as f32;
            for i in 0..n {
                self.part(
                    "timberEave",
                    [start + step * i as f32, self.volume.top, 0.],
                    [step / 3.2, 1., 1.],
                );
            }
        } else if f.stonework() && rows > 0 {
            self.part(
                "belt",
                [-l * 0.32, self.volume.top - 0.35, 0.011],
                [w + (l + r) * 0.32, 1., 1.],
            );
        } else if matches!(f.style.as_str(), "victorian" | "edwardian") {
            let depth = 0.08 + [0.652, 0.58, 0.17][self.level as usize];
            self.part(
                "crownLR",
                [-l * depth, self.volume.top - 0.46, 0.08],
                [w + (l + r) * depth, 0.5, 1.],
            );
        } else {
            self.block(
                "slate",
                -l * 0.12,
                self.volume.top - 0.14,
                0.12,
                w + (l + r) * 0.12,
                0.14,
                0.18,
            );
        }
    }

    // A bank reuses one authored cluster of three bays instead of
    // creating a separate entity for every frame on every tall wall.
    fn window_banks(&mut self, f: &Facade, base: f32, rows: u8) {
        if rows == 0 || self.width < 1.2 || self.volume.top - base < 2.2 {
            return;
        }
        let pitch = (self.volume.top - base) / f32::from(rows);
        let treatment = match f.style.as_str() {
            "deco" => "fluted",
            "classical" => "arcade",
            "victorian" | "edwardian" => "pier",
            "modern" if f.seed % 2 == 0 || f.finish == "slate" => "ribbon",
            "commercial" if self.color == "brick" => "pier",
            _ => "grid",
        };
        if f.stonework() && self.volume.bottom > 0. {
            self.part("belt", [0., self.volume.top - 0.35, 0.011], [self.width, 1., 1.]);
        }
        let columns = (self.width / 9.6).round().max(1.);
        let step = self.width / columns;
        let mut row = 0;
        while row < rows {
            let n = if row + 3 <= rows { 3 } else { 1 };
            let kind = if treatment == "arcade" && row > 0 {
                "pier"
            } else {
                treatment
            };
            let key = format!("{kind}{n}");
            for col in 0..columns as usize {
                self.part(
                    &key,
                    [col as f32 * step, base + f32::from(row) * pitch, 0.],
                    [step / 9.6, pitch / 3.5, 1.],
                );
            }
            row += n;
        }
    }

    fn upstairs(&mut self, f: &Facade, edge: &'a Front, base: f32, rows: u8) {
        let w = self.width;
        let pitch = (self.volume.top - base) / rows as f32;
        let historic = matches!(f.style.as_str(), "victorian" | "edwardian") || self.color == "brick";
        if f.stonework() {
            let [l, r] = self.volume.joints(edge.edge);
            self.part("belt", [-l * 0.32, base - 0.103, 0.052], [w + (l + r) * 0.32, 0.83, 1.]);
        }
        let columns = (w / if self.color == "brick" { 2.66 } else { 3.4 }).round().max(1.) as usize;
        let step = w / columns as f32;
        if historic {
            let [l, r] = self.volume.joints(edge.edge);
            self.block("slate", -l * 0.12, base - 0.02, 0.12, w + (l + r) * 0.12, 0.17, 0.16);
        }
        // Keep the original architecture, column count and openings. Only
        // replace the glass where a mapped upstairs tenant fits. The well
        // must stay inside the same safe strip as a ground-floor display.
        let active = self.level < 2
            && edge.suites.iter().any(|s| {
                s.level
                    .is_some_and(|l| l.fract() == 0. && (1. ..=f32::from(rows)).contains(&l))
            });
        if !active {
            self.block(self.color, 0., base, 0., w, self.volume.top - base, 0.06);
            if f.floors > 7 || f.stonework() {
                self.window_banks(f, base, rows);
                return;
            }
        }
        for k in 0..rows {
            let y = base + k as f32 * pitch;
            let mut units = edge.suites.iter().filter(|s| s.level == Some(f32::from(k + 1)));
            let mut left = 0.;
            for c in 0..columns {
                let x = step * (c as f32 + 0.5);
                let escape = historic && rows >= 2 && columns >= 3 && c == columns / 2;
                let suite = if active && !escape && x - step * 0.44 >= edge.start && x + step * 0.44 <= edge.end {
                    units.next().map(|s| &s.tenant)
                } else {
                    None
                };
                let opening;
                if f.style == "timber" && step >= 1.7 {
                    // Tall sheds have wall above their windows, even with only one mapped loft.
                    let sash = if pitch > 4.15 { 3.5 } else { pitch };
                    if pitch > sash {
                        self.part("loftVent", [x, y + sash, 0.], [step / 3.2, (pitch - sash) / 1.6, 1.]);
                    }
                    let scale = [step / 3.2, sash / 3.12, 1.];
                    opening = (scale[0] * 1.68, y + scale[1] * 0.661, scale[1] * 1.72);
                    let key = if suite.is_some() {
                        "loftRoom"
                    } else if (usize::from(f.seed) + 2 * c + 5 * usize::from(k)) % 9 < 4 {
                        "loftBlind"
                    } else {
                        "loftPair"
                    };
                    self.part(key, [x, y, 0.], scale);
                } else if historic
                    && step >= 2.34
                    && !escape
                    && self.color != "brick"
                    && (f.style == "victorian" || c == 0 || c + 1 == columns)
                {
                    let depth = if f.style == "victorian" { 0.92 } else { 0.64 };
                    let variation = (usize::from(f.seed) + 3 * c + 5 * usize::from(k)) % 9;
                    let key = if suite.is_some() {
                        "suiteBay"
                    } else if self.level >= 2 || variation < 4 {
                        "baySolo"
                    } else if variation < 6 {
                        "bayBlind"
                    } else {
                        "bayDrapes"
                    };
                    opening = (step * 0.83, y + pitch * 0.22, pitch * 0.60);
                    self.part(key, [x, y, 0.], [step * 0.88 / 3.36, pitch / 3.16, depth]);
                } else if step < 2.34 || self.color == "brick" || historic && f.seed % 3 == 0 {
                    let scale = [(step * 0.56 / 1.19).min(1.38), pitch / 3.16, 1.];
                    let at = [x, y + pitch * 0.19, 0.208];
                    opening = (scale[0] * 1.18, at[1], scale[1] * 1.763);
                    self.part(if suite.is_some() { "suiteSash" } else { "sash" }, at, scale);
                    self.part("fanlight", at, scale);
                    let variation = (usize::from(f.seed) + c * c + 3 * c + usize::from(k) * 5) % 7;
                    if suite.is_none() && variation < 4 {
                        self.part(if variation < 2 { "curtain" } else { "blind" }, at, scale);
                    }
                } else {
                    let shade = (usize::from(f.seed) + 5 * c + 2 * c * c + 7 * usize::from(k)) % 11 < 4;
                    let (unit, nominal) = match (historic, shade) {
                        (true, false) => ("pair", 1.92),
                        (true, true) => ("shadePair", 1.92),
                        (false, false) => ("trio", 2.39),
                        (false, true) => ("shadeTrio", 2.39),
                    };
                    opening = (step * 0.714, y + pitch * 0.19, pitch * 0.589);
                    let unit = match (suite.is_some(), historic) {
                        (true, true) => "suitePair",
                        (true, false) => "suiteTrio",
                        _ => unit,
                    };
                    self.part(
                        unit,
                        [x, y + pitch * 0.19, 0.21],
                        [step * 0.72 / nominal, pitch / 3.16, 1.],
                    );
                }
                if let Some(tenant) = suite {
                    let (width, bottom, height) = opening;
                    let start = x - width * 0.5;
                    self.block(self.color, left, y, 0., start - left, pitch, 0.06);
                    self.block(self.color, start, y, 0., width, bottom - y, 0.06);
                    self.block(
                        self.color,
                        start,
                        bottom + height,
                        0.,
                        width,
                        y + pitch - bottom - height,
                        0.06,
                    );
                    left = start + width;
                    self.part("suiteWell", [x, bottom, 0.], [width, height, 1.]);
                    self.part(tenant.backdrop(), [x, bottom, 0.], [width / 2.54, height / 2.59, 1.]);
                    let s = (width / 1.24).min(height / 2.16).min(1.);
                    self.part(&format!("stock-{}", tenant.at_window()), [x, bottom, 0.], [s; 3]);
                }
                if escape {
                    self.part("landing", [x, y + 0.18, 0.24], [1., pitch / 3.16, 1.]);
                    if k + 1 < rows {
                        self.part("stairR", [x, y + 0.18, 0.24], [1., pitch / 3.16, 1.]);
                    }
                }
            }
            if active {
                self.block(self.color, left, y, 0., w - left, pitch, 0.06);
            }
        }
    }

    fn plaque(&mut self, tenant: &'a Tenant, x: f32, y: f32, z: f32, width: f32, height: f32) {
        let mut label = |text: &'a str, center: f32, span: f32| {
            if text.trim().is_empty() {
                return;
            }
            self.out.signs.push(Sign {
                pose: place(self.origin, [center, y, z], [1.; 3]),
                width: span,
                height,
                text,
                seed: tenant.seed,
                ink: Ink::Over("iron"),
                setting: Setting::Line,
                path: Vec::new(),
            });
        };
        if let Some(other) = &tenant.secondary {
            label(&tenant.name, x - width * 0.18, width * 0.62);
            label(other, x + width * 0.33, width * 0.31);
        } else {
            label(&tenant.name, x, width);
        }
    }

    // Keep every upper storey continuous around the building. Where the
    // street drops, admit daylight in the extra headroom below that datum.
    // A fall across a row never stretches an individual window.
    fn high_lights(&mut self, f: &Facade, start: f32, width: f32, top: f32, base: f32) {
        if width < 1.62 || f.floors < 2 || base - top < 2.32 {
            return;
        }
        let traditional = matches!(f.style.as_str(), "victorian" | "edwardian") || self.color == "brick";
        let (key, unit) = if traditional { ("pair", 1.92) } else { ("trio", 2.39) };
        let n = (width / 3.1).round().clamp(1., 36.) as usize;
        let step = width / n as f32;
        let rows = ((base - top) / 2.69).floor().clamp(1., 6.) as usize;
        let pitch = ((base - top) / rows as f32).min(3.25);
        let h = (pitch * 0.62).min(1.87);
        for j in 0..rows {
            let y = base - (j as f32 + 0.5) * pitch - h * 0.5;
            for k in 0..n {
                self.part(
                    key,
                    [start + (k as f32 + 0.5) * step, y, 0.21],
                    [step * 0.72 / unit, h / 1.87, 1.],
                );
            }
        }
    }

    // Beyond the reception desk, a long street-facing office is a run
    // of work rooms, light screens and sheltered glazing. Keep the
    // entrances to ground-floor suites and their individual signs clear.
    fn office_bay(&mut self, mid: f32, sill: f32, scale: [f32; 3], bay: usize, private: bool) {
        let (wall, plant) = match bay % 9 {
            0 | 1 | 5 | 8 => ("screen", false),
            2 | 3 => ("backSlats", true),
            4 | 6 => ("backStudy", false),
            _ => ("backGallery", true),
        };
        self.part(wall, [mid, sill, 0.], scale);
        if wall == "screen" {
            return;
        }
        if private || bay % 3 == 0 {
            self.part("privacy", [mid, sill, 0.], scale);
        }
        if plant && self.depth >= 1.35 && scale[0] > 0.56 {
            let offset = if bay % 2 == 0 { 0.21 } else { -0.21 };
            let s = scale[0].min(0.86).min(scale[1]);
            self.part(
                if bay % 3 == 1 { "pottedSnake" } else { "pottedFig" },
                [mid + offset * scale[0], sill, -0.56],
                [s; 3],
            );
        }
    }

    // A shared doorway serves upper floors, indoor rooms and businesses
    // with insufficient street width. Only the last group trades through
    // the street windows. List every mapped occupant at eye level.
    fn lobby(&mut self, f: &Facade, edge: &'a Front, start: f32, base: f32) {
        let width = edge.end - start;
        let pier = 0.116;
        if width < 2.398 {
            let mid = start + width / 2.;
            let grade = edge.ground(mid, self.width);
            let top = (base - 0.14).min(grade + 3.12);
            self.block(self.color, start, self.foot, 0., width, grade - self.foot, 0.73);
            self.block(self.color, start, top, 0., width, base - top, 0.09);
            self.part("lightDoor", [mid, grade, 0.], [width / 1.65, (top - grade) / 3.13, 1.]);
            self.directory(edge, start, width);
            return;
        }
        let dw = (width * 0.34).clamp(1.07, 1.65);
        let door = start + pier + dw * 0.5;
        let grade = edge.ground(door, self.width);
        let top = (base - 0.15).min(grade + 3.17);
        self.post(self.color, start, pier, base);
        self.block(self.color, start + pier, self.foot, 0., dw, grade - self.foot, 0.92);
        self.block(self.color, start + pier, top, 0., dw, base - top, 0.13);
        self.part("lightDoor", [door, grade, 0.], [dw / 1.65, (top - grade) / 3.13, 1.]);
        let left = start + pier + dw;
        let space = edge.end - left;
        let passages = (space / 2.72).round().clamp(1., 36.) as usize;
        let step = (space - pier) / passages as f32;
        let span = step - pier;
        let shared: Vec<_> = edge
            .suites
            .iter()
            .filter(|s| s.level == Some(0.))
            .map(|s| &s.tenant)
            .collect();
        let n = shared.len();
        self.post(self.color, edge.end - pier, pier, base);
        for i in 0..passages {
            let x = left + i as f32 * step;
            let mid = x + pier + span * 0.5;
            let ground = edge.ground(mid, self.width);
            let sill = ground + 0.37;
            let head = (base - 0.54).min(ground + 2.87);
            self.post(self.color, x, pier, base);
            self.block(self.color, x + pier, head, 0., span, base - head, 0.13);
            self.high_lights(f, x, step, head + 0.54, base);
            self.block(self.color, x + pier, self.foot, 0., span, sill - self.foot, 1.22);
            let scale = [span / 2.54, (head - sill) / 2.59, 1.];
            self.part("wide4-2", [mid, sill, 0.], scale);
            if self.level >= 2 {
                continue;
            }
            let contents = self.out.parts.len();
            let first = i * n / passages;
            let last = (i + 1) * n / passages;
            if first < last {
                let count = last - first;
                let cell = span / count as f32;
                self.part(shared[first].backdrop(), [mid, sill, 0.], scale);
                for (j, t) in shared[first..last].iter().enumerate() {
                    let center = x + pier + (j as f32 + 0.5) * cell;
                    let s = (cell / 1.24).min((head - sill) / 2.16).min(1.);
                    self.part(&format!("stock-{}", t.at_window()), [center, sill, 0.], [s; 3]);
                    let h = (base - head - 0.11).clamp(0.26, 0.51);
                    self.block(f.trim(t), center - cell * 0.5, head, 0.098, cell, h, 0.14);
                    self.plaque(t, center, head + h * 0.5, 0.11, cell * 0.93, h * 0.72);
                }
            } else if i == 0 {
                self.part("backStudio", [mid, sill, 0.], scale);
                let s = (span / 1.24).min((head - sill) / 2.16).min(1.);
                self.part("stock-reception", [mid, sill, 0.], [s; 3]);
            } else {
                self.office_bay(mid, sill, scale, i + usize::from(f.seed), false);
            }
            self.collect_display(contents);
        }
        self.directory(edge, left + pier, span);
    }

    fn directory(&mut self, edge: &'a Front, start: f32, span: f32) {
        if self.level == 0 {
            let names: Vec<_> = edge
                .suites
                .iter()
                .map(|s| &s.tenant)
                .filter(|t| !t.name.trim().is_empty())
                .collect();
            if names.is_empty() {
                return;
            }
            let columns = names.len().div_ceil(10).min((span / 1.26).floor().max(1.) as usize);
            let rows = names.len().div_ceil(columns);
            let w = (span * 0.92).min(1.35 * columns as f32);
            let h = (0.237 * rows as f32 + 0.18).min(1.44);
            let x = start + 0.035 + w * 0.5;
            let y = edge.ground(x, self.width) + 1.34 - h / 2.;
            self.part("directory", [x, y, 0.103], [w, h, 1.]);
            let dx = w * 0.89 / columns as f32;
            let dy = h * 0.80 / rows as f32;
            for (j, t) in names.iter().enumerate() {
                let sx = x - w * 0.445 + dx * ((j / rows) as f32 + 0.5);
                let sy = y + h * 0.9 - dy * ((j % rows) as f32 + 0.5);
                self.plaque(t, sx, sy, 0.172, dx * 0.96, dy * 0.82);
            }
        }
    }

    fn residential(&mut self, edge: &Front, base: f32, high: f32) {
        let w = edge.end - edge.start;
        let n = (w / 2.85).round().max(1.) as usize;
        let step = w / n as f32;
        let entry = if edge.edge == 0 && step >= 1.058 {
            let x = edge.start + (n / 2) as f32 * step + step / 2.;
            let dw = 1.65f32.min(step - 0.16);
            let left = x - dw / 2.;
            let ground = edge.grade_range(left, dw, self.width).1 + 0.04;
            let head = (ground + 2.94).min(base - 0.13);
            // One continuous course over the doorway avoids a differently
            // scaled patch of siding in the middle of the wall.
            self.block(self.color, edge.start, head, 0., w, base - head, 0.07);
            self.block(
                self.color,
                edge.start,
                self.foot,
                0.,
                left - edge.start,
                head - self.foot,
                0.07,
            );
            self.block(
                self.color,
                left + dw,
                self.foot,
                0.,
                edge.end - left - dw,
                head - self.foot,
                0.07,
            );
            self.block("plaster", left, self.foot, 0., dw, ground - self.foot, 0.83);
            self.part("portal", [x, ground, 0.], [dw / 1.65, (head - ground) / 2.74, 1.]);
            Some(head)
        } else {
            self.block(self.color, edge.start, self.foot, 0., w, base - self.foot, 0.07);
            None
        };
        // Continue one floor grid around the volume. A hill can expose
        // another storey downhill, but never tilt an individual row.
        let sill = high + 0.61;
        let height = (base - sill - 0.28).min(2.20);
        let pitch = 3.0;
        for j in 0..n {
            let a = edge.start + j as f32 * step;
            let x = a + step / 2.;
            let clear = if let Some(head) = entry.filter(|_| j == n / 2) {
                head + 0.72
            } else {
                // Include the projecting sill in the sidewalk clearance.
                edge.grade_range(a, step, self.width).1 + 0.30
            };
            let mut y = sill;
            while y >= clear {
                self.part("pair", [x, y, 0.21], [step * 0.72 / 1.92, height / 1.87, 1.]);
                y -= pitch;
            }
        }
    }

    fn shop(&mut self, f: &Facade, edge: &Front, t: &'a Tenant, start: f32, end: f32, base: f32) {
        let w = end - start;
        let color = f.trim(t);
        let (high, top, band) = signs::band(f, edge, self.width, start, end, base);
        let head = top - band;
        let returning = edge.display.is_some();
        let historic = matches!(f.style.as_str(), "victorian" | "edwardian") || self.color == "brick";
        let seed = usize::from(t.seed);
        let narrow = w < 3.65;
        let compact = !returning && w < 2.398;
        let pier = if w < 2.398 {
            0.06
        } else if narrow {
            0.112
        } else if historic {
            0.201
        } else {
            0.152
        };
        let service = t.repair_shop() && w >= 5.1;
        let venue = t.venue();
        let theatre = venue && w >= 6.8;
        let dw = if returning {
            0.
        } else if compact {
            w - 2. * pier
        } else if service {
            1.31
        } else if theatre {
            2.46
        } else {
            (w * 0.37).clamp(1.07, 1.65)
        };
        let windows = if compact {
            0
        } else {
            let bay_width = if service { 3.68 } else { 2.62 };
            ((w - dw) / bay_width).round().clamp(1., 36.) as usize
        };
        let n = windows + usize::from(!returning);
        let mut door = if returning {
            n
        } else if service {
            if seed % 2 == 0 { 0 } else { n - 1 }
        } else if theatre || (t.family == "bank" && windows >= 2) {
            n / 2
        } else {
            match seed % 5 {
                0 | 1 => 0,
                2 | 3 => n - 1,
                _ => n / 2,
            }
        };
        let span = (w - dw - (n + 1) as f32 * pier) / windows.max(1) as f32;
        let food = !venue && !t.bottle_shop() && matches!(t.family.as_str(), "cafe" | "restaurant" | "bakery" | "bar");
        let mount = Mount::for_shop(t, returning, w, span, top - high, band, food);
        let entrance = |bay: usize| start + pier + bay as f32 * (pier + span) + dw * 0.5;
        let pair = !returning && windows == 1 && span >= 2.48 && t.mixed_display();
        let secured = pair && t.stock[0] == "jewels";
        // Fit one continuous floor behind as many panes as possible.
        // The map assigns a tenant to the frontage. The entrance within
        // it is inferred, so move it with the room if a corner cuts in.
        // Keep the seeded entrance on a steep hill rather than moving
        // access to another level of the street.
        let room = t.plan().and_then(|plan| {
            if self.level > 1 || edge.depth < 1.35 || windows == 0 {
                return None;
            }
            let trim = if returning || t.order_counter() || t.family == "bank" {
                windows.saturating_sub(2)
            } else if t.shop_floor() {
                windows.saturating_sub(3).min(8)
            } else {
                windows.saturating_sub(2).min(8)
            };
            let pitch = span + pier;
            let slope = (edge.ground(start, self.width) - edge.ground(end, self.width)).abs();
            for skipped in 0..=trim {
                for left in 0..=skipped {
                    let right = windows - (skipped - left);
                    let a = start + left as f32 * pitch;
                    let b = end - (windows - right) as f32 * pitch;
                    let closest = door.clamp(left, right);
                    let uphill = if edge.ground(a, self.width) > edge.ground(b, self.width) {
                        left
                    } else {
                        right
                    };
                    let fit = |bay| self.room(edge, a, b, head, pier, entrance(bay));
                    let moved = !returning && slope <= 0.45;
                    if !returning && !moved && closest != door {
                        continue;
                    }
                    let candidate = fit(closest).map(|r| (r, closest)).or_else(|| {
                        (moved && closest != uphill)
                            .then(|| fit(uphill).map(|r| (r, uphill)))
                            .flatten()
                    });
                    if let Some((r, bay)) = candidate {
                        if !returning {
                            door = bay;
                        }
                        return Some((left..right + usize::from(!returning), r, plan));
                    }
                }
            }
            None
        });
        let entry_x = entrance(door);
        let on_glass = matches!(mount, Mount::Glass | Mount::Hanging | Mount::SecondOnGlass);
        let canopy = if !service
            && !venue
            && !t.screened()
            && edge.gallery.is_none()
            && matches!(mount, Mount::Fascia | Mount::Board | Mount::Masonry)
        {
            t.canopy(food, f.cuteness)
        } else {
            None
        };
        self.high_lights(f, start, w, top, base);
        // The masonry above the fascia steps up as the street rises.
        self.block(self.color, start, top, 0., w, base - top, 0.12);
        // Continue the signboard and base across the corner posts, even
        // where a recess would intersect the next display.
        let first = if start == edge.start { 0. } else { start };
        let last = if end == edge.end { self.width } else { end };
        if self.level == 2 {
            // At this distance only the field of glass, the general
            // pitch of its divisions and the canopy silhouette read.
            // Keep the same sign band and the break between tenants.
            self.block(self.color, first, self.foot, 0.045, last - first, top - self.foot, 0.14);
            let banks = (w / 7.8).round().clamp(1., 12.) as usize;
            let step = w / banks as f32;
            for i in 0..banks {
                let x = start + i as f32 * step;
                let mid = x + step * 0.5;
                let grade = edge.ground(mid, self.width);
                self.part("streetBay", [x, grade, 0.045], [step, head - grade, 1.]);
                if let Some(key) = canopy
                    && step > 1.6
                    && head - grade > 2.57
                {
                    self.painted(
                        key,
                        [mid, head - 0.03, 0.105],
                        [step / 2.495, ((head - grade - 2.14) / 0.76).min(1.), 0.97],
                        Some(f.cloth()),
                    );
                }
            }
            self.mounted_name(f, t, mount, start, w, entry_x, head, band, top - high);
            return;
        }
        for (x, span) in [(first, start - first), (end, last - end)] {
            self.block(self.color, x, self.foot, 0.035, span, head - self.foot, 0.05);
            self.block("iron", x, self.foot, 0.041, span, high + 0.24 - self.foot, 0.05);
        }
        let [l, r] = self.volume.joints(edge.edge);
        let l = if first == 0. { l } else { 0. };
        let r = if last == self.width { r } else { 0. };
        let run = |d: f32| (first - l * d, last - first + (l + r) * d);
        let (x, length) = run(0.086);
        // Carry the wall finish around the corner and behind the name.
        // Keep tenant paint on the narrow joinery and recessed lining.
        self.block(self.color, x, head, 0.086, length, band, 0.11);
        self.block(color, start, head, -0.026, w, band, (self.depth - 0.1).min(1.07));
        if self.level < 2 {
            let (x, length) = run(0.162);
            if !matches!(mount, Mount::Masonry | Mount::Glass) {
                self.block("slate", x, top - 0.042, 0.162, length, 0.052, 0.192);
            }
            let (x, length) = run(0.14);
            self.block("slate", x, head - 0.034, 0.14, length, 0.052, 0.16);
            if matches!(
                mount,
                Mount::Fascia | Mount::Masonry | Mount::Lantern | Mount::SecondOnGlass
            ) {
                self.shop_sign(f, edge, t, first, last, base, top, band, entry_x, mount);
            }
        }
        self.mounted_name(f, t, mount, start, w, entry_x, head, band, top - high);
        if let Some((_, r, plan)) = &room {
            self.furnish(*r, *plan, t, entry_x, dw);
        }
        let mut x = start;
        let groups = windows >= 6;
        let shop_floor = t.shop_floor();
        let period = 3 + seed / 17 % 2;
        let featured = if door == 0 { 1 } else { door - 1 };
        let mut stock = if returning { edge.edge % t.stock.len() } else { 0 };
        for j in 0..=n {
            self.post(color, x, pier, head);
            if (groups || f.stonework()) && j > 0 && j < n && j != door && j != door + 1 && j % period == 0 {
                let mid = x + pier * 0.5;
                let ground = edge.ground(mid, self.width);
                self.part("shopPier", [mid, ground, 0.], [1., (head - ground) / 3., 1.]);
            }
            x += pier;
            if j == n {
                break;
            }
            if j == door {
                let centre = x + dw / 2.;
                // The raised floor goes up to the frame. Sit the sill on
                // the boards so the floor cannot cut through the step.
                let (grade, lintel) = if let Some((_, r, _)) = &room {
                    (r.floor - 0.006, r.floor + r.height)
                } else {
                    (edge.ground(centre, self.width), head)
                };
                let entry = match (seed / 11) % 5 {
                    _ if venue => "venueDoor",
                    _ if room.is_some() => "roomDoor",
                    _ if t.public_office().is_some() || t.family == "bank" || edge.depth == 0.26 => "lightDoor",
                    0 | 1 => "shallow2",
                    2 if !narrow => "splay2",
                    3 if historic => "splay2",
                    _ => "lightDoor",
                };
                self.block(color, x, self.foot, 0., dw, grade - self.foot, 0.91);
                self.part(entry, [centre, grade, 0.], [dw / 1.65, (lintel - grade) / 3.13, 1.]);
                if self.level == 0 && food && !narrow {
                    let side = if j == 0 { 1. } else { -1. };
                    self.part("menu", [centre + side * dw * 0.52, grade + 1.13, 0.135], [0.66; 3]);
                }
                x += dw;
                continue;
            }
            let centre = x + span / 2.;
            let grade = edge.ground(centre, self.width);
            let bay_index = if j < door { j } else { j - 1 };
            // A wide workshop keeps an office window beside the pedestrian
            // door. On a small lot the only suitable bay can be right there.
            if service
                && (j != featured || (windows <= 2 && !on_glass))
                && let Some(floor) = edge.garage_floor(x, span, self.width, head)
            {
                let shutter = if windows <= 2 {
                    if j == featured { "garageLift" } else { "garageBay" }
                } else {
                    let pattern = [
                        "garageLift",
                        "garageBay",
                        "garageRoll",
                        "garageBay",
                        "garageLift",
                        "garageRoll",
                    ];
                    pattern[(bay_index + seed / 3) % pattern.len()]
                };
                self.block(color, x, self.foot, 0., span, floor - self.foot, 1.15);
                self.part(shutter, [centre, floor, 0.], [span / 3.4, (head - floor) / 2.8, 1.]);
                if shutter != "garageRoll" {
                    let contents = self.out.parts.len();
                    let s = ((head - floor) / 2.27).min(1.19);
                    self.part(
                        "backWorkshop",
                        [centre, floor, 0.],
                        [span / 2.54, (head - floor) / 2.27, 1.],
                    );
                    for (k, piece) in ["stock-workbench", "stock-motors"].into_iter().enumerate() {
                        let left = if k == bay_index % 2 { -1. } else { 1. };
                        let size = s.min(span / 2.56);
                        self.part(piece, [centre + left * 0.242 * span, floor, 0.], [size, size, 1.]);
                    }
                    self.collect_display(contents);
                }
                x += span;
                continue;
            }
            let interior = room
                .as_ref()
                .filter(|(bays, _, _)| bays.contains(&j))
                .map(|(_, r, _)| *r);
            let sill = interior.map_or(grade + 0.03, |r| r.floor) + if food { 0.36 } else { 0.29 };
            // Glazed tile is a low accent under a few diner windows. On hills
            // keep the full plinth in the building's finish, even on the uphill end.
            let tiled = food
                && high - self.foot <= 0.28
                && sill - self.foot <= 0.68
                && (seed / 5) % 12 < if f.cuteness > 0.77 { 2 } else { 1 };
            let bulkhead = if tiled { "tile" } else { self.color };
            // A lined display needs a solid base. A through opening only
            // needs the front wall. A deep plinth cuts off chair legs.
            let thickness = if interior.is_some() { 0.13 } else { 1.15 };
            self.block(bulkhead, x, self.foot, 0., span, sill - self.foot, thickness);
            let scale = [span / 2.54, (head - sill) / 2.59, 1.];
            let named = on_glass && j == featured;
            let bay = (j + seed / 7) % 5;
            let screen = !venue
                && !shop_floor
                && interior.is_none()
                && groups
                && bay == 2
                && j != featured
                && (j + 1 != door && door + 1 != j);
            // A large primary piece is centred. Keep the lower light free
            // of a mullion or grille that would cut through its silhouette.
            let clear = t.focal_display() && t.display_index(stock) == 0;
            let panel = if interior.is_some() {
                "roomGlass"
            } else if venue && !(t.stock[0] == "cinema" && j == featured && !returning) {
                "venueBay"
            } else if named || screen || clear || t.order_counter() || t.screened() || span < 1.84 || seed % 5 == 0 {
                "wide4-2"
            } else if historic || seed % 3 == 1 {
                "wood4-2"
            } else {
                "steel4-2"
            };
            self.part(panel, [centre, sill, 0.], scale);
            let contents = self.out.parts.len();
            if panel == "venueBay" {
                // A closed club, performance hall or recording studio has
                // acoustic panels and a single billing case by the entrance.
                // Secondary bills belong to the opposite end of a wide front.
                let main = j == featured && !returning && t.stock[0] != "cinema";
                if main || (!returning && windows > 2 && j.abs_diff(door) == 2 && (j < door || door < 2)) {
                    let key = if main { t.stock[0].as_str() } else { "flyers" };
                    let size = (span / 1.33).min((head - sill) / 1.89).min(1.12);
                    self.part(&format!("stock-{key}"), [centre, sill, -0.016], [size, size, 1.]);
                }
                if named {
                    self.glass_name(t, mount, centre, sill, head, span);
                }
            } else if t.order_counter() || t.coffee_or_breakfast() {
                let till = !returning && room.is_none() && j == featured;
                let pickup = t.stock.iter().any(|s| s == "pickup");
                if interior.is_none() {
                    // The single shallow counter faces the main entrance.
                    // The returns share its work area, never another till.
                    let wall = if till {
                        "backCafe"
                    } else if (bay_index + edge.edge / 2) % 2 == 0 {
                        "backHearth"
                    } else {
                        "backSlats"
                    };
                    self.part(wall, [centre, sill, 0.], scale);
                    if t.coffee_or_breakfast() {
                        // A display on a return shares the entrance's
                        // service room. Keep the customer's side by the
                        // glass, even if there is no space for a room.
                        if till && pickup {
                            let s = (span / 1.34).min((head - sill) / 1.69).min(1.);
                            self.part("stock-orders", [centre, sill, 0.], [s, s, 1.]);
                        } else if !pickup && self.depth >= 1.35 && head - sill > 1.82 {
                            let choice = seed / 7 + edge.edge + bay_index;
                            if span >= 2.04 && choice % 2 == 0 {
                                self.table(t, [centre, sill, -0.55], choice, self.level == 0);
                            } else if span >= 1.72 {
                                self.window_seats(t, [centre, sill, -0.39], choice);
                            } else if span > 0.85 {
                                self.part("pottedSnake", [centre, sill, -0.49], [0.9; 3]);
                            }
                        }
                    } else if t.family != "restaurant" {
                        // Preserve the work surface in one well. A separate
                        // full-depth bay can seat a pair or hold collection
                        // shelves, with no appliance repeated along the street.
                        if till && matches!(t.stock[0].as_str(), "pastries" | "bakery0" | "scoops") {
                            // With only a shallow well, show the goods
                            // in the glass. Keep one till by the door if
                            // both pieces fit at a useful size.
                            let pair = span >= 1.80;
                            let scale = (span / if pair { 2.65 } else { 1.35 })
                                .min((head - sill) / 1.74)
                                .min(1.);
                            let dx = if j < door { 0.63 } else { -0.63 } * scale;
                            let display = if pair { centre - dx } else { centre };
                            let key = format!("stock-{}", t.stock[0]);
                            self.part(&key, [display, sill, 0.], [scale, scale, 1.]);
                            if pair {
                                self.part("stock-orders", [centre + dx, sill, 0.], [scale, scale, 1.]);
                            }
                        } else if till {
                            // On a shallow lot only the customer side is
                            // visible. Preparation stays behind the staff.
                            let s = (span / 1.35).min((head - sill) / 1.74).min(1.);
                            self.part("stock-orders", [centre, sill, 0.], [s, s, 1.]);
                        } else if self.depth >= 1.35 && head - sill > 1.82 {
                            let end_bay = if door == 0 || featured == 0 { n - 1 } else { 0 };
                            let choice = seed / 7 + bay_index;
                            if j == end_bay && pickup && !returning && room.is_none() && span >= 1.64 {
                                self.handoff(t, [centre, sill, -0.56]);
                            } else if (j == end_bay || j.abs_diff(end_bay) % 4 == 2) && !pickup && span >= 1.99 {
                                self.table(t, [centre, sill, -0.55], choice, self.level == 0);
                            } else if span >= 1.18 && j.abs_diff(end_bay) % 4 == 1 {
                                self.part("pottedFig", [centre, sill, -0.56], [0.83; 3]);
                            }
                        }
                    } else if till {
                        let s = (span / 1.31).min((head - sill) / 1.69).min(1.);
                        self.part("stock-orders", [centre, sill, 0.], [s, s, 1.]);
                    } else if room.is_none()
                        && self.depth >= 1.35
                        && span > 1.18
                        && head - sill > 1.82
                        && bay_index == 0
                    {
                        self.part("roomRack", [centre, sill, -0.59], [1.; 3]);
                    }
                }
                if named {
                    self.glass_name(t, mount, centre, sill, head, span);
                } else if !returning && self.level == 0 && span > 1.19 && (pickup || seed % 3 == 0) {
                    let notice = if !on_glass {
                        featured
                    } else if door == 0 {
                        2
                    } else if door + 1 < n {
                        door + 1
                    } else {
                        door.saturating_sub(2)
                    };
                    if j == notice {
                        let side = if j < door { 1. } else { -1. };
                        let at = centre + side * (0.5 * span - 0.50);
                        self.part(
                            "roomNotice",
                            [at, sill + 0.32 * (head - sill), -0.071 * self.depth / 1.35],
                            [1.; 3],
                        );
                    }
                }
            } else if t.family == "bank" {
                // The lobby is open at the entrance. Obscure sight lines
                // into the consultation bays and around the corner.
                let welcome = !returning && j == featured;
                if interior.is_none() {
                    if welcome && room.is_none() {
                        self.part("backStudy", [centre, sill, 0.], scale);
                        let s = (span / 1.32).min((head - sill) / 2.12).min(1.);
                        let key = if t.stock.iter().any(|k| k == "booth") {
                            "stock-booth"
                        } else {
                            "stock-bank1"
                        };
                        self.part(key, [centre, sill, 0.], [s; 3]);
                    } else {
                        self.office_bay(centre, sill, scale, bay_index + seed, true);
                    }
                } else if !welcome {
                    let mut film = scale;
                    film[1] *= if j.abs_diff(door) == 1 { 0.34 } else { 0.59 };
                    self.part("privacy", [centre, sill, 0.], film);
                }
                if named {
                    self.glass_name(t, mount, centre, sill, head, span);
                }
            } else if interior.is_some() {
                if secured && self.level == 0 {
                    self.part("gate", [centre, sill, 0.06], scale);
                }
                if t.screened() {
                    // Drop the film at the public welcome desk. Keep the
                    // higher strip across the entire waiting area.
                    let mut film = scale;
                    if t.check_in() && j == featured {
                        film[1] *= 0.55;
                    }
                    self.part("privacy", [centre, sill, 0.], film);
                } else if !named && ((t.family == "restaurant" && seed % 3 == 0) || t.drinks_counter()) {
                    let mut curtain = scale;
                    if t.drinks_counter() {
                        curtain[1] *= 1.57;
                    }
                    self.part("roomCurtain", [centre, sill, 0.], curtain);
                }
                if named {
                    self.glass_name(t, mount, centre, sill, head, span);
                }
            } else if t.family == "laundry" {
                let collect = t.stock[0] == "clothing1";
                let wall = if collect { "backAtelier" } else { "backSlats" };
                self.part(wall, [centre, sill, 0.], scale);
                // Angled or shallow shop windows cannot contain a row
                // of appliances. Leave the working side behind film.
                if collect && j == featured && self.depth >= 1.35 {
                    let s = (span / 1.36).min((head - sill) / 1.86).min(1.);
                    self.part("stock-clothing1", [centre, sill, -0.14], [s; 3]);
                } else {
                    self.part("privacy", [centre, sill, 0.], scale);
                }
                if named {
                    self.glass_name(t, mount, centre, sill, head, span);
                }
            } else if t.drinks_counter() {
                let choice = seed / 7 + bay_index + edge.edge;
                // A bar without room for a counter behind the seating
                // shows the window seats. The taps belong farther inside.
                let back = if bay_index % 2 == 0 { "backGallery" } else { "backSlats" };
                self.part(back, [centre, sill, 0.], scale);
                self.pub_window(t, centre, sill, span, choice);
                if named {
                    self.glass_name(t, mount, centre, sill, head, span);
                } else {
                    let mut curtain = scale;
                    if t.drinks_counter() {
                        curtain[1] *= 1.57;
                    }
                    self.part("roomCurtain", [centre, sill, 0.], curtain);
                }
            } else if t.salon() {
                self.part(
                    if bay_index % 2 == 0 { "backGallery" } else { "backSlats" },
                    [centre, sill, 0.],
                    scale,
                );
                if j == featured || t.stock[0] == "beauty" {
                    let s = (span / 1.42).min((head - sill) / 1.54).min(1.);
                    self.part("stock-beauty", [centre, sill, 0.], [s; 3]);
                } else if span > 0.85 && self.depth == 1.35 {
                    self.part("pottedSnake", [centre, sill, -0.56], [0.87; 3]);
                }
                if named {
                    self.glass_name(t, mount, centre, sill, head, span);
                }
            } else if let Some(display) = t.public_office() {
                let desk = j == featured && !returning;
                let work = display == "stock-shared";
                let back = if !desk && bay_index % 2 == 0 {
                    "backSlats"
                } else {
                    "backGallery"
                };
                self.part(back, [centre, sill, 0.], scale);
                if desk || bay_index % 2 == 0 || windows <= 3 {
                    let s = (span / 1.32).min((head - sill) / 2.12).min(1.);
                    self.part(
                        if desk { "stock-reception" } else { display },
                        [centre, sill, 0.],
                        [s; 3],
                    );
                } else if self.depth == 1.35 && span >= 1.4 {
                    self.part("pottedFig", [centre, sill, -0.56], [0.84; 3]);
                }
                if named {
                    self.glass_name(t, mount, centre, sill, head, span);
                } else if work && !desk && bay_index % 3 == 1 {
                    self.part("privacy", [centre, sill, 0.], scale);
                }
            } else if groups && t.family == "office" && !venue && j != featured {
                self.office_bay(centre, sill, scale, bay_index + seed, t.screened());
            } else {
                self.part(
                    if screen {
                        "screen"
                    } else if secured {
                        "backSlats"
                    } else if venue {
                        t.backdrop()
                    } else {
                        t.display_wall(bay_index)
                    },
                    [centre, sill, 0.],
                    scale,
                );
                if named {
                    self.glass_name(t, mount, centre, sill, head, span);
                }
                if !screen
                    && !clear
                    && self.level == 0
                    && (secured || (!named && seed % 13 == 0))
                    && span > 1.9
                    && (!groups || j % period == 1)
                {
                    self.part("gate", [centre, sill, 0.06], scale);
                }
                // Group more generous windows around a single display.
                // Keep clear glass between runs of full merchandise.
                let solo = named
                    || (shop_floor && (groups || t.family == "shop"))
                    || (groups && t.family == "office")
                    || t.focal_display()
                    || groups && (bay == 1 || bay == 4);
                let count = if screen {
                    0
                } else if pair {
                    2
                } else if solo {
                    1
                } else {
                    (span / 1.24).round().clamp(1., 4.) as usize
                };
                let step = span / count.max(1) as f32;
                for k in 0..count {
                    let key = t.merchandise(t.display_index(stock));
                    let scale = [1.05, 0.85, 1., 0.94][(seed / 7 + 3 * j + k) % 4];
                    let s = (step / 1.24)
                        .min((head - sill) / 2.16)
                        .min(if named { 0.77 } else { scale });
                    let shift = if count == 1 && solo && !t.focal_display() {
                        (step - s * 1.24) * if (seed + j) % 2 == 0 { 0.21 } else { -0.21 }
                    } else {
                        0.
                    };
                    self.part(
                        &format!("stock-{key}"),
                        [x + step * (k as f32 + 0.5) + shift, sill, 0.],
                        [s, s, s.min(1.)],
                    );
                    stock += 1;
                }
                if t.screened() && !screen {
                    self.part("privacy", [centre, sill, 0.], scale);
                }
            }
            if interior.is_none() {
                self.collect_display(contents);
            }
            if !venue
                && self.level == 0
                && j == usize::from(door == 0)
                && w > 3.8
                && (seed % 4 == 0 || f.cuteness > 0.48)
            {
                let px = if door == 0 { x + span - 0.18 } else { x + 0.19 };
                self.part(
                    if seed % 3 == 0 { "pot" } else { "pottedSnake" },
                    [px, edge.ground(px, self.width), 0.35],
                    [1.; 3],
                );
            }
            if let Some(key) = canopy
                && span >= 1.2
            {
                // Keep the support arms and valance clear of the pavement.
                let rise = head - grade - 2.14;
                if rise > 0.31 {
                    let drop = (rise / 0.76).min(1.);
                    self.painted(
                        key,
                        [centre, head - 0.03, 0.105],
                        [span / 2.495, drop, 0.97],
                        Some(f.cloth()),
                    );
                }
            }
            x += span;
        }
        if self.level < 2 {
            if (seed / 17) % 3 != 0
                && (!returning || w >= 3.2)
                && !matches!(mount, Mount::Tent | Mount::Lantern | Mount::Hanging | Mount::Theatre)
            {
                let n = (w / 2.25).round().clamp(1., 6.) as usize;
                for j in 0..n {
                    self.part("lamp", [start + w * (j as f32 + 0.5) / n as f32, top, 0.08], [0.92; 3]);
                }
            }
            if mount == Mount::Fascia
                && !returning
                && w > 3.45
                && (seed / 31) % 5 < 2
                && canopy.is_none()
                && head - high >= 2.71
            {
                let family = if t.family == "office" || t.stock[0] == "beauty" {
                    "shop"
                } else {
                    &t.family
                };
                // Use the inner jamb. On a shared pier the sign can
                // appear to hang directly above the next business.
                let side = if entry_x < start + w * 0.5 { 1. } else { -1. };
                let anchor = entry_x + side * (dw + pier) * 0.5;
                self.part(&format!("blade-{family}"), [anchor, head - 0.36, 0.06], [0.74; 3]);
            }
        }
    }
}
