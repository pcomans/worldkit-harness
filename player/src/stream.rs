//! Keeps the right tiles of the world around the viewer.
//!
//! A tile gives way to its four children only once all of them are ready, so the
//! ground is always covered exactly once. Requests are ordered by how badly the
//! view needs them; a failed tile leaves its parent drawn and is asked for again.

use std::sync::Arc;

use bevy::{
    math::DVec2,
    platform::collections::{HashMap, HashSet},
    prelude::*,
};
use bevy_rapier3d::prelude::ColliderMassProperties;

use crate::{
    geo::{COARSEST, EARTH_M, FINEST, Frame, TileId},
    graphics::Graphics,
    haze::Haze,
    look::Surfaces,
    options::Options,
    props::Props,
    release::{Content, Page, Release, object},
    street::{FADE, Streets, Undressed},
    tile::Tile,
};

/// How far the world is drawn.
pub const REACH: f32 = 10_000.0;
/// A wide tile's points lie much farther apart than its heights are off, and along a coast that shows.
const COASTS: f32 = 2.5;
/// No ground is higher, metres.
const HIGHEST_GROUND: f64 = 9_000.0;
/// A tile refines when its simplification could show by more than this many pixels.
const MAX_ERROR_PX: f32 = 1.0;
/// The finest tiles, which carry the collision, are kept this near whatever the view.
pub const SOLID_REACH: f32 = 200.0;
/// The surroundings a person takes in at once. What is this near and still on its way, they are told of.
/// Less than `SOLID_REACH`, so that someone on the move is told only when the loading falls behind.
pub const VICINITY: f32 = 150.0;
/// An index page has the tiles of so many levels, and those below are in other pages.
const PAGE_LEVELS: u8 = 7;
const LEVELS: usize = (FINEST - COARSEST) as usize + 1;
/// Refinement is undone a little farther out than it is done.
const HYSTERESIS: f32 = 1.125;
/// Tiles are chosen for where the viewer will be as well as where they are.
const LOOK_AHEAD_S: f32 = 2.0;
/// So many tiles are on their way at once, from the first byte until they stand.
const IN_FLIGHT: usize = 96;
/// The same on a phone, where what is on its way must not add up: it takes several times the memory of
/// what has arrived, and what the program once took it keeps. At the start little has arrived yet.
const IN_FLIGHT_PHONE: usize = 8;
const FIRST_IN_FLIGHT_PHONE: usize = 16;
/// The same while a building close by is on its way, for ground beyond about `SOLID_REACH`. All files share
/// the line alike, so beside so many tiles the largest file, that of the landmark one stands at, came last.
const IN_FLIGHT_BESIDE_BUILDINGS: usize = 16;
/// At the start nothing farther off is asked for before what is this near stands. Side by side on a phone's
/// connection, the files of the whole city kept those of the street ahead waiting for half a minute.
/// Beyond it, coarser tiles do until the finer ones come.
const NEARBY: f32 = 100.0;
const SPAWNS_PER_FRAME: usize = 6;
/// The same for a film, which holds its clock while the world loads.
const SPAWNS_PER_FRAME_FILM: usize = 64;
/// A tile outlives its last use by this long, so turning back is free.
const KEEP_S: f32 = 8.0;
/// The same on a phone, which has no room for the place one left beside the one one goes to.
const KEEP_S_PHONE: f32 = 1.0;
pub const RETRY_S: f32 = 5.0;
/// The scene's origin follows the viewer beyond this distance.
const REBASE: f32 = 2_000.0;

/// Where the world is seen from, and how fast that moves.
#[derive(Resource, Default)]
pub struct Viewer {
    pub position: Vec3,
    pub velocity: Vec3,
    /// Pixels a radian of the view covers.
    pub sharpness: f32,
    budget: crate::memory::Budget,
    /// Everything this near is as fine as it was built, however little of that would show.
    pub detail_m: f32,
    /// How far off each level gives way at least, the coarsest first: finer ones carry trees, cars and
    /// other things that are drawn this far.
    pub carried_m: [f32; LEVELS],
    /// The lowest ground of the tile below, or the ground right below where that tile is a wide one.
    pub floor: f32,
    /// The lowest ground of all tiles that are loaded.
    pub lowest: f32,
}

/// Anything in the scene that is not a tile and must move with its origin.
#[derive(Component)]
pub struct Carried;

#[derive(Component)]
struct TileRoot(TileId);

#[derive(Component)]
struct TileVisual;

#[derive(Default)]
enum State {
    #[default]
    Wanted,
    Loading(Handle<Tile>),
    Ready {
        root: Entity,
        visual: Entity,
        relief: Arc<Vec<[Vec3; 3]>>,
        floor: f32,
        top: f32,
    },
    Failed {
        at: f32,
    },
}

#[derive(Default)]
struct Node {
    /// The local footprint is fixed until the scene origin moves. Height and the viewer's path are not.
    footprint: Option<(Vec2, Vec2)>,
    state: State,
    used: f32,
    /// Whether it is in the cut that is drawn now.
    shown: bool,
    refined: bool,
    /// Whether paint or stones are still on their way to it.
    undressed: bool,
    /// It failed to load and has not come since, though it may be on its way again.
    lost: bool,
}

impl Node {
    /// Whether it can take the place of the coarser tile around it.
    fn complete(&self) -> bool {
        matches!(self.state, State::Ready { .. }) && !self.undressed
    }

    /// The height of its highest point, once it is loaded.
    fn top(&self) -> Option<f32> {
        match self.state {
            State::Ready { top, .. } => Some(top),
            _ => None,
        }
    }
}

#[derive(Resource, Default)]
pub struct Streaming {
    /// The roots the world has, once it is known.
    roots: Option<HashSet<TileId>>,
    /// Whether it has tiles for the view from high up: then it has them for the whole Earth, and no edge.
    pub whole: bool,
    pages: HashMap<TileId, Handle<Page>>,
    /// When index pages failed to load.
    broken: HashMap<TileId, f32>,
    nodes: HashMap<TileId, Node>,
    missing: usize,
    /// Whether all that the first place needs at once has stood, with its paint and stones.
    around: bool,
    /// How many of those tiles stand, of how many, once the index says which they are.
    near: Option<(usize, usize)>,
    pages_pending: bool,
    /// Whether finer ground and buildings are on their way to the vicinity.
    arriving: bool,
    drawn: usize,
    pub finest_drawn: usize,
    begun: bool,
    /// How far the things in the tiles are drawn, in percent of the usual.
    objects: u32,
}

impl Streaming {
    /// Whether the current cut has tiles, excluding hidden ones kept for a return trip.
    #[cfg(any(not(target_arch = "wasm32"), test))]
    pub fn has_view(&self) -> bool {
        self.drawn > 0
    }

