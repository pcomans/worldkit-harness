//! Each authored level is a separate flat GLB. A tile owns its instances.
//! Ordinary structures release unused levels. While a closer level is on its
//! way and nothing stands yet, the simplest one does. The four shared facade files
//! stay resident once requested, including when a tile leaves the view.
use crate::{
    facade::{Draw, Facade, Kit, Portal, Prepared, occlusion::Walls},
    look::Programs,
    stream::{RETRY_S, VICINITY},
};
use bevy::{
    asset::RenderAssetUsages,
    camera::{
        primitives::{Aabb, Frustum},
        visibility::{NoFrustumCulling, VisibleEntities},
    },
    gltf::{Gltf, GltfLoaderSettings, GltfMesh},
    mesh::skinning::SkinnedMesh,
    prelude::*,
};
use serde::Deserialize;

#[derive(Deserialize)]
pub struct Level {
    pub file: String,
    pub bytes: u64,
    pub until_m: f32,
}

// Mesh handles alone do not keep the source GLB loaded for other instances.
// Despawning this level releases its share of the file.
#[derive(Component)]
struct DisplayedLevel {
    _file: Handle<Gltf>,
}

/// So small nobody sees it, and yet drawn.
const UNSEEN: Vec3 = Vec3::splat(1e-5);
/// A program is asked for only once something needs it, up to three frames after that is there. Every program
/// has to be built for this many frames.
const DRAWABLE: u32 = 5;

/// What takes the place of the level that stands. It is there already, too small to see, so that the
/// programs that draw it get built. Changed at once, there was a gap until they were.
struct Next {
    level: usize,
    child: Entity,
    /// Frames since then, or since a program was last missing.
    frames: u32,
}

#[derive(Component)]
pub struct Instance {
    // A camera can move inside this sphere without crossing either LOD threshold.
    checked_at: Vec3,
    safe_squared: f32,
    facade: Option<Facade>,
    levels: Vec<(f32, String)>,
    /// What the model fills in its own frame. A landmark is as near as its nearest part.
    bounds: [Vec3; 2],
    shown: Option<(usize, Entity)>,
    prepared: Option<Prepared>,
    early: Option<Box<Prepared>>,
    previous: f32,
    pending: Option<(usize, Handle<Gltf>, Option<f32>)>,
    /// The simplest level, on its way too while nothing stands here: it is small and comes long before
    /// what is pending. One that fails is not asked for again, what is pending is.
    stand_in: Option<Handle<Gltf>>,
    next: Option<Next>,
    /// What is pending failed to load before, though it may be on its way again.
    lost: bool,
}

impl Instance {
    pub fn new(levels: &[(f32, String)], bounds: [Vec3; 2], farther: f32) -> Self {
        Self {
            checked_at: Vec3::ZERO,
            safe_squared: 0.,
            levels: levels.iter().map(|(m, path)| (m * farther, path.clone())).collect(),
            bounds,
            facade: None,
            shown: None,
            pending: None,
            stand_in: None,
            next: None,
            prepared: None,
            early: None,
            previous: f32::INFINITY,
            lost: false,
        }
    }
    pub fn with_facade(mut self, facade: Option<Facade>) -> Self {
        self.facade = facade;
        self
    }
    fn distance(&self, at: &GlobalTransform, viewer: Vec3) -> f32 {
        let p = at.affine().inverse().transform_point3(viewer);
        p.distance(p.clamp(self.bounds[0], self.bounds[1]))
    }
    pub fn loading(&self) -> bool {
        self.pending.is_some()
    }
    /// A visible street frontage has no geometry in the tile itself.
    /// Hidden tiles, the two far levels and detail swaps can finish later.
    pub fn holds_opening(&self) -> bool {
        self.facade.is_some() && self.shown.is_none() && matches!(self.pending, Some((0 | 1, ..)))
    }
    /// Whether so near a building is still missing, or plainer than it will be. One level behind is
    /// only the usual change of detail. What failed is not waited for: a message says so.
    pub fn arriving(&self, at: &GlobalTransform, viewer: Vec3) -> bool {
        matches!(&self.pending, Some((i, ..)) if self.shown.is_none_or(|(shown, _)| shown > i + 1))
            && !self.lost
            && self.distance(at, viewer) < VICINITY
    }
    fn wanted(&self, distance: f32) -> Option<usize> {
        if let Some((i, _)) = self.shown {
            // Avoid repeated fetches when walking along a boundary.
            if distance <= self.levels[i].0 * 1.05 && (i == 0 || distance > self.levels[i - 1].0 * 0.95) {
                return Some(i);
            }
        }
        self.levels.iter().position(|(end, _)| distance <= *end)
    }
}

