//! An interior is a single cell shared by the street windows. The
//! façade, mullions and door cover the opaque pixels in the normal depth
//! pass. The contents use the same camera and shared meshes as the street.
use super::super::Portal;
use super::{Front, Tenant, Volume, Wall, place};
use bevy::camera::primitives::Aabb;
use bevy::prelude::*;

const MAX_DEPTH: f32 = 5.8;
pub(super) const MIN_DEPTH: f32 = 3.7;

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum Plan {
    Dining,
    Reception,
    Retail,
}

impl Tenant {
    pub(super) fn order_counter(&self) -> bool {
        // Earlier releases describe prepared drinks by equipment alone.
        // They still need a staff counter even without an orders marker.
        (self.family == "cafe" && matches!(self.stock[0].as_str(), "juice" | "bubble_tea"))
            || (matches!(self.family.as_str(), "restaurant" | "cafe" | "bakery")
                && self.stock.iter().any(|s| s == "orders"))
    }

    pub(super) fn cup(&self) -> &'static str {
        match self.stock[0].as_str() {
            "bubble_tea" | "juice" => "roomColdCup",
            "scoops" => "roomTumbler",
            _ => "roomCup",
        }
    }

    pub(super) fn cafe_prep(&self) -> &'static str {
        match self.stock[0].as_str() {
            "tea" | "bubble_tea" => "roomInfuser",
            "juice" => "stock-juice",
            "scoops" => "roomDip",
            _ => "roomEspresso",
        }
    }

    pub(super) fn plan(&self) -> Option<Plan> {
        if self.venue()
            || self.repair_shop()
            || matches!(self.stock[0].as_str(), "motors" | "workbench" | "billiards" | "arcade")
        {
            return None;
        }
        Some(match self.family.as_str() {
            "bar" if self.bottle_shop() => Plan::Retail,
            _ if self.order_counter() => Plan::Dining,
            "restaurant" | "cafe" | "bar"
                if !self.stock.iter().any(|s| s == "pickup")
                    && !matches!(
                        self.stock[0].as_str(),
                        "bubble_tea" | "scoops" | "pastries" | "sandwich" | "burgers"
                    ) =>
            {
                Plan::Dining
            }
            "shop" | "clothing" | "grocery" | "bakery" | "pharmacy" | "cafe" | "restaurant" => Plan::Retail,
            "office" | "bank" | "hairdresser" | "gym" | "laundry" => Plan::Reception,
            _ => return None,
        })
    }

    fn single_window(&self, width: f32) -> bool {
        self.mixed_display() && width < 5.6
    }

    fn counter(&self, plan: Plan, width: f32) -> (&'static str, String) {
        if self.bottle_shop() {
            return ("backCellar", "stock-coldcase".into());
        }
        if plan == Plan::Retail {
            let stock = self.merchandise(if self.single_window(width) {
                self.stock.len() - 1
            } else {
                usize::from(self.stock.len() > 1)
            });
            let backdrop = if self.mixed_display() && self.stock[0] == "jewels" {
                "backSlats"
            } else {
                self.backdrop()
            };
            return (backdrop, format!("stock-{stock}"));
        }
        if plan == Plan::Reception {
            return match self.stock[0].as_str() {
                "beauty" if self.stock.iter().any(|s| s == "salon") => ("backGallery", "stock-salon".into()),
                "beauty" => ("backGallery", "stock-checkout".into()),
                "vet" => ("backSlats", "stock-vet".into()),
                "booth" | "shared" | "clinic" | "waiting" | "rehab" => ("backGallery", "stock-reception".into()),
                "lodging" | "consult" | "classroom" | "playroom" | "spa" | "tattoo" => {
                    ("backStudy", "stock-reception".into())
                }
                key => (self.backdrop(), format!("stock-{key}")),
            };
        }
        let (wall, prop) = match self.stock[0].as_str() {
            _ if self.drinks_counter() => ("backCellar", "stock-pumps"),
            "spit" => ("backKitchen", "stock-spit"),
            "wok" | "simmer" => ("backDining", "stock-banquet"),
            "sushi" | "catch" => ("backKitchen", "stock-sushi"),
            "grill" | "rotisserie" => ("backKitchen", "stock-grill"),
            "tea" => ("backHearth", "stock-tea"),
            "espresso" | "brunch" => ("backHearth", "stock-espresso"),
            _ if self.family == "bar" => ("backCellar", "stock-bar0"),
            _ if self.family == "cafe" => ("backCafe", "stock-espresso"),
            "pasta" | "banquet" => ("backCellar", "stock-bottles"),
            _ => ("backDining", "stock-banquet"),
        };
        (wall, prop.into())
    }
}

impl Volume {
    // Sweep the full width inward. Clip each wall to the width first,
    // including courtyard edges and short diagonal returns. Reserve the
    // depth of other openings as well, even on a different street.
    pub(super) fn available_depth(&self, edge: usize, left: f32, right: f32) -> f32 {
        let origin = self.outline[edge];
        let along = (self.outline[self.next(edge)] - origin).normalize();
        let to_local = |p: Vec2| Vec2::new(along.dot(p - origin), along.perp_dot(p - origin));
        let mut depth = MAX_DEPTH;
        let mut limit = |a: Vec2, b: Vec2| {
            let (mut a, mut b) = (to_local(a), to_local(b));
            if a.x > b.x {
                std::mem::swap(&mut a, &mut b);
            }
            if b.x < left - 0.025 || a.x > right + 0.025 {
                return;
            }
            let slope = (b.y - a.y) / (b.x - a.x).max(1e-6);
            let za = a.y + (left - 0.025 - a.x).max(0.) * slope;
            let zb = b.y - (b.x - right - 0.025).max(0.) * slope;
            if za.max(zb) > 0.001 {
                depth = depth.min(za.min(zb) - 0.095);
            }
        };
        for (i, &a) in self.outline.iter().enumerate() {
            if i != edge {
                limit(a, self.outline[self.next(i)]);
            }
        }
        // Primary fronts take priority. A second street must clear
        // both the main rooms and other returns of the same building.
        let secondary = self.fronts.iter().any(|f| f.edge == edge && f.display.is_some());
        for other in &self.fronts {
            if other.edge == edge {
                continue;
            }
            let p = self.outline[other.edge];
            let tangent = (self.outline[self.next(other.edge)] - p).normalize();
            let a = p + tangent * other.start;
            let b = p + tangent * other.end;
            let reserve = if other.depth >= 1.35
                && (other.shops.iter().any(|s| s.tenant.plan().is_some()) || (other.display.is_some() && secondary))
            {
                MAX_DEPTH
            } else {
                other.depth
            };
            // On a very thin building the opposite reservation can
            // pass completely through this opening. In that case none
            // of its three boundary segments need intersect the sweep.
            let center = origin + along * (0.5 * (left + right)) - a;
            if (0.0..other.end - other.start).contains(&tangent.dot(center))
                && (0.0..=reserve + 0.001).contains(&tangent.perp_dot(center))
            {
                return 0.;
            }
            let n = Vec2::new(-tangent.y, tangent.x) * reserve;
            limit(a, a + n);
            limit(a + n, b + n);
            limit(b + n, b);
        }
        depth
    }
}