    pub fn settled(&self) -> bool {
        self.begun && self.missing == 0 && !self.pages_pending
    }

    /// Whether the player can look and walk around while the rest arrives.
    pub fn around(&self) -> bool {
        self.around
    }

    pub fn near(&self) -> Option<(usize, usize)> {
        self.near
    }

    pub fn arriving(&self) -> bool {
        self.arriving
    }

    pub fn missing(&self) -> usize {
        self.missing
    }

    pub fn loaded(&self) -> usize {
        self.nodes
            .values()
            .filter(|n| matches!(n.state, State::Ready { .. }))
            .count()
    }

    pub fn failed(&self) -> usize {
        self.nodes
            .values()
            .filter(|n| matches!(n.state, State::Failed { .. }))
            .count()
    }

    /// The tiles seen now, each with the height of its lowest ground.
    pub fn drawn(&self) -> impl Iterator<Item = (TileId, f32)> {
        self.nodes.iter().filter_map(|(id, n)| match n.state {
            State::Ready { floor, .. } if n.shown => Some((*id, floor)),
            _ => None,
        })
    }

    /// Lets every tile go, to be made again.
    pub fn start_over(&mut self, commands: &mut Commands) {
        for (_, node) in self.nodes.drain() {
            if let State::Ready { root, .. } = node.state {
                commands.entity(root).despawn();
            }
        }
    }

    /// Is there something to stand on at this spot, or certainly nothing there?
    pub fn ground(&self, lonlat: DVec2, pages: &Assets<Page>) -> Ground {
        let id = TileId::containing(FINEST, lonlat);
        match self.page(id.ancestor(COARSEST), pages) {
            Found::Pending => Ground::Coming,
            Found::Nothing => Ground::Unknown,
            Found::Page(page) => match underfoot(&page.tiles, id).map(|at| self.nodes.get(&at).map(|n| &n.state)) {
                None => Ground::Unknown,
                Some(Some(State::Ready { .. })) => Ground::Solid,
                Some(Some(State::Failed { .. })) => Ground::Failed,
                Some(_) => Ground::Coming,
            },
        }
    }

    /// The index page with a tile, through those above it.
    fn page<'a>(&self, tile: TileId, pages: &'a Assets<Page>) -> Found<'a> {
        let mut id = tile.root();
        if self.roots.as_ref().is_some_and(|roots| !roots.contains(&id)) {
            return Found::Nothing;
        }
        loop {
            let Some(page) = self.pages.get(&id).and_then(|h| pages.get(h)) else {
                return Found::Pending;
            };
            if page.children.is_empty() || tile.level < id.level + PAGE_LEVELS {
                return Found::Page(page);
            }
            match page.next(id, tile) {
                Some((next, _)) => id = next,
                None => return Found::Nothing,
            }
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Ground {
    Solid,
    Coming,
    /// The tile is in the world but could not be fetched.
    Failed,
    /// The world says nothing about this place.
    Unknown,
}

enum Found<'a> {
    Page(&'a Page),
    Pending,
    Nothing,
}

pub fn plugin(app: &mut App) {
    app.init_resource::<Viewer>().init_resource::<Streaming>().add_systems(
        Update,
        (rebase, stream)
            .chain()
            .in_set(StreamSet)
            .run_if(resource_exists::<World_>),
    );
}

#[derive(SystemSet, Clone, Debug, PartialEq, Eq, Hash)]
pub struct StreamSet;

/// The release this session is pinned to.
#[derive(Resource)]
pub struct World_(pub Handle<Release>);

/// Moves the origin under the viewer, and everything with it, in one step.
fn rebase(
    mut frame: ResMut<Frame>,
    mut viewer: ResMut<Viewer>,
    mut tiles: Query<(&TileRoot, &mut Transform), Without<Carried>>,
    mut carried: Query<&mut Transform, With<Carried>>,
) {
    if viewer.position.xz().length() < REBASE {
        return;
    }
    let old = *frame;
    *frame = Frame::at(old.to_earth(viewer.position).0);
    let moved = |p: Vec3| {
        let (lonlat, height) = old.to_earth(p);
        frame.to_scene(lonlat, height)
    };
    viewer.position = moved(viewer.position);
    for mut t in &mut carried {
        t.translation = moved(t.translation);
    }
    for (root, mut t) in &mut tiles {
        *t = frame.tile(root.0);
    }
}

fn footprint(id: TileId, frame: &Frame) -> (Vec2, Vec2) {
    let corner = frame.to_scene(id.corner(), 0.0).xz();
    (corner, corner + id.size_m().as_vec2())
}

/// How far places are from a tile, treating it as a block up to its `top`.
fn apart((min, max): (Vec2, Vec2), viewer: &Viewer, top: Option<f32>) -> impl Fn(Vec3) -> f32 + use<> {
    // Heights are not known before a tile loads; below 100 m the plan distance decides.
    let low = viewer.floor + 100.0;
    let top = top.unwrap_or(low).max(low);
    move |p| {
        let near = p.xz().clamp(min, max);
        Vec3::new(p.x - near.x, (p.y - top).max(0.0), p.z - near.y).length()
    }
}

/// Distance from the path the viewer is on to a tile.
fn distance(id: TileId, frame: &Frame, viewer: &Viewer, top: Option<f32>) -> f32 {
    if id.level < COARSEST {
        // Too wide to be flat, and too far off for where the viewer will be in a moment.
        // Its own top is no help: that is the Earth's curve.
        let (here, height) = frame.to_earth(viewer.position);
        let near = frame.to_scene(id.nearest(here), height.min(HIGHEST_GROUND));
        return near.distance(viewer.position);
    }
    along_path(footprint(id, frame), viewer, top)
}

fn along_path(bounds: (Vec2, Vec2), viewer: &Viewer, top: Option<f32>) -> f32 {
    let to = apart(bounds, viewer, top);
    let ahead = viewer.velocity * LOOK_AHEAD_S;
    let steps = (ahead.length() / 100.0).ceil().clamp(1.0, 24.0) as u32;
    (0..=steps)
        .map(|i| to(viewer.position + ahead * (i as f32 / steps as f32)))
        .fold(f32::MAX, f32::min)
}

/// The distance at which a level stops being good enough. Its geometric error halves with each level.
fn refines_at(level: u8, viewer: &Viewer) -> f32 {
    let error_m = 26_214.4 / (1u32 << level) as f32;
    let requested =
        (error_m * viewer.sharpness / MAX_ERROR_PX)
            .max(viewer.detail_m)
            .max(match level.checked_sub(COARSEST) {
                Some(finer) => viewer.carried_m[finer as usize],
                // All that is built is drawn as far as `REACH`, whatever is above it.
                None => REACH,
            });
    viewer.budget.reach(requested, SOLID_REACH)
}

/// The same for a tile this far away.
fn gives_way_at(level: u8, d: f32, height: f32, viewer: &Viewer) -> f32 {
    let at = refines_at(level, viewer);
    if level >= COARSEST {
        return at;
    }
    // From low down a coast is seen edge-on.
    let coasts = (COASTS * height / d.max(1.0)).clamp(1.0, COASTS);
    // The Earth hides what is past the horizon, and no mountain there stands out above it.
    let horizon = |height: f64| (height * (2.0 * EARTH_M + height)).sqrt() as f32;
    (at * coasts).min(horizon(height.max(0.0) as f64) + horizon(HIGHEST_GROUND))
}

/// What `carried_m` has to be for things of which each is in the tiles from one level on, and drawn so far.
fn carried(things: impl Iterator<Item = (u8, f32)>) -> [f32; LEVELS] {
    let mut out = [0.0; _];
    for (level, far) in things {
        for coarser in &mut out[..(level - COARSEST) as usize] {
            *coarser = far.max(*coarser);
        }
    }
    out
}

/// Within how many metres each level gives way to the next finer one, the finest first.
pub fn finer_within(viewer: &Viewer) -> impl Iterator<Item = f32> {
    (COARSEST..FINEST).rev().map(|level| refines_at(level, viewer))
}

/// How many of these tiles that are in use now can be shown, or failed: their parent is drawn instead. Of how many.
fn standing(nodes: &HashMap<TileId, Node>, now: f32, these: impl Fn(TileId) -> bool) -> (usize, usize) {
    let these = nodes.iter().filter(|(id, n)| n.used >= now && these(**id));
    these.fold((0, 0), |(stand, all), (_, n)| {
        let stands = n.complete() || matches!(n.state, State::Failed { .. });
        (stand + stands as usize, all + 1)
    })
}

/// What the index says of a tile.
#[derive(Clone, Copy)]
enum Listed<'a> {
    Tile(&'a Content),
    Nothing,
    /// Its page is on its way.
    Coming,
}

struct Cut<'a> {
    frame: &'a Frame,
    viewer: &'a Viewer,
    /// The viewer's, above the sea.
    height: f32,
    tile: &'a dyn Fn(TileId) -> Listed<'a>,
    /// The tiles whose pages are not there yet.
    unlisted: &'a mut Vec<TileId>,
    now: f32,
    wanted: &'a mut Vec<(f32, TileId, Content)>,
    drawn: &'a mut Vec<TileId>,
    arriving: &'a mut bool,
}