/// Only placements in tiles entering and leaving this frame's cut can
/// change owners. Ordinary structures already prepare in hidden tiles.
#[derive(bevy::ecs::system::SystemParam)]
pub struct TileChange<'w, 's> {
    children: Query<'w, 's, &'static Children>,
    placed: Query<'w, 's, &'static mut Instance>,
    groups: Query<'w, 's, (&'static crate::clusters::TileModels, &'static InheritedVisibility)>,
    places: Query<'w, 's, (Entity, &'static GlobalTransform, &'static InheritedVisibility), With<Instance>>,
}

impl TileChange<'_, '_> {
    /// Whether a building close by is still missing, or plainer than it will be. One in a hidden tile can wait.
    pub fn arriving(&self, viewer: Vec3) -> bool {
        self.groups.iter().any(|(group, seen)| group.late && seen.get())
            || self
                .places
                .iter()
                .any(|(id, at, seen)| seen.get() && self.placed.get(id).is_ok_and(|b| b.arriving(at, viewer)))
    }
}

impl TileChange<'_, '_> {
    pub fn transfer(&mut self, commands: &mut Commands, leaving: &[Entity], entering: &[Entity]) {
        if leaving.is_empty() || entering.is_empty() {
            return;
        }
        let mut owners = bevy::platform::collections::HashMap::new();
        for children in self.children.iter_many(leaving).flatten() {
            for id in children.iter() {
                if let Ok(b) = self.placed.get(id)
                    && let Some(f) = &b.facade
                    && (b.shown.is_some() || b.pending.is_some())
                {
                    owners.insert(f.key.clone(), id);
                }
            }
        }
        if owners.is_empty() {
            return;
        }
        for children in self.children.iter_many(entering).flatten() {
            for id in children.iter() {
                let Some(f) = self.placed.get(id).ok().and_then(|b| b.facade.as_ref()) else {
                    continue;
                };
                let Some(old) = owners.remove(&f.key) else {
                    continue;
                };
                let [mut from, mut to] = self.placed.get_many_mut([old, id]).unwrap();
                if from.facade != to.facade || from.levels != to.levels {
                    continue;
                }
                // The tile-local transforms and collisions stay where they
                // were placed. Only the drawing and work in progress move.
                to.shown = from.shown.take();
                to.pending = from.pending.take();
                to.prepared = from.prepared.take();
                to.early = from.early.take();
                to.previous = from.previous;
                to.lost = from.lost;
                if let Some((_, child)) = to.shown {
                    commands.entity(child).insert(ChildOf(id));
                }
            }
        }
    }
}

fn ready(draws: &[Draw], submitted: Option<&crate::upload::Submitted>) -> bool {
    submitted.is_none_or(|s| draws.iter().all(|(mesh, _, _)| s.meshes.contains(&mesh.id())))
}

/// One visibility decision for an entire interior. Keep all the meshes
/// resident as the camera turns. Each pane sees the same world-space room.
pub fn admit_rooms(
    cameras: Query<(&GlobalTransform, Option<&Frustum>, &Camera), With<Camera3d>>,
    mut rooms: Query<(&GlobalTransform, &Portal, &mut Visibility)>,
) {
    for (building, portal, mut visibility) in &mut rooms {
        let seen = cameras
            .iter()
            .any(|(at, view, c)| c.is_active && portal.visible(building, at.translation(), view));
        visibility.set_if_neq(if seen {
            Visibility::Inherited
        } else {
            Visibility::Hidden
        });
    }
}

fn configure_structure(s: &mut GltfLoaderSettings, kit: bool, grouped: bool) {
    // Only desktop groups read back ordinary mesh and material data. Render-only
    // meshes can drop CPU copies and enter the paced upload queue on touch.
    let ordinary = if grouped && !kit {
        RenderAssetUsages::default()
    } else {
        RenderAssetUsages::RENDER_WORLD
    };
    s.load_meshes = if kit { RenderAssetUsages::MAIN_WORLD } else { ordinary };
    s.load_materials = ordinary;
}