#[derive(Clone, Copy)]
pub(super) struct Room {
    left: f32,
    width: f32,
    pub(super) floor: f32,
    pub(super) height: f32,
    depth: f32,
}

impl Wall<'_, '_> {
    pub(super) fn room(&self, edge: &Front, start: f32, end: f32, head: f32, pier: f32, door: f32) -> Option<Room> {
        if self.level > 1 || edge.depth < 1.35 || !(3.65..=26.0).contains(&(end - start)) {
            return None;
        }
        let low = edge.ground(start, self.width);
        let high = edge.ground(end, self.width);
        let mut lo = low.min(high);
        let mut hi = low.max(high);
        for (index, &grade) in edge.grade.iter().enumerate() {
            let x = self.width * index as f32 / (edge.grade.len() - 1) as f32;
            if (start..end).contains(&x) {
                lo = lo.min(grade);
                hi = hi.max(grade);
            }
        }
        // A high entrance lets a level floor and sill continue across
        // the slope. Limit the exposed downhill base and the doorstep.
        let high_entry = edge.display.is_some() || hi - edge.ground(door, self.width) <= 0.17;
        if hi - lo > (if high_entry { 0.90 } else { 0.28 }) || head - hi < 2.24 {
            return None;
        }
        let left = start + pier * 0.54;
        let right = end - pier * 0.54;
        let depth = self.volume.available_depth(edge.edge, left, right);
        if depth < MIN_DEPTH {
            return None;
        }
        // Flat interior floor across all panes, kept above the high
        // point of the sidewalk and below the lowest sill.
        let floor = hi + 0.03;
        Some(Room {
            left,
            width: right - left,
            floor,
            height: head + 0.035 - floor,
            depth,
        })
    }

    pub(super) fn furnish(&mut self, r: Room, plan: Plan, t: &Tenant, door_x: f32, door_width: f32) {
        let Room {
            left,
            width,
            floor,
            height,
            depth,
        } = r;
        let start = self.out.parts.len();
        let center = left + width * 0.5;
        self.part(
            "roomShell",
            [center, floor, 0.],
            [width / 7., height / 3., depth / MAX_DEPTH],
        );
        if door_width == 0. {
            self.side_room(r, plan, t);
        } else if t.order_counter() || (t.family == "cafe" && t.coffee_or_breakfast()) {
            self.order_room(r, t, door_x, door_width * 0.5 + 0.12);
        } else if t.family == "bank" {
            self.branch(r, t, door_x, door_width * 0.5 + 0.12);
        } else {
            self.fixtures(r, plan, t, door_x, door_width);
        }
        self.portal(start, left, width, floor, height);
    }

    // Keep the glass, notices, grilles, name strips and exterior trim
    // attached to the street when a window's contents are culled.
    pub(super) fn collect_display(&mut self, start: usize) {
        self.displays.extend(self.out.parts.extract_if(start.., |part| {
            let key = part.key.as_str();
            key.starts_with("stock-")
                || key.starts_with("back")
                || key.starts_with("potted")
                || (key.starts_with("room") && key != "roomNotice" && key != "roomCurtain")
        }));
    }

    pub(super) fn portal(&mut self, start: usize, left: f32, width: f32, floor: f32, height: f32) {
        let center = left + 0.5 * width;
        let half = Vec3::new(width * 0.5, height * 0.5 + 0.42, 0.46);
        let portal = Portal {
            frame: place(self.origin, [center, floor + height * 0.5, 0.], [1.; 3]),
            aperture: Aabb::from_min_max(-half, half),
        };
        self.out.rooms.push((start..self.out.parts.len(), portal));
    }

    // A second street shares the business, not a duplicate entrance or
    // point of sale. Give its windows one common room with an open aisle.
    fn side_room(&mut self, r: Room, plan: Plan, t: &Tenant) {
        let Room {
            left,
            width,
            depth,
            floor,
            height,
        } = r;
        let seed = usize::from(t.seed);
        let pickup = t.stock.iter().any(|s| s == "pickup");
        let cols = (width / 3.08).round().clamp(2., 9.) as usize;
        let step = width / cols as f32;
        let art = (seed / 5) % cols;
        let cafe = matches!(t.family.as_str(), "cafe" | "bakery");
        for i in 0..cols {
            let x = left + (i as f32 + 0.5) * step;
            let back = if i == art {
                if plan == Plan::Dining && !cafe {
                    "backLunch"
                } else {
                    "backGallery"
                }
            } else if plan == Plan::Retail {
                t.display_wall(i)
            } else if i.abs_diff(art) == 1 {
                "backSlats"
            } else {
                "backHearth"
            };
            self.rear_panel(r, back, i, step);
            if plan == Plan::Dining && !pickup && i != art && depth > 4.6 {
                let at = [x, floor, 1.45 - depth];
                if cafe && depth > 5.1 && step >= 2.22 {
                    self.work_table(t, at, seed + i);
                } else if cafe {
                    self.table(t, at, seed + i, self.level == 0);
                } else {
                    self.lunch_table(at, seed + i, true);
                }
                self.pendant(x, floor, 1.43 - depth, height);
            } else if i == art && plan != Plan::Retail {
                self.loose("pottedPalm", [x - 0.56, floor, 1.24 - depth], 0.3);
            }
        }
        if self.level == 0 && depth > 4.06 {
            self.wall_art(r, plan, seed + 1, cafe);
        }
        if plan == Plan::Retail {
            let aisle = if width < 4.15 { left + 0.56 } else { left + width * 0.5 };
            self.merchandise(r, t, aisle, 0.56, false);
            return;
        }
        if t.family == "laundry" && t.stock[0] == "clothing1" {
            self.part("stock-clothing1", [left + width * 0.5, floor, 1.28 - depth], [1.; 3]);
        }
        if pickup {
            self.part("pottedFig", [left + 0.58, floor, -0.84], [0.84; 3]);
            if width > 4.25 {
                self.standing_ledge(r, left + width - 1.07);
            }
            return;
        }
        if plan == Plan::Reception {
            let aisle = if width < 5.1 { left + 0.66 } else { left + width * 0.5 };
            self.seating(r, t, aisle, 0.66, true);
            return;
        }
        let ledge = if t.family == "cafe" && width >= 6.3 { 2.16 } else { 0. };
        if ledge > 0. {
            self.window_seats(t, [left + 1.08, floor, -0.46], seed);
            self.pendant(left + 1.08, floor, -0.61, height);
        }
        let n = ((width - ledge - 0.91) / 2.28).floor().clamp(1., 6.) as usize;
        let step = (width - ledge - 0.91) / n as f32;
        for i in 0..n {
            let x = left + ledge + (i as f32 + 0.5) * step;
            let z = -1.05 - 0.18 * ((seed + i) % 3) as f32;
            self.table(t, [x, floor, z], seed / 7 + i, self.level == 0);
            if i % 2 == 0 {
                self.pendant(x, floor, z, height);
            }
        }
        self.part("pottedFig", [left + width - 0.52, floor, -0.85], [0.86; 3]);
    }