impl Cut<'_> {
    fn visit(&mut self, nodes: &mut HashMap<TileId, Node>, id: TileId, draw: bool) {
        if let Listed::Tile(content) = (self.tile)(id) {
            self.visit_tile(nodes, id, content, draw);
        }
    }

    fn visit_tile(&mut self, nodes: &mut HashMap<TileId, Node>, id: TileId, content: &Content, draw: bool) {
        let node = nodes.entry(id).or_default();
        let top = node.top();
        let bounds = *node.footprint.get_or_insert_with(|| footprint(id, self.frame));
        let d = if id.level < COARSEST {
            distance(id, self.frame, self.viewer, top)
        } else {
            along_path(bounds, self.viewer, top)
        };
        node.used = self.now;
        let near = gives_way_at(id.level, d, self.height, self.viewer);
        if !matches!(node.state, State::Ready { .. }) {
            self.wanted.push((d / near, id, content.clone()));
        }
        let near = near * if node.refined { HYSTERESIS } else { 1.0 };
        // The index cannot change during this traversal. Use the same four answers for
        // coverage, readiness and descent, and skip the index entirely beyond the split.
        let refine = id.level < FINEST && (d < near || self.viewer.budget.keep_children(node.refined, node.complete()));
        let children = refine
            .then(|| id.children().map(|k| (k, (self.tile)(k))))
            .filter(|listed| {
                if id.level >= COARSEST {
                    return listed.iter().any(|(_, entry)| !matches!(entry, Listed::Nothing));
                }
                // Far off something coarse is better than a gap. Request every missing page.
                let mut complete = true;
                for &(k, entry) in listed {
                    match entry {
                        Listed::Tile(_) => continue,
                        Listed::Coming => self.unlisted.push(k),
                        Listed::Nothing => {}
                    }
                    complete = false;
                }
                complete
            });
        node.refined = children.is_some();
        // What failed is not waited for: the message about it stays up until it comes.
        let mut coming = !matches!(node.state, State::Ready { .. }) && !node.lost;
        if let Some(children) = children {
            // The children cover the tile only when every one that exists is ready, with its paint and stones.
            let ready = children
                .iter()
                .all(|(k, entry)| !matches!(entry, Listed::Tile(_)) || nodes.get(k).is_some_and(Node::complete));
            coming = !children.iter().any(|(k, _)| nodes.get(k).is_some_and(|n| n.lost));
            for (k, entry) in children {
                if let Listed::Tile(child) = entry {
                    self.visit_tile(nodes, k, child, draw && ready);
                }
            }
            if ready {
                return;
            }
        }
        if draw {
            self.drawn.push(id);
            *self.arriving |= coming && apart(bounds, self.viewer, top)(self.viewer.position) < VICINITY;
        }
    }
}

/// Whether finer tiles were built under this one. Where none was, it is all there is.
fn has_finer(tiles: &HashMap<TileId, Content>, id: TileId) -> bool {
    id.level < FINEST && id.children().iter().any(|k| tiles.contains_key(k))
}

/// The tile one stands on at `id`: itself, or a coarser one that is all there is.
fn underfoot(tiles: &HashMap<TileId, Content>, id: TileId) -> Option<TileId> {
    let mut around = (COARSEST..=id.level).rev().map(|level| id.ancestor(level));
    let nearest = around.find(|at| tiles.contains_key(at))?;
    (!has_finer(tiles, nearest)).then_some(nearest)
}

/// Whether there is ground at `id`.
fn covers(tiles: &HashMap<TileId, Content>, id: TileId) -> bool {
    tiles.contains_key(&id) || underfoot(tiles, id).is_some()
}

/// So many tiles may be on their way when one more is asked for. `after` a building: that is close by and on
/// its way too, and this tile is not.
fn at_once(phone: bool, around: bool, after: bool) -> usize {
    match (phone, around) {
        (true, true) => IN_FLIGHT_PHONE,
        (true, false) => FIRST_IN_FLIGHT_PHONE,
        (false, _) if after => IN_FLIGHT_BESIDE_BUILDINGS,
        (false, _) => IN_FLIGHT,
    }
}