pub fn select(
    world: Option<Res<crate::stream::World_>>,
    releases: Option<Res<Assets<crate::release::Release>>>,
    mut commands: Commands,
    cameras: Query<&GlobalTransform, With<Camera3d>>,
    mut placed: Query<(Entity, Ref<GlobalTransform>, &mut Instance, Option<&ChildOf>)>,
    tiles: Query<&Visibility>,
    server: Res<AssetServer>,
    files: Res<Assets<Gltf>>,
    meshes: Res<Assets<GltfMesh>>,
    mut geometry: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
    submitted: Option<Res<crate::upload::Submitted>>,
    (time, programs): (Res<Time>, Res<Programs>),
    (mut kits, mut joined, mut images): (
        Local<std::collections::HashMap<String, Kit>>,
        Local<crate::clusters::Joined>,
        ResMut<Assets<Image>>,
    ),
    mut loading_kits: Local<std::collections::HashMap<String, Handle<Gltf>>>,
) -> Result {
    // The first skyline file can unlock thousands of buildings together.
    // Spread that initial assembly across frames on a touch browser. An
    // existing building changing level never waits for one of these slots.
    joined.clean(&files);
    let mut primed = false;
    let mut skyline_slots = 40usize;
    let missing = programs.missing();
    let single = cameras.single().ok().map(GlobalTransform::translation);
    for (parent, at, mut instance, tile) in &mut placed {
        // Its place in the world is worked out at the end of the frame it was made in.
        if instance.is_added() {
            continue;
        }
        if instance.safe_squared > 0. {
            if !at.is_changed()
                && single.is_some_and(|eye| eye.distance_squared(instance.checked_at) < instance.safe_squared)
            {
                continue;
            }
            instance.safe_squared = 0.;
        }
        // Each map level can carry the same facade. Only expand the copy in
        // the current tile cut. The other tiles retain their placements and
        // the shared kit stays resident when the cut changes.
        let hidden = instance.facade.is_some()
            && tile.is_some_and(|owner| matches!(tiles.get(owner.parent()), Ok(Visibility::Hidden)));
        let mut eye_distance = f32::INFINITY;
        let wanted = if hidden {
            None
        } else {
            if let Some(eye) = single
                && instance.facade.is_none()
            {
                let inv = at.affine().inverse();
                let p = inv.transform_point3(eye);
                let distance = p.distance(p.clamp(instance.bounds[0], instance.bounds[1]));
                let wanted = instance.wanted(distance);
                if instance.pending.is_none() && instance.next.is_none() && instance.shown.map(|x| x.0) == wanted {
                    let gap = match wanted {
                        Some(i) => {
                            let mut margin = instance.levels[i].0 * 1.05 - distance;
                            if i > 0 {
                                margin = margin.min(distance - instance.levels[i - 1].0 * 0.95);
                            }
                            margin
                        }
                        None => instance.levels.last().map_or(0., |l| distance - l.0),
                    };
                    // Local distance to a box is 1-Lipschitz. The Frobenius norm
                    // bounds the local displacement even for non-uniform scales.
                    if gap > 0.1 {
                        let m = inv.matrix3;
                        let norm_squared =
                            m.x_axis.length_squared() + m.y_axis.length_squared() + m.z_axis.length_squared();
                        instance.checked_at = eye;
                        instance.safe_squared = (gap - 0.1).powi(2) / norm_squared;
                    }
                    continue;
                }
                wanted
            } else {
                let distance = cameras
                    .iter()
                    .map(|c| instance.distance(&at, c.translation()))
                    .fold(f32::INFINITY, f32::min);
                eye_distance = distance;
                instance.wanted(distance)
            }
        };
        // Build at most one approaching front per update, only from an already loaded
        // kit. A speculative build owns no visible entity and does not request a file.
        if crate::clusters::enabled()
            && instance.facade.is_some()
            && (instance.early.is_some() || instance.shown.is_some_and(|x| x.0 == 1))
        {
            let approaching = eye_distance < instance.previous;
            instance.previous = eye_distance;
            if can_prime(instance.shown.map(|x| x.0), wanted, eye_distance, instance.levels[0].0) {
                if instance.early.is_none()
                    && !primed
                    && approaching
                    && let Some(kit) = kits.get_mut(&instance.levels[0].1)
                    && let Some(facade) = &instance.facade
                {
                    let made = kit.prepare(facade, &mut geometry)?;
                    instance.early = Some(Box::new(made));
                    primed = true;
                }
                #[cfg(target_arch = "wasm32")]
                if let Some(early) = instance.early.as_mut() {
                    early.assembled(&mut geometry)?;
                }
            } else if wanted != Some(0) {
                instance.early = None;
            }
        }
        // Another level is wanted by now.
        if let Some(next) = instance.next.take_if(|next| wanted != Some(next.level)) {
            commands.entity(next.child).despawn();
        }
        let Some(i) = wanted else {
            if instance.shown.is_none() && instance.pending.is_none() {
                continue;
            }
            instance.prepared = None;
            instance.pending = None;
            instance.stand_in = None;
            if let Some((_, old)) = instance.shown.take() {
                commands.entity(old).despawn();
            }
            continue;
        };
        if instance.shown.is_some_and(|(current, _)| current == i) {
            if instance.pending.is_some() {
                instance.prepared = None;
                instance.pending = None;
            }
            continue;
        }
        if let Some(next) = &mut instance.next {
            next.frames = if missing { 0 } else { next.frames + 1 };
            if next.frames == DRAWABLE {
                let child = next.child;
                commands
                    .entity(child)
                    .insert(Transform::IDENTITY)
                    .remove_recursive::<Children, NoFrustumCulling>();
                if let Some((_, old)) = instance.shown.replace((i, child)) {
                    commands.entity(old).despawn();
                }
                instance.next = None;
                instance.pending = None;
            }
            continue;
        }
        let kit = instance.facade.is_some();
        let grouped = crate::clusters::enabled();
        let load = |path: &str| {
            server
                .load_builder()
                .with_settings(move |s: &mut GltfLoaderSettings| {
                    configure_structure(s, kit, grouped);
                })
                .load(path.to_owned())
        };
        let mut path = instance.levels[i].1.clone();
        if instance.pending.as_ref().is_none_or(|(asking, _, _)| *asking != i) {
            instance.prepared = if kit && i == 0 {
                instance.early.take().map(|b| *b)
            } else {
                None
            };
            // The first building can leave range before the shared kit arrives.
            // Keep its request alive until Kit::read takes over ownership.
            let request = if kit && !kits.contains_key(&path) {
                loading_kits.entry(path.clone()).or_insert_with(|| load(&path)).clone()
            } else {
                load(&path)
            };
            instance.pending = Some((i, request, None));
            instance.lost = false;
        }
        let Instance {
            pending,
            lost,
            stand_in,
            shown,
            levels,
            ..
        } = &mut *instance;
        let (_, handle, failed) = pending.as_mut().unwrap();
        let mut handle = handle.clone();
        // Which level comes now: the one that fits, or the simplest until then.
        let mut level = i;
        if !server.is_loaded_with_dependencies(&handle) {
            if server.load_state(&handle).is_failed() {
                *lost = true;
                let now = time.elapsed_secs();
                let since = failed.get_or_insert_with(|| {
                    error!("failed to load structure {path}, retrying in {RETRY_S}s");
                    now
                });
                if now - *since > RETRY_S {
                    server.reload(path);
                    *failed = None;
                }
            }
            // A street's few kit files are shared and hold the opening. They need nothing before them.
            level = levels.len() - 1;
            if kit || shown.is_some() || i == level {
                continue;
            }
            path = levels[level].1.clone();
            handle = stand_in.get_or_insert_with(|| load(&path)).clone();
            if !server.is_loaded_with_dependencies(&handle) {
                continue;
            }
        }
        let file = files.get(&handle).ok_or("missing structure file")?;
        let [mesh] = file.meshes.as_slice() else {
            return Err(format!("{path}: expected one structure mesh").into());
        };
        let parts = &meshes.get(mesh).ok_or("missing structure mesh")?.primitives;
        if parts.is_empty() || parts.len() != file.materials.len() {
            return Err(format!("{path}: expected one primitive per material").into());
        }
        // On touch the file can be loaded several frames before its meshes reach
        // the GPU. A mesh spawned in that gap can stay invisible indefinitely.
        // The upload queue takes the images of the file before its meshes.
        // Ordinary files draw every mesh. For kits, wait below on the actual
        // parts of this placement, including scaled walls and distant shells.
        let resident = instance.facade.is_some() && kits.contains_key(&path);
        let joined_draws = if crate::clusters::enabled() && !kit && parts.len() > 1 {
            let d = joined.get(
                &path,
                &handle,
                &server,
                &files,
                &meshes,
                &mut geometry,
                &mut materials,
                &mut images,
                time.elapsed_secs(),
            )?;
            if !ready(&d, submitted.as_deref()) {
                continue;
            }
            Some(d)
        } else {
            None
        };
        if joined_draws.is_none()
            && instance.facade.is_none()
            && submitted
                .as_ref()
                .is_some_and(|s| parts.iter().any(|p| !s.meshes.contains(&p.mesh.id())))
        {
            continue;
        }
        // Wall repeats and distant shells join the upload queue after their source GLB.
        // Hold their handles until the full replacement can be shown together.
        if instance.prepared.is_none()
            && let Some(facade) = &instance.facade
        {
            if !resident {
                kits.insert(
                    path.clone(),
                    Kit::read(
                        handle.clone(),
                        file,
                        parts,
                        &server,
                        &path,
                        &geometry,
                        &mut materials,
                        world
                            .as_ref()
                            .and_then(|w| releases.as_ref()?.get(&w.0))
                            .filter(|r| {
                                r.library["kinds"].as_array().is_some_and(|kinds| {
                                    kinds.iter().any(|k| {
                                        k["kind"] == "landmark"
                                            && k["variants"].as_array().is_some_and(|models| {
                                                models.iter().any(|m| m["name"] == "flatkit-vent")
                                            })
                                    })
                                })
                            })
                            .and_then(|r| r.swatches.get("roof_flat3.0")),
                    )?,
                );
                loading_kits.remove(&path);
            }
            let kit = kits.get_mut(&path).unwrap();
            if submitted.is_some() && kit.skyline() && instance.shown.is_none() {
                if skyline_slots == 0 {
                    continue;
                }
                skyline_slots -= 1;
            }
            let made = kit.prepare(facade, &mut geometry)?;
            instance.prepared = Some(made);
        }
        #[cfg(target_arch = "wasm32")]
        if let Some(prepared) = &mut instance.prepared
            && !prepared.assembled(&mut geometry)?
        {
            continue;
        }
        if let Some(prepared) = &instance.prepared
            && !ready(&prepared.draws, submitted.as_deref())
        {
            continue;
        }
        // Keep the old level visible until its replacement and textures are ready.
        let replaces = !kit && instance.shown.is_some();
        let child = commands
            .spawn((
                DisplayedLevel { _file: handle.clone() },
                Transform::from_scale(if replaces { UNSEEN } else { Vec3::ONE }),
                Visibility::default(),
                ChildOf(parent),
            ))
            .id();
        if let Some(prepared) = instance.prepared.take() {
            let mut rooms = prepared.rooms.into_iter().peekable();
            let mut owner = child;
            let mut end = 0;
            for (i, (mesh, material, transform)) in prepared.draws.into_iter().enumerate() {
                if i == end {
                    owner = child;
                }
                if rooms.peek().is_some_and(|(range, _)| range.start == i) {
                    let (range, portal) = rooms.next().unwrap();
                    end = range.end;
                    owner = commands
                        .spawn((portal, Transform::IDENTITY, Visibility::Inherited, ChildOf(child)))
                        .id();
                }
                let mut part = commands.spawn((Mesh3d(mesh), MeshMaterial3d(material), transform, ChildOf(owner)));
                if !prepared.shadows[i] {
                    part.insert(bevy::light::NotShadowCaster);
                }
            }
        } else if let Some(draws) = joined_draws {
            let single = draws.len() == 1;
            for (mesh, material, _) in draws {
                let drawable = (Mesh3d(mesh), MeshMaterial3d(material));
                let mut part = if single {
                    let mut e = commands.entity(child);
                    e.insert(drawable);
                    e
                } else {
                    commands.spawn((drawable, ChildOf(child)))
                };
                if replaces {
                    part.insert(NoFrustumCulling);
                }
            }
        } else {
            for (j, part) in parts.iter().enumerate() {
                let material: Handle<StandardMaterial> = server
                    .get_handle(format!("{path}#Material{j}/std"))
                    .ok_or_else(|| format!("{path}: missing material {j}"))?;
                let mut part = commands.spawn((Mesh3d(part.mesh.clone()), MeshMaterial3d(material), ChildOf(child)));
                if replaces {
                    // Its programs are asked for wherever the camera looks.
                    part.insert(NoFrustumCulling);
                }
            }
        }
        if replaces {
            instance.next = Some(Next {
                level,
                child,
                frames: 0,
            });
            continue;
        }
        if let Some((_, old)) = instance.shown.replace((level, child)) {
            commands.entity(old).despawn();
        }
        instance.stand_in = None;
        if level == i {
            instance.pending = None;
        }
    }
    Ok(())
}