    // A teller and, if mapped, a machine are reached from a common
    // lobby. Keep the approach clear of the seats by the front windows.
    fn branch(&mut self, r: Room, t: &Tenant, door: f32, gap: f32) {
        let Room {
            left,
            width,
            depth,
            floor,
            ..
        } = r;
        let right = left + width;
        let seed = usize::from(t.seed);
        let cols = (width / 3.).round().clamp(2., 9.) as usize;
        let step = width / cols as f32;
        let teller = if door - left > right - door { 0 } else { cols - 1 };
        for i in 0..cols {
            if i == teller {
                self.rear_panel(r, "backStudy", i, step);
            } else if i.abs_diff(teller) == 1 || (i + seed) % 4 == 0 {
                self.rear_panel(r, "backSlats", i, step);
            }
        }
        if self.level == 0 && depth > 4.06 {
            self.wall_art(r, Plan::Reception, seed, false);
        }
        let exchange = t.stock.iter().any(|key| key == "booth");
        let staff = if exchange { "stock-booth" } else { "stock-reception" };
        let x = left + (teller as f32 + 0.5) * step;
        let service = (2.18 - depth).min(-2.17);
        self.part(staff, [x, floor, service], [1.; 3]);
        self.part("roomMat", [door, floor, -0.838], [1.; 3]);

        let dir = if teller == 0 { -1. } else { 1. };
        let opposite = if teller == 0 { right } else { left };
        // The mapped dispenser is secondary to the staffed desk. Leave
        // room in front for the customer and alongside for the queue.
        let machine = t.stock.last().is_some_and(|key| key == "bank0");
        if machine {
            self.part("stock-bank0", [opposite + dir * 1.06, floor, 1.38 - depth], [1.; 3]);
        } else {
            self.part("pottedPalm", [opposite + dir * 0.89, floor, 1.43 - depth], [1.; 3]);
        }
        // A wide branch can take appointments behind the waiting seats.
        if width >= 8.3 && depth >= 5.02 && !exchange {
            let desk = opposite + dir * (if machine { 3.08 } else { 2.46 });
            self.part("stock-desks", [desk, floor, 2.06 - depth], [1.; 3]);
            self.loose(
                "roomChair",
                [desk + 0.12 * dir, floor, 2.42 - depth],
                std::f32::consts::PI - 0.2 * dir,
            );
        }

        // Hold one pair of chairs on the wider side. A writing
        // stand on the other side keeps paperwork out of the entry.
        let free = (x - door).abs() + 0.5 * step - gap;
        if free >= 1.74 {
            let mid = door + dir * (gap + free * 0.5);
            for dx in [-0.31, 0.31] {
                self.loose("roomChair", [mid + dx, floor, -0.86], std::f32::consts::PI);
            }
            if free >= 3.14 {
                self.part("pottedFig", [mid + dir * (free * 0.5 - 0.55), floor, -0.79], [0.82; 3]);
            }
        }
        let other = (door - opposite).abs() - gap;
        if other > 1.45 {
            self.loose("roomHost", [door - dir * (gap + 0.74), floor, -0.83], dir * 0.29);
            if other > 2.38 {
                self.part("pottedSnake", [opposite + dir * 0.53, floor, -0.72], [1.; 3]);
            }
        }
    }