fn stream(
    mut commands: Commands,
    world: Res<World_>,
    releases: Res<Assets<Release>>,
    frame: Res<Frame>,
    mut viewer: ResMut<Viewer>,
    time: Res<Time<Real>>,
    server: Res<AssetServer>,
    pages: Res<Assets<Page>>,
    tiles: Res<Assets<Tile>>,
    mut streaming: ResMut<Streaming>,
    mut surfaces: Surfaces,
    mut props: ResMut<Props>,
    mut streets: Streets,
    (mut haze, graphics, options): (ResMut<Haze>, Res<Graphics>, Res<Options>),
    (mut visibility, mut buildings): (Query<&mut Visibility, With<TileVisual>>, crate::structures::TileChange),
    (undressed, submitted): (Query<(), With<Undressed>>, Option<Res<crate::upload::Submitted>>),
) {
    if frame.is_changed() {
        for node in streaming.nodes.values_mut() {
            node.footprint = None;
        }
    }
    let Some(release) = releases.get(&world.0) else { return };
    let now = time.elapsed_secs();
    let streaming = &mut *streaming;
    streaming.begun = true;
    if streaming.roots.is_none() {
        streaming.roots = Some(release.roots.keys().copied().collect());
    }
    // Things get their ranges when a tile is placed, so all are placed again.
    if streaming.objects != graphics.objects {
        streaming.objects = graphics.objects;
        streaming.start_over(&mut commands);
    }
    let phone = crate::touch::fingers();
    if phone {
        let loading = streaming
            .nodes
            .values()
            .filter(|n| matches!(n.state, State::Loading(_)))
            .count();
        let used = crate::memory::resident();
        let was_full = viewer.budget.full;
        viewer.budget.update(used, loading, now);
        if viewer.budget.full && !was_full {
            debug!(
                "phone graphics budget reached at {} MiB with {loading} tiles loading",
                used >> 20
            );
        }
    }
    viewer.detail_m = graphics.full_detail_m as f32;
    // A phone has little room for finer tiles farther out: there things end with them, until asked for farther off.
    viewer.carried_m = if crate::touch::fingers() && graphics.objects == 100 {
        default()
    } else {
        let things = props.5.iter().copied().chain(streets.reach());
        carried(things.map(|(level, m)| (level, m * graphics.farther() * FADE)))
    };
    for node in streaming.nodes.values_mut() {
        node.undressed = matches!(node.state, State::Ready { visual, .. } if undressed.contains(visual));
    }

    // The blocks within reach, and the index pages that lead to them.
    let here = TileId::containing(COARSEST, frame.to_earth(viewer.position).0);
    let mut blocks: HashMap<TileId, Option<&Page>> = default();
    let mut wanted = Vec::new();
    let mut drawn = Vec::new();
    let (mut near, mut unlisted) = (Vec::new(), Vec::new());
    streaming.pages_pending = false;
    for block in blocks_around(here) {
        let far = distance(block, &frame, &viewer, None);
        if far > REACH + block.size_m().as_vec2().length() {
            continue;
        }
        match streaming.page(block, &pages) {
            Found::Nothing => {
                blocks.insert(block, None);
            }
            Found::Pending => {
                streaming.pages_pending |= request_page(
                    &mut streaming.pages,
                    &mut streaming.broken,
                    now,
                    block,
                    release,
                    &pages,
                    &server,
                );
            }
            Found::Page(page) => {
                blocks.insert(block, Some(page));
                if far <= REACH {
                    near.push(block);
                }
            }
        }
    }
    // From the whole Earth down, if the world has that, else from each block.
    let roots: Vec<_> = release.roots.keys().copied().filter(|root| root.level == 0).collect();
    for root in &roots {
        if let Found::Pending = streaming.page(*root, &pages) {
            unlisted.push(*root);
        }
    }
    streaming.whole = roots
        .iter()
        .any(|root| matches!(streaming.page(*root, &pages), Found::Page(page) if page.tiles.contains_key(root)));
    let mut nodes = std::mem::take(&mut streaming.nodes);
    let mut arriving = false;
    let mut cut = Cut {
        frame: &frame,
        viewer: &viewer,
        height: frame.to_earth(viewer.position).1 as f32,
        tile: &|id| {
            let block = id.ancestor(id.level.min(COARSEST));
            let found = match blocks.get(&block) {
                Some(Some(page)) => Found::Page(page),
                Some(None) => Found::Nothing,
                None => streaming.page(block, &pages),
            };
            match found {
                Found::Page(page) => page.tiles.get(&id).map_or(Listed::Nothing, Listed::Tile),
                Found::Pending => Listed::Coming,
                Found::Nothing => Listed::Nothing,
            }
        },
        unlisted: &mut unlisted,
        now,
        wanted: &mut wanted,
        drawn: &mut drawn,
        arriving: &mut arriving,
    };
    for top in if streaming.whole { roots } else { near } {
        cut.visit(&mut nodes, top, true);
    }
    streaming.nodes = nodes;
    streaming.arriving = arriving;
    for tile in unlisted {
        streaming.pages_pending |= request_page(
            &mut streaming.pages,
            &mut streaming.broken,
            now,
            tile,
            release,
            &pages,
            &server,
        );
    }

    // Blocks come within reach and leave it far off, where another count shows it soon enough.
    haze.look(here, beside(here), blocks.len(), |id| {
        let page = blocks.get(&id.ancestor(COARSEST))?;
        Some(page.is_some_and(|page| covers(&page.tiles, id)))
    });
    let street_map = |id: TileId| {
        let block = id.ancestor(id.level.min(COARSEST));
        (*blocks.get(&block)?)?.streets.get(&id)
    };

    let first = |id: TileId| nearby(id, &frame, &viewer);
    // Move each wanted tile one step along, the most needed first. At the start those are the widest: until they
    // stand, nothing finer is drawn.
    let starts = |id: TileId| !streaming.around && id.level < COARSEST && first(id);
    wanted.sort_by(|a, b| starts(b.1).cmp(&starts(a.1)).then(a.0.total_cmp(&b.0)));
    streaming.missing = wanted.len();
    if !streaming.around && !streaming.pages_pending {
        let (stand, all) = standing(&streaming.nodes, now, first);
        streaming.near = Some((stand, all));
        streaming.around = stand == all;
    }
    #[cfg(target_arch = "wasm32")]
    let background = streaming.around && crate::pace::is_shown();
    #[cfg(not(target_arch = "wasm32"))]
    let background = streaming.around;
    // On a phone the previous requests still cost memory until they are released.
    let mut in_flight = streaming
        .nodes
        .values()
        .filter(|n| (phone || n.used == now) && matches!(n.state, State::Loading(_)))
        .count();
    let keep_s = if phone { KEEP_S_PHONE } else { KEEP_S };
    let building = !phone && buildings.arriving(viewer.position);
    let batch = if options.film.is_some() {
        SPAWNS_PER_FRAME_FILM
    } else {
        SPAWNS_PER_FRAME
    };
    let mut spawned = 0;
    for (_, id, content) in wanted {
        let close = || {
            let parent = above(id);
            let top = streaming.nodes.get(&parent).and_then(Node::top);
            distance(parent, &frame, &viewer, top) < SOLID_REACH * HYSTERESIS
        };
        let required = || id.level <= COARSEST || streaming.nodes[&id].refined || close();
        let allow = !phone || viewer.budget.admit(in_flight + 1) || required();
        let most = at_once(phone, streaming.around, building && !close());
        let alone = match streaming.page(id.ancestor(id.level.min(COARSEST)), &pages) {
            Found::Page(page) => !has_finer(&page.tiles, id),
            _ => false,
        };
        let node = streaming.nodes.get_mut(&id).unwrap();
        let next = match (&node.state, &content) {
            (State::Wanted, Content::OpenWater) if streets.ready() => {
                let (root, visual) = spawn_root(&mut commands, id, &frame);
                let level = release.water_level.unwrap_or(0.0);
                surfaces.spawn_water(&mut commands, root, visual, id, level, alone, streets.water());
                State::Ready {
                    root,
                    visual,
                    relief: default(),
                    floor: level,
                    top: level,
                }
            }
            (State::Wanted, Content::Glb(hash)) if in_flight < most && (background || first(id)) && allow => {
                in_flight += 1;
                State::Loading(server.load(object(hash, "tile")))
            }
            (State::Failed { at }, _) if now - at > RETRY_S => State::Wanted,
            (State::Loading(handle), _) => {
                if server.load_state(handle).is_failed() {
                    error!("tile {id:?} could not be loaded; asking again in {RETRY_S} s");
                    State::Failed { at: now }
                } else if let Some(tile) = tiles.get(handle)
                    && spawned < batch
                    && streets.ready()
                    // Keep the parent covering this tile until every part can draw.
                    && submitted.as_ref().is_none_or(|s| tile.parts.iter().all(|(mesh, ..)| s.meshes.contains(&mesh.id())))
                {
                    if tile.id != id {
                        error!("tile {id:?} holds {:?} instead", tile.id);
                        commands.trigger(crate::IncompleteScene);
                        State::Failed { at: now }
                    } else {
                        spawned += 1;
                        let (root, visual) = spawn_root(&mut commands, id, &frame);
                        #[cfg(not(target_arch = "wasm32"))]
                        if let Some(geometry) = &tile.inspection {
                            commands.entity(visual).insert(geometry.clone());
                        }
                        for (mesh, bounds, surface) in &tile.parts {
                            let mut surface = surface.clone();
                            if props.4 {
                                crate::tile::mark(&mut surface);
                            }
                            if !streets.spawn(
                                &mut commands,
                                visual,
                                mesh,
                                *bounds,
                                &surface,
                                id,
                                street_map(id),
                                &server,
                            ) {
                                surfaces.spawn(&mut commands, visual, mesh, *bounds, &surface, release, &server);
                            }
                        }
                        for collider in &tile.colliders {
                            // The ground never moves: weighing it would be for nothing.
                            let weight = ColliderMassProperties::MassProperties(default());
                            commands.spawn((collider.clone(), weight, Transform::default(), ChildOf(root)));
                        }
                        for fixture in &tile.fixtures {
                            crate::look::fixture(&mut commands, visual, fixture, id.size_m().as_vec2());
                        }
                        // Until all around the start stands, no other tile is asked for.
                        let opening = !streaming.around;
                        props.spawn(&mut commands, root, visual, tile, &server, graphics.farther(), opening);
                        streets.furnish(&mut commands, visual, tile, &props, graphics.farther());
                        State::Ready {
                            root,
                            visual,
                            relief: tile.relief.clone(),
                            floor: tile.floor,
                            top: tile.top,
                        }
                    }
                } else {
                    continue;
                }
            }
            _ => continue,
        };
        node.lost = match next {
            State::Failed { .. } => true,
            State::Ready { .. } => false,
            _ => node.lost,
        };
        node.state = next;
    }

    // Draw the cut, hide the rest, and let go of what has not been used for a while.
    streaming.drawn = drawn.len();
    streaming.finest_drawn = drawn.iter().filter(|id| id.level == FINEST).count();
    let drawn: HashSet<_> = drawn.into_iter().collect();
    let below = TileId::containing(FINEST, frame.to_earth(viewer.position).0);
    let mut lowest = f32::MAX;
    let (mut leaving, mut entering, mut retired) = (Vec::new(), Vec::new(), Vec::new());
    streaming.nodes.retain(|id, node| {
        let keep = node.used == now || (!viewer.budget.full && now - node.used < keep_s);
        let was_shown = std::mem::replace(&mut node.shown, drawn.contains(id));
        if let State::Ready {
            root,
            visual,
            relief,
            floor,
            ..
        } = &mut node.state
        {
            if node.shown && id.level >= below.root_level() && below.ancestor(id.level) == *id {
                viewer.floor = if relief.is_empty() {
                    *floor
                } else {
                    // The lowest point of a wide tile says how far the Earth curves away, not where the ground is.
                    height_in(relief, frame.tile(*id), viewer.position).unwrap_or(viewer.floor)
                };
            }
            if id.level >= COARSEST {
                lowest = lowest.min(*floor);
            }
            let (root, visual) = (*root, *visual);
            if node.shown != was_shown {
                if node.shown {
                    entering.push(visual);
                } else {
                    leaving.push(visual);
                }
            }
            if !keep {
                retired.push(root);
            } else if let Ok(mut v) = visibility.get_mut(visual) {
                v.set_if_neq(if node.shown {
                    Visibility::Inherited
                } else {
                    Visibility::Hidden
                });
            }
        }
        keep
    });
    // Keep the displayed children alive until the new owners have taken
    // them, even when a memory limit retires the old tiles immediately.
    buildings.transfer(&mut commands, &leaving, &entering);
    for root in retired {
        commands.entity(root).despawn();
    }
    if lowest < f32::MAX {
        viewer.lowest = lowest;
    }
}