/// Cull only the camera list, after the normal frustum checks. Preserve
/// the visibility and residency of the meshes and all light views.
pub fn occlude(
    mut views: Query<(&mut VisibleEntities, &GlobalTransform, &Projection, &Camera), With<Camera3d>>,
    owners: Query<(&Instance, &GlobalTransform, &InheritedVisibility)>,
    meshes: Query<(&Aabb, &GlobalTransform), (Without<NoFrustumCulling>, Without<SkinnedMesh>)>,
) {
    for (mut view, camera, projection, lens) in &mut views {
        let Projection::Perspective(projection) = projection else {
            continue;
        };
        if !lens.is_active {
            continue;
        }
        let Some(list) = view.entities.get_mut(&std::any::TypeId::of::<Mesh3d>()) else {
            continue;
        };
        if list.is_empty() {
            continue;
        }
        let mut walls = Walls::new(camera, projection.near);
        for (inst, at, visibility) in &owners {
            if visibility.get()
                && let (Some((level, _)), Some(f)) = (inst.shown, inst.facade.as_ref())
                && inst.distance(at, camera.translation()) < 450.
            {
                walls.add(f, level, at);
            }
        }
        if !walls.index() {
            continue;
        }
        list.retain(|&id| !meshes.get(id).is_ok_and(|(bounds, at)| walls.hidden(bounds, at)));
    }
}