    fn fixtures(&mut self, r: Room, plan: Plan, t: &Tenant, door_x: f32, door_width: f32) {
        let Room {
            left,
            width,
            floor,
            depth,
            ..
        } = r;
        let center = left + width * 0.5;
        let seed = usize::from(t.seed);
        let reception = plan == Plan::Reception;
        let check_in = t.check_in();
        let (rear, equipment) = t.counter(plan, width);
        let count = (width / 3.08).round().clamp(2., 9.) as usize;
        let step = width / count as f32;
        let behind = if door_x > center { 0 } else { count - 1 };
        for i in 0..count {
            let backdrop = if check_in {
                // Only one framed print per practice. Leave intervals of
                // uninterrupted wall between the office and the file shelves.
                if i == behind {
                    "backStudy"
                } else if i.abs_diff(behind) == 1 {
                    "backSlats"
                } else if (i + seed) % 3 == 1 {
                    "backDrapes"
                } else {
                    continue;
                }
            } else if i == behind {
                rear
            } else if (i + seed) % 3 == 0 {
                "backSlats"
            } else if plan == Plan::Retail {
                t.display_wall(i)
            } else if reception {
                if (i + seed) % 4 == 2 { "backStudy" } else { continue }
            } else if t.family == "cafe" {
                "backCafe"
            } else {
                "backDining"
            };
            self.rear_panel(r, backdrop, i, step);
        }
        let service_x = left + (behind as f32 + 0.5) * step;
        let laundry = t.family == "laundry";
        let textiles = t.stock.iter().any(|s| s == "bolts");
        let gap = door_width * 0.5 + 0.12;
        if check_in {
            let sign = if door_x - left < gap + 0.7 { 1. } else { -1. };
            let desk = (door_x + sign * (gap + 1.03)).clamp(left + 0.78, left + width - 0.78);
            self.part(&equipment, [desk, floor, (2.33 - depth).min(-2.29)], [1.; 3]);
            self.part("roomMat", [door_x, floor, -0.838], [1.; 3]);
            let end = if sign > 0. { left + width - 0.87 } else { left + 0.87 };
            if (desk - end).abs() > 1.65 {
                self.part("pottedPalm", [end, floor, 1.42 - depth], [1.; 3]);
            }
        } else if textiles {
            self.textiles(r, t, door_x, gap);
        } else if laundry {
            self.laundry(r, t, door_x);
        } else if t.drinks_counter() {
            // A working strip behind the taps and chairs facing the
            // counter. Keep the frontage for small tables and the aisle.
            let offset = if depth >= 4.86 { 2.16 } else { 1.42 };
            let x = if behind == 0 {
                service_x.min(door_x - door_width * 0.5 - 0.75)
            } else {
                service_x.max(door_x + door_width * 0.5 + 0.75)
            };
            self.part(&equipment, [x, floor, offset - depth], [1.; 3]);
            for side in [-1., 1.] {
                self.loose(
                    "roomBentwood",
                    [x + side * 0.34, floor, offset - depth + 0.06],
                    std::f32::consts::PI + side * 0.14,
                );
            }
        } else if equipment == "stock-plants" {
            self.part("pottedFig", [service_x, floor, 1.05 - depth], [1.; 3]);
        } else {
            self.part(&equipment, [service_x, floor, 1.34 - depth], [1.; 3]);
        }
        if self.level == 0 && depth > 4.06 {
            self.wall_art(r, plan, seed, rear == "backGallery");
        }
        if t.shop_floor() && depth >= 4.65 && !t.stock.iter().any(|s| s == "checkout") {
            // Opposite the rear merchandise. Keep a standing aisle for
            // staff behind the terminal, even in a shallower room.
            let x = if behind == 0 { left + width - 1.12 } else { left + 1.12 };
            self.part("stock-checkout", [x, floor, 1.89 - depth], [1.; 3]);
        } else if t.bottle_shop() {
            // Opposite the coolers with a sight line back to the entrance.
            let x = if behind == 0 { left + width - 0.86 } else { left + 0.86 };
            self.part("stock-checkout", [x, floor, 1.37 - depth], [1.; 3]);
        } else if !laundry && !textiles && !check_in && width > 6.5 {
            let x = if behind == 0 { left + width - 0.79 } else { left + 0.79 };
            self.part(
                if seed % 2 == 0 { "pottedFig" } else { "pottedPalm" },
                [x, floor, 1.23 - depth],
                [1.; 3],
            );
        }
        if t.salon() {
            self.salon(r, t, door_x, gap);
        } else if plan == Plan::Retail && !textiles {
            self.merchandise(r, t, door_x, gap, true);
        } else if !laundry && !textiles {
            self.seating(r, t, door_x, gap, reception);
        }
    }

    // A single service point faces the entrance. Its working side has
    // room for a person to move between the equipment and the rear wall.
    fn order_room(&mut self, r: Room, t: &Tenant, door: f32, gap: f32) {
        let Room {
            left,
            width,
            height,
            floor,
            depth,
        } = r;
        let right = left + width;
        let seed = usize::from(t.seed);
        let to_right = door < left + 0.5 * width;
        let dir = if to_right { 1. } else { -1. };
        let seated = !t.stock.iter().any(|s| s == "pickup");
        let waiter = t.stock.iter().any(|s| s == "restaurant0");
        // In a takeaway the prep counter occupies the short side, the
        // collection shelf and drinks the opposite bay. A small gap down
        // the spine of even a narrow shop is kept free for the queue.
        let short = if to_right { left } else { right };
        let long = if to_right { right } else { left };
        let cafe = t.family != "restaurant";
        let ice = cafe && t.stock[0] == "scoops";
        let register = if seated {
            // In a wide café, draw the queue away from the door. The ice
            // cream line runs along the glass cases towards the till.
            let slide = if cafe {
                ((long - door).abs() - 5.).clamp(0., 8.) * 0.28
            } else {
                0.
            };
            (door + dir * slide).clamp(left + 0.74, right - 0.74)
        } else {
            short + dir * (width * 0.228).clamp(1.97, 3.17)
        };
        let counter = if ice {
            2.55 + (depth - 4.4).clamp(0., 0.7)
        } else if cafe {
            2.55
        } else {
            2.055
        } - depth;
        let case = (cafe && t.cup() != "roomColdCup")
            || match t.stock[0].as_str() {
                "sandwich" | "pastries" | "pizza" => true,
                "indian" | "orders" | "brunch" => seed % 3 != 0,
                _ => false,
            };
        self.part("stock-orders", [register, floor, counter], [1.; 3]);
        let (unit, offset) = if ice {
            ("roomDip", 1.203)
        } else if case {
            ("roomCase", 1.203)
        } else {
            ("roomCooler", 0.979)
        };
        let extension = if seated { dir } else { -dir };
        let run = (register - if seated { long } else { short }).abs();
        let units = if ice {
            ((run - 1.45) / offset).floor().clamp(1., 3.) as usize
        } else {
            1
        };
        for index in 1..=units {
            let x = register + extension * offset * index as f32;
            self.part(unit, [x, floor, counter - 0.506], [1.; 3]);
            if ice && index == units {
                self.part(
                    "roomCones",
                    [x - 0.33 * extension, floor + 1.31, counter - 0.727],
                    [1.; 3],
                );
            }
        }
        self.part("roomMat", [door, floor, -0.838], [1.; 3]);

        // Hang the menu over the register. A single landscape and plain
        // panelling break up the rest of the wall without repeating art.
        let count = (width / 3.08).round().clamp(2., 9.) as usize;
        let step = width / count as f32;
        let menu = ((register - left) / step).floor() as usize;
        let print = if to_right { count - 1 } else { 0 };
        for i in 0..count {
            let back = if i == menu {
                "backCafe"
            } else if i == print {
                if cafe {
                    "backGallery"
                } else if seated {
                    "backLunch"
                } else {
                    "backHearth"
                }
            } else if cafe && i.abs_diff(menu) == 1 && i.abs_diff(print) < menu.abs_diff(print) {
                "backHearth"
            } else if cafe && count >= 5 && i == count / 2 {
                "backDrapes"
            } else {
                "backSlats"
            };
            self.rear_panel(r, back, i, step);
        }
        if cafe {
            if self.level == 0 && depth > 4.06 {
                self.wall_art(r, Plan::Dining, seed, menu != print);
            }
            self.cafe_room(r, t, door, gap, register, counter);
            return;
        }
        if !seated {
            let size = if case { 1.714 } else { 0.947 };
            if case {
                self.part("roomCooler", [long - dir * 0.62, floor, counter - 0.485], [1.; 3]);
            }
            // Work away from the door. A narrow bay can take a rack but
            // not always a shelf as well. Keep its projecting corners clear.
            let run = (long - door).abs() - gap;
            if run >= size + 0.84 && width >= 6.15 {
                self.part("roomHandoff", [long - dir * size, floor, counter + 0.019], [1.; 3]);
            }
            if run >= 1.12 {
                self.loose("roomRack", [door + dir * (gap + 0.64), floor, -1.09], -dir * 0.42);
            }
            return;
        }
        if width > 6.1 {
            self.part(
                if seed % 2 == 0 { "pottedPalm" } else { "pottedFig" },
                [long - dir * 0.64, floor, 1.23 - depth],
                [1.; 3],
            );
        }
        for (side, (mut a, mut b)) in [(left, door - gap), (door + gap, right)].into_iter().enumerate() {
            // The shallowest shops have room to queue but not to walk
            // around a booth directly in front of the cooler.
            if depth < 4.86 && (side == 1) == to_right {
                if to_right {
                    a = a.max(register + 1.98);
                } else {
                    b = b.min(register - 1.98);
                }
            }
            let cols = ((b - a) / 2.11).floor().clamp(0., 6.) as usize;
            // Fit a second, offset row beyond the ordering aisle, clear
            // of the rear plant and at least one metre from the counter.
            if depth >= 5.16 && (side == 1) == to_right && b - a > 4.55 {
                let room_end = long - dir * 1.44;
                let row_start = register + dir * 2.84;
                let count = ((room_end - row_start).abs() / 2.28).floor().clamp(0., 4.) as usize;
                for col in 0..count {
                    let x = row_start + dir * 2.28 * (col as f32 + 0.5);
                    self.lunch_table([x, floor, -3.48], seed + col, waiter || col % 2 == 0);
                }
            }
            for j in 0..cols {
                let x = a + (b - a) * (j as f32 + 0.5) / cols as f32;
                let choice = seed / 7 + side + j;
                let z = -1.05 - 0.044 * (choice % 3) as f32;
                let family = j == 0 || choice % 3 == 1 || (waiter && j + 1 == cols);
                self.lunch_table([x, floor, z], choice, family);
                if j % 2 == 0 {
                    self.pendant(x, floor, z, height);
                }
            }
        }
    }