/// The height of the topmost of a tile's faces over or under a place in the scene.
fn height_in(relief: &[[Vec3; 3]], tile: Transform, at: Vec3) -> Option<f32> {
    relief
        .iter()
        .filter_map(|face| crate::street::face_at(&face.map(|p| tile.transform_point(p)), at.xz()))
        .map(|(height, _)| height)
        .max_by(f32::total_cmp)
}

fn spawn_root(commands: &mut Commands, id: TileId, frame: &Frame) -> (Entity, Entity) {
    let root = commands
        .spawn((TileRoot(id), frame.tile(id), Visibility::default()))
        .id();
    let visual = commands
        .spawn((TileVisual, Transform::default(), Visibility::Hidden, ChildOf(root)))
        .id();
    (root, visual)
}

/// The tile whose square is drawn at once: its parent, and the whole Earth stands for itself.
fn above(id: TileId) -> TileId {
    id.ancestor(id.level.saturating_sub(1))
}

/// Whether the start waits for this tile. One is drawn once the four of its square are there, at every level
/// from the Earth down, so what is nearby needs those beside it. Heights say nothing yet: the ground of a wide
/// tile can lie kilometres below the street.
fn nearby(id: TileId, frame: &Frame, viewer: &Viewer) -> bool {
    let here = frame.to_earth(viewer.position).0;
    let there = above(id).nearest(here);
    frame.to_scene(there, 0.0).distance(frame.to_scene(here, 0.0)) < NEARBY
}