fn can_prime(shown: Option<usize>, wanted: Option<usize>, distance: f32, near: f32) -> bool {
    shown == Some(1) && wanted == Some(1) && distance < near * 0.95 + 8.0
}
#[test]
fn prepare_only_from_stable_middle_in_a_short_band() {
    for (d, e) in [(33.26, true), (38., true), (42., false), (72., false)] {
        assert_eq!(can_prime(Some(1), Some(1), d, 35.), e);
    }
    for shown in [None, Some(0), Some(2), Some(3)] {
        assert!(!can_prime(shown, Some(1), 37., 35.));
    }
    for wanted in [None, Some(0), Some(2), Some(3)] {
        assert!(!can_prime(Some(1), wanted, 37., 35.));
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn ordinary_uploads_stay_render_only_without_grouping() {
        let mut s = GltfLoaderSettings::default();
        configure_structure(&mut s, false, false);
        assert_eq!(s.load_meshes, RenderAssetUsages::RENDER_WORLD);
        assert_eq!(s.load_materials, RenderAssetUsages::RENDER_WORLD);
        configure_structure(&mut s, false, true);
        assert_eq!(s.load_meshes, RenderAssetUsages::default());
        assert_eq!(s.load_materials, RenderAssetUsages::default());
        configure_structure(&mut s, true, true);
        assert_eq!(s.load_meshes, RenderAssetUsages::MAIN_WORLD);
        assert_eq!(s.load_materials, RenderAssetUsages::RENDER_WORLD);
    }

    #[test]
    fn only_visible_late_groups_limit_distant_fetches() {
        use bevy::ecs::system::RunSystemOnce;
        let mut world = World::new();
        let id = world
            .spawn((crate::clusters::TileModels::default(), InheritedVisibility::VISIBLE))
            .id();
        let arriving = |change: TileChange| change.arriving(Vec3::ZERO);
        assert!(!world.run_system_once(arriving).unwrap());
        world.get_mut::<crate::clusters::TileModels>(id).unwrap().late = true;
        assert!(world.run_system_once(arriving).unwrap());
        world.entity_mut(id).insert(InheritedVisibility::HIDDEN);
        assert!(!world.run_system_once(arriving).unwrap());
    }

    use super::*;

    #[test]
    fn a_solid_wall_hides_only_whole_meshes_from_the_camera_behind_it() {
        use bevy::ecs::system::RunSystemOnce;
        use std::any::TypeId;
        let mut world = World::new();
        let f: Facade = serde_json::from_value(crate::facade::tests::sample()).unwrap();
        let mut inst = Instance::new(&[(35., "near".into())], f.bounds(), 1.).with_facade(Some(f));
        let kit = world.spawn(InheritedVisibility::VISIBLE).id();
        inst.shown = Some((0, kit));
        let building = world
            .spawn((inst, GlobalTransform::IDENTITY, InheritedVisibility::VISIBLE))
            .id();
        let part = |w: &mut World, x, y, z, half: f32| {
            w.spawn((
                GlobalTransform::from_xyz(x, y, z),
                Aabb::from_min_max(Vec3::splat(-half), Vec3::splat(half)),
            ))
            .id()
        };
        let room = part(&mut world, 0., 2., -3., 0.8);
        let behind = part(&mut world, 0., 2., -20., 0.9);
        let across = part(&mut world, 0., 2., -12., 0.2);
        let roof = part(&mut world, 0., 16., -20., 1.);
        let edge = part(&mut world, 7.3, 2., -20., 1.);
        let forced = part(&mut world, 0., 2., -18., 0.5);
        world.entity_mut(forced).insert(NoFrustumCulling);
        let kind = TypeId::of::<Mesh3d>();
        let list = vec![room, behind, across, roof, edge, forced];
        let from = |world: &mut World, z| {
            let mut draws = VisibleEntities::default();
            draws.entities.insert(kind, list.clone());
            world
                .spawn((
                    Camera3d::default(),
                    Projection::default(),
                    GlobalTransform::from_xyz(0., 2., z),
                    draws,
                ))
                .id()
        };
        let street = from(&mut world, 5.);
        let other = from(&mut world, -14.);
        let distant = from(&mut world, 160.);
        world.run_system_once(occlude).unwrap();
        let names = |w: &World, id| w.get::<VisibleEntities>(id).unwrap().get(kind).to_vec();
        assert_eq!(names(&world, other), list);
        assert_eq!(names(&world, street), vec![room, across, roof, edge, forced]);
        assert_eq!(names(&world, distant), vec![room, across, roof, edge, forced]);
        // A hidden tile, or one whose kit hasn't arrived, must not
        // obscure the replacement. Do not change the scene's visibility.
        for pending in [true, false] {
            *world.get_mut::<InheritedVisibility>(building).unwrap() = if pending {
                InheritedVisibility::VISIBLE
            } else {
                InheritedVisibility::HIDDEN
            };
            world.get_mut::<Instance>(building).unwrap().shown = (!pending).then_some((0, kit));
            let eye = from(&mut world, 5.);
            world.run_system_once(occlude).unwrap();
            assert_eq!(names(&world, eye), list);
        }
    }

    #[test]
    fn a_wall_waits_for_its_scaled_mesh_on_touch() {
        let mut submitted = crate::upload::Submitted::default();
        let wall = vec![(
            Handle::<Mesh>::default(),
            Handle::<StandardMaterial>::default(),
            Transform::IDENTITY,
        )];
        assert!(!ready(&wall, Some(&submitted)));
        submitted.meshes.insert(wall[0].0.id());
        assert!(ready(&wall, Some(&submitted)));
        assert!(ready(&wall, None));
    }

    #[test]
    fn a_landmark_is_as_near_as_its_nearest_part_and_a_kiosk_as_its_middle() {
        let levels = [(40.0, "near".to_owned()), (200.0, "far".to_owned())];
        let tower = Instance::new(&levels, [Vec3::new(0.0, -3.0, -50.0), Vec3::new(60.0, 260.0, 0.0)], 1.0);
        // Turned a quarter to the left: its width runs along -Z.
        let at = GlobalTransform::from(
            Transform::from_xyz(100.0, 10.0, 0.0).with_rotation(Quat::from_rotation_y(std::f32::consts::FRAC_PI_2)),
        );
        let seen = |x, y, z| tower.distance(&at, Vec3::new(x, y, z));
        assert!((seen(75.0, 12.0, -90.0) - 30.0).abs() < 1e-3);
        assert_eq!(tower.wanted(seen(75.0, 12.0, -90.0)), Some(0));
        assert!((seen(75.0, 370.0, -30.0) - 100.0).abs() < 1e-3);
        let kiosk = Instance::new(&levels, default(), 1.0);
        assert!((kiosk.distance(&at, Vec3::new(130.0, 10.0, 0.0)) - 30.0).abs() < 1e-3);
    }

    #[test]
    fn a_change_of_tile_keeps_the_draws_and_pending_upload_of_the_matching_building() {
        use bevy::ecs::system::RunSystemOnce;
        let mut world = World::new();
        let [coarse, left, right] = [(); 3].map(|_| world.spawn_empty().id());
        let building = |world: &mut World, tile, key: &str| {
            let mut value = crate::facade::tests::sample();
            value["key"] = key.into();
            let f: Facade = serde_json::from_value(value).unwrap();
            let b =
                Instance::new(&[(95., "near".into()), (220., "street".into())], f.bounds(), 1.).with_facade(Some(f));
            world.spawn((b, ChildOf(tile))).id()
        };
        let [a, b] = ["w7", "w9"].map(|key| building(&mut world, coarse, key));
        let drawn = world.spawn(ChildOf(a)).id();
        let room = world.spawn(ChildOf(drawn)).id();
        world.get_mut::<Instance>(a).unwrap().shown = Some((1, drawn));
        world.get_mut::<Instance>(a).unwrap().pending = Some((0, default(), Some(0.5)));
        world.get_mut::<Instance>(b).unwrap().pending = Some((1, default(), None));
        let other = building(&mut world, left, "w3");
        let pending = building(&mut world, left, "w9");
        let next = building(&mut world, right, "w7");
        let changed = building(&mut world, coarse, "w11");
        let different = building(&mut world, left, "w11");
        world.get_mut::<Instance>(changed).unwrap().pending = Some((1, default(), None));
        world.get_mut::<Instance>(different).unwrap().levels[1].1 = "new".into();
        let change = |world: &mut World, old: Vec<_>, new: Vec<_>, retire: bool| {
            world
                .run_system_once(move |mut commands: Commands, mut change: TileChange| {
                    change.transfer(&mut commands, &old, &new);
                    if retire {
                        for entity in &old {
                            commands.entity(*entity).despawn();
                        }
                    }
                })
                .unwrap();
        };
        let check = |world: &World, to| {
            let b = world.get::<Instance>(to).unwrap();
            assert_eq!(b.shown, Some((1, drawn)));
            assert_eq!(world.get::<ChildOf>(drawn).unwrap().parent(), to);
            assert_eq!(world.get::<ChildOf>(room).unwrap().parent(), drawn);
            assert_eq!(b.pending.as_ref().unwrap().2, Some(0.5));
        };
        change(&mut world, vec![coarse], vec![left, right], false);
        check(&world, next);
        assert!(!world.get::<Instance>(different).unwrap().loading());
        assert!(!world.get::<Instance>(other).unwrap().loading());
        assert!(world.get::<Instance>(pending).unwrap().loading());
        assert!(world.get::<Instance>(a).unwrap().shown.is_none());
        assert!(!world.get::<Instance>(a).unwrap().loading());
        change(&mut world, vec![left, right], vec![coarse], true);
        check(&world, a);
        assert!(world.get::<Instance>(b).unwrap().loading());
        assert!(world.get_entity(right).is_err());
    }

    #[test]
    fn a_building_arrives_while_nothing_or_a_far_level_stands_for_it() {
        let levels = [30.0, 90.0, 300.0, 900.0].map(|m| (m, format!("{m}.glb")));
        let at = GlobalTransform::IDENTITY;
        let arriving = |shown: Option<usize>, wanted, lost, away| {
            let mut b = Instance::new(&levels, default(), 1.0);
            b.shown = shown.map(|i| (i, Entity::PLACEHOLDER));
            b.pending = Some((wanted, default(), None));
            b.lost = lost;
            b.arriving(&at, Vec3::X * away)
        };
        assert!(arriving(None, 0, false, 20.0));
        assert!(arriving(Some(2), 0, false, 20.0), "the far form, close up");
        assert!(!arriving(Some(1), 0, false, 20.0), "a change of detail");
        assert!(!arriving(Some(0), 1, false, 60.0), "finer than it needs to be");
        assert!(!arriving(None, 2, false, 200.0), "not near");
        assert!(!arriving(None, 0, true, 20.0), "it failed");
        assert!(!Instance::new(&levels, default(), 1.0).arriving(&at, Vec3::ZERO));
    }

    #[test]
    fn a_building_that_never_comes_is_not_waited_for_between_attempts() {
        use bevy::time::TimeUpdateStrategy;
        use std::time::Duration;
        let mut app = App::new();
        app.add_plugins((MinimalPlugins, AssetPlugin::default(), TransformPlugin))
            .init_asset::<Gltf>()
            .init_asset::<GltfMesh>()
            .init_asset::<Mesh>()
            .init_asset::<StandardMaterial>()
            .init_asset::<Image>()
            .init_resource::<Programs>()
            .add_systems(Update, select);
        app.world_mut().spawn((Camera3d::default(), Transform::default()));
        let levels = [(40.0, "none/a.glb".to_owned())];
        let kiosk = app
            .world_mut()
            .spawn((Instance::new(&levels, default(), 1.0), Transform::default()))
            .id();
        let waited = |app: &App| {
            let b = app.world().get::<Instance>(kiosk).unwrap();
            b.arriving(&GlobalTransform::IDENTITY, Vec3::ZERO)
        };
        app.world_mut()
            .resource_mut::<Time<Virtual>>()
            .set_max_delta(Duration::MAX);
        let failed = |app: &App| app.world().get::<Instance>(kiosk).unwrap().pending.as_ref().unwrap().2;
        let pass = |app: &mut App, seconds| {
            app.insert_resource(TimeUpdateStrategy::ManualDuration(Duration::from_secs_f32(seconds)));
            app.update();
        };
        // It is asked for in the second frame.
        pass(&mut app, 0.0);
        pass(&mut app, 0.0);
        assert!(waited(&app));
        for _ in 0..3 {
            for _ in 0..5000 {
                if failed(&app).is_some() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(1));
                pass(&mut app, 0.0);
            }
            assert!(failed(&app).is_some() && !waited(&app));
            pass(&mut app, RETRY_S + 1.0);
            assert!(failed(&app).is_none(), "it is asked for again");
            assert!(!waited(&app));
        }
    }

    #[test]
    fn the_kit_request_outlives_the_first_frontage_but_a_landmark_does_not() {
        let mut app = App::new();
        app.add_plugins((MinimalPlugins, AssetPlugin::default(), TransformPlugin))
            .init_asset::<Gltf>()
            .init_asset::<GltfMesh>()
            .init_asset::<Mesh>()
            .init_asset::<StandardMaterial>()
            .init_asset::<Image>()
            .init_resource::<Programs>()
            .add_systems(Update, select);
        app.world_mut().spawn((Camera3d::default(), Transform::default()));
        let spawn = |app: &mut App, path: &str, facade| {
            let b = Instance::new(&[(40., path.to_owned())], default(), 1.).with_facade(facade);
            app.world_mut().spawn((b, Transform::default())).id()
        };
        let front = || serde_json::from_value(crate::facade::tests::sample()).unwrap();
        let first = spawn(&mut app, "kit.glb", Some(front()));
        let solo = spawn(&mut app, "solo.glb", None);
        app.update();
        app.update();
        let requested = |app: &App, entity| {
            let b = app.world().get::<Instance>(entity).unwrap();
            let Handle::Strong(handle) = &b.pending.as_ref().unwrap().1 else {
                panic!()
            };
            std::sync::Arc::downgrade(handle)
        };
        let shared = requested(&app, first);
        let unique = requested(&app, solo);
        app.world_mut().despawn(first);
        app.world_mut().despawn(solo);
        for _ in 0..1000 {
            app.update();
            if unique.upgrade().is_none() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(1));
        }
        assert!(unique.upgrade().is_none());
        assert!(shared.upgrade().is_some(), "the first placement dropped the shared kit");
        let next = spawn(&mut app, "kit.glb", Some(front()));
        app.update();
        app.update();
        assert!(shared.ptr_eq(&requested(&app, next)));
    }

    #[test]
    fn a_landmark_just_placed_asks_for_the_level_of_where_it_stands() {
        let mut app = App::new();
        app.add_plugins((MinimalPlugins, AssetPlugin::default(), TransformPlugin))
            .init_asset::<Gltf>()
            .init_asset::<GltfMesh>()
            .init_asset::<Mesh>()
            .init_asset::<StandardMaterial>()
            .init_asset::<Image>()
            .init_resource::<Programs>()
            .add_systems(Update, select);
        app.world_mut().spawn((Camera3d::default(), Transform::default()));
        app.update();
        let levels = [(40.0, "near.glb".to_owned()), (2000.0, "far.glb".to_owned())];
        let tower = app
            .world_mut()
            .spawn((
                Instance::new(&levels, default(), 1.0),
                Transform::from_xyz(500.0, 0.0, 0.0),
            ))
            .id();
        let asked = [(); 3].map(|()| {
            app.update();
            app.world()
                .get::<Instance>(tower)
                .unwrap()
                .pending
                .as_ref()
                .map(|(i, ..)| *i)
        });
        assert_eq!(asked, [None, Some(1), Some(1)]);
    }
}