    // A continuous queue from the door to the till. The equipment is on
    // the staff side, with a working aisle behind the glass case. The
    // other end of the counter can serve online collection without seats.
    fn cafe_room(&mut self, r: Room, t: &Tenant, door: f32, gap: f32, register: f32, counter: f32) {
        let Room {
            left,
            width,
            height,
            floor,
            depth,
        } = r;
        let right = left + width;
        let seed = usize::from(t.seed);
        let to_right = door < left + width * 0.5;
        let dir = if to_right { 1. } else { -1. };
        let long = if to_right { right } else { left };
        let pickup = t.stock.iter().any(|s| s == "pickup");
        let extension = if pickup { -dir } else { dir };
        // Stock pieces use the glass as their datum. The loose furniture
        // uses its centre. The two rows have the same front-to-back offset.
        let key = t.cafe_prep();
        if key != "roomDip" {
            let z = 0.49 - depth + if key.starts_with("stock-") { 0.506 } else { 0. };
            self.part(key, [register + extension * 0.73, floor, z], [1.; 3]);
        }
        let run = (long - door).abs() - gap;
        if pickup {
            if run >= 1.93 && width >= 5.25 {
                // Keep online collection within reach of the person
                // making drinks, even in a shop with a long frontage.
                let x = register + dir * 1.52;
                self.handoff(t, [x, floor, counter - 0.32]);
                if width > 7.6 {
                    self.pendant(x, floor, counter - 0.28, height);
                }
            }
            if run > 1.03 && depth > 4.23 {
                self.part("pottedSnake", [long - dir * 0.54, floor, -0.72], [1.; 3]);
                if width >= 11.5 && run >= 4.2 {
                    self.standing_ledge(r, long - dir * 2.41);
                    self.part("pottedPalm", [long - dir * 1.08, floor, 1.35 - depth], [1.; 3]);
                }
            }
            return;
        }
        // Only the far end of the glass can have a ledge. On a short
        // floor plan leave an extra aisle beyond the display case.
        let mut edge = long;
        let ice = key == "roomDip";
        let reserve = if ice {
            1.86
        } else if depth < 4.38 {
            1.86 + (register - door).abs()
        } else {
            0.
        };
        if run >= 1.93 + reserve {
            let x = long - dir * 1.02;
            self.part("roomLedge", [x, floor, -0.459], [1.; 3]);
            for side in [-1., 1.] {
                let slide = if side == dir { 0. } else { 0.043 * (seed % 3) as f32 };
                self.loose("roomPerch", [x + side * 0.427, floor, -0.965 - slide], side * 0.24);
            }
            if self.level == 0 {
                self.loose(t.cup(), [x + dir * 0.438, floor + 1.032, -0.514], dir * 0.72);
                self.part("roomStraws", [x - dir * 0.588, floor + 1.032, -0.432], [1.; 3]);
            }
            self.pendant(x, floor, -0.617, height);
            edge -= dir * 2.02;
        }
        // People choose flavours standing at the cabinet. Keep a clear
        // approach and a return lane, with perches only at the far glass.
        if ice {
            let free = (long - register).abs();
            if depth > 4.38 && free > 3.12 {
                self.part("pottedPalm", [long - dir * 0.77, floor, 1.09 - depth], [1.; 3]);
            }
            if free > 7.5 {
                self.part("pottedFig", [register + dir * 5.18, floor, 1.22 - depth], [1.; 3]);
            }
            if height >= 2.52 {
                self.pendant(register + dir * 1.12, floor, counter + 0.03, height);
            }
            return;
        }
        let mut place_plant = width >= 7.2;
        let bays = if to_right {
            [(left, door - gap), (door + gap + reserve, edge)]
        } else {
            [(edge, door - gap - reserve), (door + gap, right)]
        };
        for (i, (a, b)) in bays.into_iter().enumerate() {
            let cols = ((b - a) / 2.12).floor().clamp(0., 5.) as usize;
            if cols == 0 && place_plant && b - a > 0.93 {
                self.part("pottedSnake", [(a + b) * 0.5, floor, -0.78], [1.; 3]);
                place_plant = false;
            }
            for j in 0..cols {
                let x = a + (b - a) * (j as f32 + 0.5) / cols as f32;
                let choice = seed / 7 + i + j;
                let z = -1.01 - 0.047 * (choice % 3) as f32;
                self.table(t, [x, floor, z], choice, self.level == 0);
                if j % 2 == 0 {
                    self.pendant(x, floor, z, height);
                }
            }
        }
        if place_plant && (long - register).abs() > 3.28 {
            self.part("pottedFig", [long - dir * 0.71, floor, 1.27 - depth], [1.; 3]);
        }
    }