/// How many blocks lie on each side of one: as far as the world is drawn and one more, because whether the
/// last tiles lie on the edge depends on it.
fn beside(block: TileId) -> UVec2 {
    (REACH / block.size_m().as_vec2()).ceil().as_uvec2() + 1
}

/// The blocks that may be within reach from somewhere in `here`, each once.
fn blocks_around(here: TileId) -> impl Iterator<Item = TileId> {
    let up = beside(here).y;
    (here.y.saturating_sub(up)..=(here.y + up).min((1 << COARSEST) - 1)).flat_map(move |y| {
        // Rows can be of tiles of another width.
        let first = TileId { x: 0, y, ..here };
        let middle = (here.x * here.span() + here.span() / 2) / first.span();
        let columns = first.columns();
        // From either end of this block, which can be wider than those of the row.
        let across = (beside(first).x + (here.span() / first.span()).saturating_sub(1)).min(columns / 2 - 1);
        (middle + columns - across..=middle + columns + across).map(move |x| TileId {
            x: x % columns,
            ..first
        })
    })
}

/// Asks for the first missing page on the way to a tile. False when a page is broken: nothing more will come.
fn request_page(
    have: &mut HashMap<TileId, Handle<Page>>,
    broken: &mut HashMap<TileId, f32>,
    now: f32,
    tile: TileId,
    release: &Release,
    pages: &Assets<Page>,
    server: &AssetServer,
) -> bool {
    let root = tile.root();
    let mut next = release.roots.get(&root).map(|file| (root, file));
    while let Some((id, file)) = next {
        let handle = have.entry(id).or_insert_with(|| server.load(object(file, "page")));
        match pages.get(&*handle) {
            Some(_) if tile.level < id.level + PAGE_LEVELS => return false,
            Some(page) => next = page.next(id, tile),
            None if server.load_state(&*handle).is_failed() => {
                match broken.get(&id) {
                    None => {
                        error!("index page {id:?} could not be loaded; asking again in {RETRY_S} s");
                        broken.insert(id, now);
                    }
                    Some(at) if now - at > RETRY_S => {
                        broken.remove(&id);
                        have.remove(&id);
                    }
                    Some(_) => {}
                }
                return true;
            }
            None => return true,
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_block_under_a_root_the_world_lacks_is_off_the_map() {
        let (pages, place) = (Assets::<Page>::default(), DVec2::new(20.0, 60.5));
        let root = TileId::containing(7, place);
        let mut streaming = Streaming::default();
        assert_eq!(streaming.ground(place, &pages), Ground::Coming, "no world yet");
        streaming.roots = Some(HashSet::from_iter([root]));
        assert_eq!(streaming.ground(place, &pages), Ground::Coming);
        streaming.roots = Some(default());
        assert_eq!(streaming.ground(place, &pages), Ground::Unknown);
    }

    #[test]
    fn no_block_within_reach_is_left_out_where_tiles_widen() {
        for lat in [38.0, 60.4, 60.468, 60.469, 60.55, -75.93, 75.94, -82.97, 83.9] {
            for lon in [-179.999, 20.013] {
                let place = DVec2::new(lon, lat);
                let (here, frame) = (TileId::containing(COARSEST, place), Frame::at(place));
                let blocks: Vec<_> = blocks_around(here).collect();
                let found: HashSet<_> = blocks.iter().copied().collect();
                assert_eq!(found.len(), blocks.len(), "each once");
                assert!(blocks.iter().all(|b| b.x < b.columns()));
                for step in 0..720 {
                    let (sin, cos) = (step as f32).to_radians().sin_cos();
                    for metres in [0.0, 900.0, 5000.0, REACH] {
                        let there = frame.to_earth(Vec3::new(sin * metres, 0.0, cos * metres)).0;
                        assert!(
                            found.contains(&TileId::containing(COARSEST, there)),
                            "{lat}: {step} {metres}"
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn a_wide_tile_says_how_high_the_ground_is_in_it() {
        let place = DVec2::new(20.3, 40.2);
        for level in [3, 7, 10, COARSEST - 1] {
            let id = TileId::containing(level, place);
            let size = id.size_m().as_vec2() / 16.0;
            // A plateau 1600 m high, with a side that reaches down, as skirts do.
            let point = |x: i32, y: i32, up| id.bend().place(Vec3::new(x as f32 * size.x, up, y as f32 * size.y));
            let mut relief = vec![[point(0, 0, 1600.0), point(0, 16, 1600.0), point(0, 0, 0.0)]];
            for (x, y) in (0..16).flat_map(|x| (0..16).map(move |y| (x, y))) {
                let [a, b, c, d] = [(0, 0), (0, 1), (1, 0), (1, 1)].map(|(i, j)| point(x + i, y + j, 1600.0));
                relief.extend([[a, b, c], [c, b, d]]);
            }
            let frame = Frame::at(place + DVec2::new(0.01, -0.01));
            let height = height_in(&relief, frame.tile(id), frame.to_scene(place, 30.0)).unwrap();
            // Between its points a tile is flat and the Earth is not.
            let sags = size.length_squared() / 8.0 / 6.3e6 + 1.0;
            assert!((-sags..1.0).contains(&(height - 1600.0)), "level {level}: {height}");
        }
    }

    #[test]
    fn a_tile_is_replaced_only_by_tiles_that_have_their_paint() {
        let ready = |undressed| Node {
            state: State::Ready {
                root: Entity::PLACEHOLDER,
                visual: Entity::PLACEHOLDER,
                relief: default(),
                floor: 0.0,
                top: 0.0,
            },
            undressed,
            ..default()
        };
        assert!(ready(false).complete());
        assert!(!ready(true).complete());
        assert!(!Node::default().complete());

        // The page is uncovered once those nearby stand, whatever is still missing farther off.
        let tile = |x| TileId { level: FINEST, x, y: 0 };
        let near = |id: TileId| id.x < 2;
        let used = |node| Node { used: 1.0, ..node };
        let mut nodes: HashMap<_, _> = [(tile(0), used(ready(false))), (tile(5), used(default()))]
            .into_iter()
            .collect();
        assert_eq!(standing(&nodes, 1.0, near), (1, 1));
        nodes.insert(tile(1), used(ready(true)));
        assert_eq!(standing(&nodes, 1.0, near), (1, 2), "its paint is still on its way");
        assert_eq!(standing(&nodes, 2.0, near), (0, 0), "left behind");
        let failed = Node {
            state: State::Failed { at: 0.0 },
            ..default()
        };
        nodes.insert(tile(1), used(failed));
        assert_eq!(
            standing(&nodes, 1.0, near),
            (2, 2),
            "one that failed keeps nobody waiting"
        );
    }
}

#[test]
fn a_cached_tile_alone_does_not_cover_the_current_view() {
    let mut streaming = Streaming::default();
    let id = TileId::containing(COARSEST, DVec2::ZERO);
    streaming.nodes.insert(
        id,
        Node {
            state: State::Ready {
                root: Entity::PLACEHOLDER,
                visual: Entity::PLACEHOLDER,
                relief: default(),
                floor: 0.,
                top: 0.,
            },
            ..default()
        },
    );
    assert_eq!(streaming.loaded(), 1);
    assert!(!streaming.has_view());
}

#[test]
fn the_vicinity_is_arriving_while_a_coarser_tile_stands_in_for_it() {
    let place = DVec2::new(10.0, 20.0);
    let frame = Frame::at(place);
    let coarse = TileId::containing(FINEST - 1, place);
    let state = || State::Ready {
        root: Entity::PLACEHOLDER,
        visual: Entity::PLACEHOLDER,
        relief: default(),
        floor: 0.0,
        top: 0.0,
    };
    let ready = || Node {
        state: state(),
        ..default()
    };
    let tiles: HashMap<_, _> = std::iter::once(coarse)
        .chain(coarse.children())
        .map(|id| (id, Content::Glb("a".into())))
        .collect();
    let arriving = |away: f32, velocity: Vec3, child: Node| {
        let viewer = Viewer {
            position: frame.to_scene(coarse.corner(), 0.0) + Vec3::new(-away, 0.0, 10.0),
            velocity,
            sharpness: 771.0,
            ..default()
        };
        let mut nodes: HashMap<_, _> = tiles.keys().map(|id| (*id, ready())).collect();
        nodes.insert(coarse.children()[0], child);
        let listed = std::cell::RefCell::new(HashSet::<TileId>::default());
        let mut arriving = false;
        Cut {
            frame: &frame,
            viewer: &viewer,
            height: 0.0,
            tile: &|id| {
                assert!(listed.borrow_mut().insert(id), "listed {id:?} twice in one traversal");
                tiles.get(&id).map_or(Listed::Nothing, Listed::Tile)
            },
            unlisted: &mut Vec::new(),
            now: 1.0,
            wanted: &mut Vec::new(),
            drawn: &mut Vec::new(),
            arriving: &mut arriving,
        }
        .visit(&mut nodes, coarse, true);
        arriving
    };
    let still = Vec3::ZERO;
    assert!(arriving(100.0, still, default()));
    assert!(!arriving(100.0, still, ready()), "all of it stands");
    assert!(!arriving(170.0, still, default()), "it is asked for, and not near yet");
    assert!(!arriving(170.0, Vec3::X * 30.0, default()), "nor when it soon will be");
    let again = Node {
        lost: true,
        ..default()
    };
    assert!(!arriving(100.0, still, again), "one that failed may never come");
}

#[test]
fn the_start_waits_until_the_street_is_drawn_and_not_the_earth() {
    let place = DVec2::new(10.003, 20.004);
    let frame = Frame::at(place);
    // The flat face of the whole Earth's tile lies far below the street.
    let viewer = Viewer {
        position: frame.to_scene(place, 2.0),
        floor: -3_600.0,
        sharpness: 771.0,
        ..default()
    };
    let content = Content::Glb("a".into());
    let mut nodes = HashMap::default();
    // Only what the start waits for arrives.
    for _ in 0..=FINEST {
        let (mut wanted, mut drawn) = (Vec::new(), Vec::new());
        Cut {
            frame: &frame,
            viewer: &viewer,
            height: 2.0,
            tile: &|_| Listed::Tile(&content),
            unlisted: &mut Vec::new(),
            now: 1.0,
            wanted: &mut wanted,
            drawn: &mut drawn,
            arriving: &mut false,
        }
        .visit(&mut nodes, TileId::containing(0, place), true);
        let (stand, all) = standing(&nodes, 1.0, |id| nearby(id, &frame, &viewer));
        if stand == all {
            let here = drawn.iter().find(|id| TileId::containing(id.level, place) == **id);
            assert_eq!(here.map(|id| id.level), Some(FINEST));
            return;
        }
        for (_, id, _) in wanted.iter().filter(|(_, id, _)| nearby(*id, &frame, &viewer)) {
            nodes.get_mut(id).unwrap().state = State::Ready {
                root: Entity::PLACEHOLDER,
                visual: Entity::PLACEHOLDER,
                relief: default(),
                floor: 0.0,
                top: 0.0,
            };
        }
    }
    panic!("what is nearby never stands");
}

#[test]
fn what_lies_past_the_horizon_stays_coarse() {
    let viewer = Viewer {
        sharpness: 771.0,
        ..default()
    };
    let at = |height| gives_way_at(4, 400_000.0, height, &viewer);
    assert!(at(2.0) < 400_000.0, "{}", at(2.0));
    assert!(at(20_000.0) > 400_000.0, "{}", at(20_000.0));
    // Along the ground a coast 20 km away is a line, from above it is a shape.
    let coast = |height| gives_way_at(10, 20_000.0, height, &viewer);
    assert!(coast(2.0) < 20_000.0 && coast(20_000.0) > 20_000.0);
}

#[test]
fn from_high_up_a_wide_tile_gives_way_only_to_four() {
    let place = DVec2::new(10.0, 20.0);
    let (frame, id) = (Frame::at(place), TileId::containing(9, place));
    let drawn = |missing: Option<Listed<'static>>, height: f32| {
        let viewer = Viewer {
            position: Vec3::Y * height,
            sharpness: 771.0,
            ..default()
        };
        let content = Content::Glb("a".into());
        let gone = std::cell::Cell::new(missing);
        let ready = || Node {
            state: State::Ready {
                root: Entity::PLACEHOLDER,
                visual: Entity::PLACEHOLDER,
                relief: default(),
                floor: 0.0,
                top: 0.0,
            },
            ..default()
        };
        let mut nodes: HashMap<_, _> = id.children().into_iter().chain([id]).map(|id| (id, ready())).collect();
        let (mut drawn, mut unlisted) = (Vec::new(), Vec::new());
        Cut {
            frame: &frame,
            viewer: &viewer,
            height,
            tile: &|k| match (k == id.children()[3], k.level) {
                (true, _) if matches!(gone.get(), Some(Listed::Coming)) => Listed::Coming,
                (true, _) if gone.get().is_some() => Listed::Nothing,
                (_, 9 | 10) => Listed::Tile(&content),
                _ => Listed::Nothing,
            },
            unlisted: &mut unlisted,
            now: 1.0,
            wanted: &mut Vec::new(),
            drawn: &mut drawn,
            arriving: &mut false,
        }
        .visit(&mut nodes, id, true);
        (drawn, unlisted)
    };
    assert_eq!(drawn(None, 20_000.0).0.len(), 4);
    assert_eq!(drawn(None, 200_000.0).0, [id], "from so high it is fine enough");
    assert_eq!(
        drawn(Some(Listed::Nothing), 20_000.0).0,
        [id],
        "three would leave a gap"
    );
    assert_eq!(
        drawn(Some(Listed::Coming), 20_000.0),
        (vec![id], vec![id.children()[3]])
    );
}

#[test]
fn a_coarsest_tile_with_nothing_finer_stays_when_one_stands_on_it() {
    let place = DVec2::new(10.0, 20.0);
    let (frame, id) = (Frame::at(place), TileId::containing(COARSEST, place));
    let viewer = Viewer {
        position: frame.to_scene(place, 0.0),
        sharpness: 771.0,
        ..default()
    };
    let drawn = |tiles: HashMap<TileId, Content>| {
        let mut drawn = Vec::new();
        Cut {
            frame: &frame,
            viewer: &viewer,
            height: 0.0,
            tile: &|id| tiles.get(&id).map_or(Listed::Nothing, Listed::Tile),
            unlisted: &mut Vec::new(),
            now: 1.0,
            wanted: &mut Vec::new(),
            drawn: &mut drawn,
            arriving: &mut false,
        }
        .visit(&mut HashMap::default(), id, true);
        drawn
    };
    let tile = |id| (id, Content::Glb("a".into()));
    let alone: HashMap<_, _> = [tile(id)].into_iter().collect();
    let cell = TileId::containing(16, place);
    assert!(covers(&alone, cell), "the haze leaves it clear");
    assert_eq!(drawn(alone), [id]);
    let other = TileId { x: cell.x ^ 1, ..cell };
    let built: HashMap<_, _> = [id, cell.ancestor(15), cell].map(tile).into_iter().collect();
    assert!(
        covers(&built, cell) && !covers(&built, other),
        "where there are cells, a gap between them is one"
    );
    let spot = TileId::containing(FINEST, place);
    assert_eq!(underfoot(&[tile(id)].into_iter().collect(), spot), Some(id));
    assert_eq!(underfoot(&built, TileId::containing(FINEST, other.corner())), None);

    // Beside built cells, a cell and a quarter that are all there is of their places.
    let quarter = cell.ancestor(15);
    let quarter = TileId {
        x: quarter.x ^ 1,
        ..quarter
    };
    let finer = cell.children().map(tile);
    let joined: HashMap<_, _> = built
        .into_iter()
        .chain([tile(other), tile(quarter)])
        .chain(finer)
        .collect();
    for lone in [other, quarter] {
        let down = FINEST - lone.level;
        let spot = TileId {
            level: FINEST,
            x: lone.x << down,
            y: lone.y << down,
        };
        assert!(covers(&joined, spot.ancestor(16)), "the haze leaves it clear");
        assert_eq!(underfoot(&joined, spot), Some(lone));
    }
}

#[test]
fn ground_farther_off_leaves_the_line_to_a_building_close_by() {
    assert!(at_once(false, true, true) < IN_FLIGHT / 4);
    assert_eq!(
        at_once(false, true, false),
        IN_FLIGHT,
        "ground close by waits for no building"
    );
    for around in [false, true] {
        let phone = [false, true].map(|after| at_once(true, around, after));
        assert!(
            phone[0] == phone[1] && phone[0] <= IN_FLIGHT_BESIDE_BUILDINGS,
            "a phone has few on their way anyway"
        );
    }
}

#[test]
fn a_viewer_on_a_tall_roof_is_at_it() {
    let place = DVec2::new(10.0, 20.0);
    let frame = Frame::at(place);
    let id = TileId::containing(FINEST, place);
    let viewer = Viewer {
        position: frame.to_scene(id.corner(), 0.0) + Vec3::new(1.0, 350.0, 1.0),
        ..default()
    };
    let away = |top| distance(id, &frame, &viewer, top).round();
    assert_eq!(away(Some(330.0)), 20.0);
    assert_eq!(away(Some(8.0)), 250.0, "a low one is as far as one not loaded yet");
    assert_eq!(away(None), 250.0);
}

#[test]
fn things_keep_the_tiles_that_carry_them() {
    let mut viewer = Viewer {
        sharpness: 771.0,
        ..default()
    };
    let usual: Vec<_> = finer_within(&viewer).collect();
    // Benches are in the finest tiles alone, trees in the two finest and cars in three.
    let things = [(FINEST, 440.0), (FINEST - 1, 1760.0), (FINEST - 2, 2640.0)];
    viewer.carried_m = carried(things.into_iter());
    let now: Vec<_> = finer_within(&viewer).collect();
    // A level comes only out of the one before.
    assert_eq!(now, [440.0, 1760.0, 2640.0, 2640.0]);
    // What is asked for first is told by this too, the finest tiles among it.
    assert_eq!(refines_at(FINEST, &viewer), SOLID_REACH);
    viewer.carried_m = carried([(FINEST, 100.0)].into_iter());
    assert_eq!(finer_within(&viewer).collect::<Vec<_>>(), usual);
}

#[test]
fn detail_radius_only_extends_normal_refinement() {
    let mut viewer = Viewer {
        sharpness: 771.0,
        ..default()
    };
    assert_eq!(refines_at(FINEST - 1, &viewer), SOLID_REACH);
    let far = refines_at(COARSEST, &viewer);
    viewer.detail_m = 900.0;
    assert_eq!(refines_at(FINEST - 1, &viewer), 900.0);
    assert_eq!(refines_at(COARSEST, &viewer), far);
    viewer.detail_m = 2200.0;
    for level in COARSEST..FINEST {
        assert_eq!(refines_at(level, &viewer), 2200.0);
    }
}