    pub(super) fn handoff(&mut self, t: &Tenant, [x, floor, z]: [f32; 3]) {
        self.part("roomHandoff", [x, floor, z], [1.; 3]);
        if self.level == 0 && t.cup() == "roomColdCup" {
            for dx in [-0.39, -0.22, 0.32] {
                self.part(t.cup(), [x + dx, floor + 1.278, z + 0.006], [1.; 3]);
            }
            self.part("roomStraws", [x + 0.047, floor + 1.278, z + 0.029], [1.; 3]);
        }
    }

    fn standing_ledge(&mut self, r: Room, x: f32) {
        self.part("roomLedge", [x, r.floor, -0.459], [1.; 3]);
        if self.level == 0 {
            self.part("roomStraws", [x - 0.61, r.floor + 1.032, -0.445], [1.; 3]);
        }
        self.pendant(x, r.floor, -0.617, r.height);
    }

    // Shared work tables occupy the deeper part of a coffee lounge.
    // Leave a vacant place and angle the chairs independently.
    fn work_table(&mut self, t: &Tenant, [x, floor, z]: [f32; 3], choice: usize) {
        self.part("roomFamily", [x, floor, z], [1.; 3]);
        for (i, (a, b)) in [(-1., -1.), (1., -1.), (-1., 1.), (1., 1.)].into_iter().enumerate() {
            let jitter = ((choice + i * 3) % 7) as f32 - 3.;
            let turn = if b > 0. { std::f32::consts::PI } else { 0. };
            self.loose(
                "roomBentwood",
                [x + a * 0.335, floor, z + b * (0.561 + jitter * 0.024)],
                turn + jitter * 0.072,
            );
            if self.level == 0 && (choice + i) % 3 == 0 {
                self.loose(t.cup(), [x + a * 0.43, floor + 0.758, z + b * 0.136], jitter);
            }
        }
    }

    fn lunch_table(&mut self, [x, floor, z]: [f32; 3], choice: usize, family: bool) {
        use std::f32::consts::{FRAC_PI_2, PI};
        self.part(if family { "roomFamily" } else { "roomTable" }, [x, floor, z], [1.; 3]);
        if family {
            self.part("roomBooth", [x, floor, z - 0.587], [1.; 3]);
        }
        let top = floor + 0.758;
        let turn = (choice % 5) as f32 - 2.;
        for side in [-1., 1.] {
            let jitter = ((choice + usize::from(side > 0.)) % 5) as f32 - 2.;
            if family {
                self.loose(
                    "roomChair",
                    [x + side * 0.337, floor, z + 0.539 + jitter * 0.019],
                    PI + jitter * 0.084,
                );
            } else {
                self.loose(
                    "roomChair",
                    [x + side * 0.596, floor, z + jitter * 0.046],
                    -side * FRAC_PI_2 + jitter * 0.079,
                );
            }
            if self.level == 0 && (family || choice % 3 == 0) {
                let dx = if family { 0.431 } else { 0.261 };
                self.part(
                    "roomTumbler",
                    [x + side * dx, top, z + side * 0.141 + jitter * 0.016],
                    [1.; 3],
                );
            }
        }
        if self.level == 0 {
            self.loose("roomCaddy", [x, top, z - 0.205], turn * 0.059);
        }
    }

    fn rear_panel(&mut self, r: Room, key: &str, i: usize, step: f32) {
        // Backdrop modules have their back plane 1.08 m from origin.
        self.part(
            key,
            [r.left + (i as f32 + 0.5) * step, r.floor, 1.11 - r.depth],
            [step / 2.54, r.height / 2.27, 1.],
        );
    }

    fn pendant(&mut self, x: f32, floor: f32, z: f32, height: f32) {
        let h = (height - 0.66).clamp(1.72, 2.21);
        self.part("roomPendant", [x, floor + h, z], [1.; 3]);
        self.part("roomCable", [x, floor + h + 0.25, z], [1., height - h - 0.25, 1.]);
    }

    // Run the shelves along the back, with a single workbench and a
    // shorter display near the street. Keep a clear aisle in from the door.
    fn textiles(&mut self, r: Room, t: &Tenant, door: f32, gap: f32) {
        let cut = t.stock.iter().any(|s| s == "cutting");
        let far = usize::from(door < r.left + r.width * 0.5);
        for (side, (a, b)) in [(r.left, door - gap), (door + gap, r.left + r.width)]
            .into_iter()
            .enumerate()
        {
            let n = ((b - a) / 1.35).floor().clamp(0., 11.) as usize;
            if n == 0 {
                continue;
            }
            let step = (b - a) / n as f32;
            for i in 0..n {
                let x = a + (i as f32 + 0.5) * step;
                let index = if side == 0 { n - 1 - i } else { i };
                if side == far && cut && index == 0 {
                    let z = if r.depth > 4.85 { 2.06 } else { 1.46 };
                    self.part("stock-cutting", [x, r.floor, z - r.depth], [1.; 3]);
                } else {
                    self.part("stock-bolts", [x, r.floor, 1.22 - r.depth], [1.; 3]);
                }
                if index % 2 == 0 {
                    let key = if (index / 2 + side) % 3 == 2 {
                        "stock-bolts"
                    } else {
                        "stock-rolls"
                    };
                    self.part(key, [x, r.floor, -0.51 - (index % 3) as f32 * 0.13], [1.; 3]);
                }
            }
        }
    }

    // A shop window can sell products, but the customers and mirrors
    // belong at the back. Keep one pair of waiting seats near the door.
    fn salon(&mut self, r: Room, t: &Tenant, door: f32, gap: f32) {
        let far = usize::from(door < r.left + r.width * 0.5);
        let supplies = t.stock[0] == "beauty";
        for (side, (a, b)) in [(r.left, door - gap), (door + gap, r.left + r.width)]
            .into_iter()
            .enumerate()
        {
            let toward = if side == 0 { -1. } else { 1. };
            let x = if side == 0 { b } else { a };
            let mut free = b - a;
            if side == far && !supplies && free >= 2.86 {
                for i in [0.37, 0.99] {
                    self.loose("roomChair", [x + i * toward, r.floor, -1.22], std::f32::consts::PI);
                }
                free -= 1.4;
            }
            let n = (free / 1.42).floor().clamp(0., if supplies { 4. } else { 1. }) as usize;
            for i in 0..n {
                let offset = b - a - free + (i as f32 + 0.5) * free / n as f32;
                let key = if !supplies && side != far {
                    "pottedSnake"
                } else {
                    "stock-beauty"
                };
                self.part(
                    key,
                    [x + toward * offset, r.floor, -0.58 - 0.23 * (i % 2) as f32],
                    [1.; 3],
                );
            }
        }
    }

    // Leave a strip of floor between the display and the glass and
    // keep the path from the entrance open. Vary the setback so the
    // shelving reads as separate fixtures inside a single room.
    /// The counter faces the door. Finished orders hang behind it. A
    /// laundromat instead needs space to load the machines along a wall.
    fn laundry(&mut self, r: Room, t: &Tenant, door: f32) {
        let Room {
            left,
            width,
            floor,
            depth,
            ..
        } = r;
        let right = left + width;
        let side = if door > (left + right) * 0.5 { 1. } else { -1. };
        let x = if side > 0. { left + 0.89 } else { right - 0.89 };
        let back = 1.24 - depth;
        if t.stock[0] == "clothing1" {
            let rails = ((width - 1.3) / 1.33).floor().clamp(1., 4.) as usize;
            for i in 0..rails {
                self.part("stock-clothing1", [x + side * 1.33 * i as f32, floor, back], [1.; 3]);
            }
            self.part("stock-checkout", [x + side * 0.47, floor, back + 1.29], [1.; 3]);
            self.loose("pottedSnake", [x - side * 0.41, floor, -0.69], 0.);
        } else {
            let bays = ((width - 0.55) / 1.30).floor().clamp(2., 10.) as usize;
            for i in 0..bays {
                let key = if i % 3 == 2 && t.stock.iter().any(|s| s == "laundry1") {
                    "stock-laundry1"
                } else {
                    "stock-laundry0"
                };
                self.part(key, [x + side * 1.30 * i as f32, floor, back], [1.; 3]);
            }
            for i in [-1., 1.] {
                self.loose("roomChair", [x + i * 0.31, floor, -0.85], std::f32::consts::PI);
            }
        }
    }

    fn merchandise(&mut self, r: Room, t: &Tenant, door_x: f32, gap: f32, entry: bool) {
        let Room {
            left,
            width,
            floor,
            depth,
            ..
        } = r;
        let shop_floor = t.shop_floor();
        if entry && shop_floor {
            self.part("roomMat", [door_x, floor, -0.838], [1.; 3]);
        }
        let mut index = 0;
        for (a, b) in [(left, door_x - gap), (door_x + gap, left + width)] {
            if b - a < 1.43 {
                continue;
            }
            // A pair of 1.24 m stands fits across the short side of a
            // single-window store without narrowing the entrance aisle.
            let min = if t.single_window(width) && b - a >= 2.96 {
                2.
            } else {
                1.
            };
            let bays = ((b - a) / 2.71).round().clamp(min, 6.) as usize;
            let step = (b - a) / bays as f32;
            for i in 0..bays {
                let x = a + (i as f32 + 0.5) * step;
                let key = t.merchandise(t.display_index(index));
                let key = if !entry && matches!(key, "checkout" | "orders" | "reception") {
                    "plants"
                } else {
                    key
                };
                let shift = if i % 2 == 0 { 0.81 } else { 1.08 };
                let item = if key == "plants" {
                    "pottedSnake".into()
                } else {
                    format!("stock-{key}")
                };
                let z = if key == "plants" { -0.76 } else { -shift };
                self.part(&item, [x, floor, z], [1.; 3]);
                index += 1;
                if self.level == 0
                    && !t.single_window(width)
                    && depth >= (if shop_floor { 5.61 } else { 5.23 })
                    && i % 2 == 0
                {
                    // A second row sits wholly behind the first. Turn it
                    // slightly to break repeated ranks of display stands.
                    let other = t.merchandise((index + 1) % t.stock.len());
                    if other != key
                        && other != "plants"
                        && (entry || !matches!(other, "checkout" | "orders" | "reception"))
                    {
                        self.loose(
                            &format!("stock-{other}"),
                            [x, floor, -2.35],
                            if i % 4 == 0 { 0.17 } else { -0.17 },
                        );
                    }
                }
            }
        }
    }

    fn wall_art(&mut self, r: Room, plan: Plan, seed: usize, rear_gallery: bool) {
        // The art has a fixed depth in its source module. Its hanging
        // plane is perpendicular to the street and flush with the plaster.
        for side in [0, 1] {
            let dir = if side == 0 { 1. } else { -1. };
            let x = r.left + r.width * side as f32 + dir * 1.139;
            let art = if (rear_gallery && side == 0) || (side + seed) % 3 == 1 {
                "backSlats"
            } else {
                match plan {
                    Plan::Dining if side == 0 => "backGallery",
                    Plan::Dining => "backDining",
                    Plan::Reception if side == 0 => "backGallery",
                    Plan::Reception => "backStudy",
                    Plan::Retail => "backStudy",
                }
            };
            let mut at = place(self.origin, [x, r.floor, -r.depth * 0.5], [1., r.height / 2.27, 1.]);
            at.rotate_local_y(dir * std::f32::consts::FRAC_PI_2);
            self.out.parts.push(super::Part {
                key: art.into(),
                at,
                paint: None,
            });
        }
    }

    fn seating(&mut self, r: Room, t: &Tenant, door_x: f32, gap: f32, reception: bool) {
        let Room {
            left,
            width,
            height,
            floor,
            depth,
        } = r;
        let seed = usize::from(t.seed);
        let rows = if depth >= 5.17 && !reception && !t.drinks_counter() {
            2
        } else {
            1
        };
        // Keep the path from the actual door clear. Deduct space for a
        // host or a plant before deciding how many tables fit each row.
        let mut host = t.family == "restaurant";
        for (side, (mut a, mut b)) in [(left, door_x - gap), (door_x + gap, left + width)]
            .into_iter()
            .enumerate()
        {
            if b - a < 0.66 {
                continue;
            }
            let toward = if side == 0 { 1. } else { -1. };
            if let Some(display) = t.public_office() {
                if b - a >= 1.28 {
                    let x = if side == 0 { b - 0.66 } else { a + 0.66 };
                    self.part(display, [x, floor, -0.35], [1.; 3]);
                    if side == 0 { b -= 1.33 } else { a += 1.33 }
                }
                // Leave room to queue. A shared office can use the
                // remaining space for a couple of waiting seats.
                if t.stock[0] == "booth" || b - a < 1.88 {
                    continue;
                }
            }
            if host && b - a >= 3.01 {
                host = false;
                let x = if side == 0 { b - 0.38 } else { a + 0.38 };
                self.loose("roomHost", [x, floor, -0.88], toward * 0.28);
                if side == 0 { b -= 0.76 } else { a += 0.76 }
            }
            // Two compact two-tops will fit along a short banquette.
            // Keep the larger pitch when there is space for both.
            let pitch = if reception {
                2.46
            } else if t.family == "restaurant" && b - a < 4.30 {
                1.87
            } else {
                2.15
            };
            let mut cols = ((b - a) / pitch).floor().clamp(0., 5.) as usize;
            if cols == 0 && b - a >= 1.88 {
                cols = 1
            }
            if b - a - pitch * cols as f32 >= 0.69 {
                let x = if side == 0 { a + 0.335 } else { b - 0.335 };
                self.loose("pottedSnake", [x, floor, -0.68], seed as f32 * 0.017);
                if side == 0 { a += 0.67 } else { b -= 0.67 }
            }
            for j in 0..cols {
                let x = a + (b - a) * (j as f32 + 0.5) / cols as f32;
                for row in 0..rows {
                    let choice = seed / 7 + row + 3 * j + side;
                    let z = 1.02 + 0.055 * (choice % 3) as f32 + row as f32 * 1.86;
                    if t.check_in() && (j + seed + side) % 2 == 0 {
                        // End the row with an occasional side table,
                        // keeping both seats outside the path to reception.
                        for i in [0.09, 0.67] {
                            self.loose("roomChair", [x + i * toward, floor, -z], std::f32::consts::PI);
                        }
                        let at = x - 0.59 * toward;
                        self.part("roomRound", [at, floor, -z], [0.78, 1., 0.78]);
                        if self.level == 0 {
                            self.part("roomPosy", [at, floor + 0.758, -z], [1.; 3]);
                        }
                    } else if reception {
                        // Seats face the lobby. Keep the front of the check-in
                        // desk and the path to it free of merchandise.
                        for i in [-1., 0., 1.] {
                            self.loose("roomChair", [x + i * 0.547, floor, -z], std::f32::consts::PI);
                        }
                    } else {
                        self.table(t, [x, floor, -z], choice, row == 0 && self.level == 0);
                    }
                    if row == 0 && (j % 2 == 0 || cols < 3) && !reception {
                        self.pendant(x, floor, -z, height);
                    }
                }
            }
        }
    }

    fn loose(&mut self, name: &str, xyz: [f32; 3], yaw: f32) {
        let mut at = place(self.origin, xyz, [1.; 3]);
        at.rotate_local_y(yaw);
        self.out.parts.push(super::Part {
            key: name.into(),
            at,
            paint: None,
        });
    }

    // One shallow, lined window. Leave a clear gap to the curtain and
    // the back panelling. A corner return often has only a few inches
    // behind the glass, too little for a seat or even a pot.
    pub(super) fn pub_window(&mut self, t: &Tenant, x: f32, sill: f32, span: f32, choice: usize) {
        if self.depth < 1.35 {
            return;
        }
        if span >= 1.92 && choice % 4 != 1 {
            self.table(t, [x, sill, -0.55], choice, false);
        } else if span >= 0.82 {
            self.part("pottedSnake", [x, sill, -0.56], [0.83; 3]);
        }
    }

    pub(super) fn window_seats(&mut self, t: &Tenant, [x, floor, z]: [f32; 3], choice: usize) {
        self.part("roomLedge", [x, floor, z], [1.; 3]);
        for side in [-1., 1.] {
            self.loose("roomPerch", [x + side * 0.427, floor, z - 0.466], side * 0.22);
        }
        if self.level == 0 {
            let side = if choice % 2 == 0 { 1. } else { -1. };
            self.loose(t.cup(), [x + side * 0.407, floor + 1.032, z], side * 0.86);
        }
    }

    pub(super) fn table(&mut self, t: &Tenant, [x, floor, z]: [f32; 3], choice: usize, detail: bool) {
        use std::f32::consts::FRAC_PI_2;
        let cafe = matches!(t.family.as_str(), "cafe" | "bakery") || t.coffee_or_breakfast();
        let bar = t.family == "bar";
        let drinks = t.drinks_counter();
        let booth = !drinks && !cafe && (choice % 3 == 0 || bar);
        let round = !booth && (drinks || cafe || choice % 5 == 1);
        let chair = if drinks || cafe || t.seed % 2 == 1 {
            "roomBentwood"
        } else {
            "roomChair"
        };
        let top = floor + 0.758;
        self.part(if round { "roomRound" } else { "roomTable" }, [x, floor, z], [1.; 3]);
        if booth {
            self.part("roomBooth", [x, floor, z - 0.59], [1.; 3]);
        }
        for side in [-1., 1.] {
            let turn = side * FRAC_PI_2;
            // Leave space to pull out a chair. A turned chair should not
            // turn its soup plate, or its neighbour, with it.
            let jitter = ((choice + usize::from(side > 0.)) % 5) as f32 - 2.;
            let seat = x + side * (0.591 + jitter * 0.018);
            self.loose(
                chair,
                [seat, floor, z + if booth { 0.087 } else { jitter * 0.046 }],
                -turn + jitter * 0.105,
            );
            if detail && !drinks {
                if cafe {
                    if side > 0. || choice % 3 == 0 {
                        self.loose(
                            t.cup(),
                            [x + side * 0.198, top, z - 0.028 * jitter],
                            0.46 + jitter * 1.27,
                        );
                    }
                } else {
                    self.loose(
                        "roomService",
                        [x + side * if round { 0.189 } else { 0.222 }, top, z + 0.016 * jitter],
                        turn,
                    );
                }
            }
        }
        if self.level == 0 && (bar || (detail && t.stock[0] == "pasta" && choice % 2 == 0)) {
            self.loose("roomBottle", [x + 0.025, top, z - 0.202], 0.23 * choice as f32);
        }
        if detail && !drinks && t.stock[0] != "scoops" && choice % 3 != 1 {
            self.loose("roomPosy", [x - 0.022, top, z + 0.086], choice as f32 * 0.37);
        }
    }
}
