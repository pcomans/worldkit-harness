//! [Study] Worn, marked and furnished streets (tools/street-study).
//!
//! The player brings ground textures, waves and the basic street kit. The world streams detail models and
//! finishes alongside a small plan of paint and wear for each near tile, and
//! the lists of what stands where. The build's meshes keep every edge and kerb: this gives their
//! surfaces a material, and stands things on them.

use std::f32::consts::{FRAC_PI_2, TAU};

use bevy::{
    asset::{
        AssetLoader, AssetPath, LoadContext, RenderAssetUsages, embedded_asset,
        io::{AssetReaderError, AssetSource, AssetSourceBuilder, Reader},
    },
    camera::{
        primitives::Aabb,
        visibility::{NoAutoAabb, VisibilityRange},
    },
    ecs::system::SystemParam,
    gltf::{Gltf, GltfLoaderSettings, GltfMesh},
    image::{CompressedImageFormats, ImageAddressMode, ImageSampler, ImageSamplerDescriptor, ktx2_buffer_to_image},
    light::NotShadowCaster,
    math::DVec2,
    pbr::{ExtendedMaterial, MaterialExtension},
    platform::collections::{HashMap, HashSet},
    prelude::*,
    render::render_resource::{
        AsBindGroup, Extent3d, ShaderType, TextureDimension, TextureFormat, TextureViewDescriptor, TextureViewDimension,
    },
    shader::ShaderRef,
    tasks::{AsyncComputeTaskPool, Task, block_on},
};
use bevy_rapier3d::prelude::Collider;
use serde::{Deserialize, de::DeserializeOwned};

use crate::{
    geo::{FINEST, TileId},
    graphics::Graphics,
    mips::{self, Prepared},
    props::Props,
    release::{Error, Release, StreetLists, StreetMap, object},
    rocks::{Heap, Rocks, Stone, heap},
    stream::{RETRY_S, World_},
    tile::{INFERRED_CONCRETE, INFERRED_WALK, Surface, Tile},
    verge::{Cover, Lawn, Triangle, UNDERGROWTH, Verge, grow, plant, stakes, well_edge, well_soil},
    water::Water,
};

/// Tiles share texture coordinates measured from the corner of this level's tile.
const ANCHOR: u8 = 10;
/// Things on the street stand in tiles down to this level.
pub const FURNISHED: u8 = 16;
/// A car up close is thirteen thousand triangles, beyond this under two.
const CAR_DETAIL_M: f32 = 22.0;
/// No car is drawn farther away than this.
pub const CAR_M: f32 = 600.0;
const SMALL_M: f32 = 120.0;
const SIGNAL_M: f32 = 400.0;
const WELL_M: f32 = 130.0;
/// Things fade out from their distance to this many times it.
pub const FADE: f32 = 1.1;
/// Colours of parked cars, in linear light, with how many in a hundred have them.
const CAR_COLOURS: [(u32, [f32; 3]); 8] = [
    (25, [0.62, 0.62, 0.60]),
    (22, [0.012, 0.012, 0.014]),
    (18, [0.09, 0.095, 0.10]),
    (13, [0.32, 0.33, 0.34]),
    (9, [0.02, 0.05, 0.14]),
    (7, [0.22, 0.012, 0.012]),
    (3, [0.03, 0.07, 0.05]),
    (3, [0.24, 0.19, 0.12]),
];

pub type Ground = ExtendedMaterial<StandardMaterial, Street>;

#[derive(Asset, AsBindGroup, TypePath, Clone, Debug)]
pub struct Street {
    #[uniform(100)]
    about: About,
    #[texture(101, dimension = "2d_array")]
    #[sampler(102)]
    colours: Handle<Image>,
    #[texture(103, dimension = "2d_array")]
    relief: Handle<Image>,
    #[texture(104, dimension = "2d_array")]
    #[sampler(105)]
    paint: Option<Handle<Image>>,
    #[texture(106)]
    direction: Option<Handle<Image>>,
}

#[derive(ShaderType, Clone, Debug)]
struct About {
    tint: Vec4,
    mean: Vec4,
    offset: Vec2,
    size: Vec2,
    reach: f32,
    layer: u32,
    kind: u32,
    mapped: u32,
}

impl MaterialExtension for Street {
    fn fragment_shader() -> ShaderRef {
        "embedded://worldkit_player/street.wesl".into()
    }
}

/// What a surface is made of: a layer of the ground textures, its average linear colour and roughness,
/// and whether it takes paint (1), is cut into slabs (2), is grass that wears through (3), other open ground (4),
/// a rock face (5), the floor of a wood (6), earth with bushes or reeds in patches (7),
/// turf, short and even (8), or unknown (9, 10 with what is inferred of it in orange, and 11 the
/// broken face of a bank on it), or land laid open (12).
fn made_of(name: &str) -> Option<(u32, [f32; 4], u32)> {
    Some(match name {
        "road_vehicle" => (0, [0.062, 0.062, 0.063, 0.88], 1),
        "road_pedestrian" => (1, [0.185, 0.178, 0.162, 0.86], 2),
        INFERRED_WALK => (1, [0.185, 0.178, 0.162, 0.86], 2),
        INFERRED_CONCRETE => (1, [0.165, 0.160, 0.148, 0.88], 0),
        "area_paved" => (1, [0.165, 0.158, 0.142, 0.88], 0),
        // The map says nothing about this ground: a neutral grey that claims nothing. Where it is too steep
        // to be paved it is planted, and too steep to be mown it is a bank, of rock and earth with weeds on it.
        "terrain" => (1, [0.125, 0.119, 0.107, 0.93], 9),
        MARKED_TERRAIN => (1, [0.125, 0.119, 0.107, 0.93], 10),
        SHORE => (1, [0.125, 0.119, 0.107, 0.93], 4),
        INFERRED_CLIFF => (1, [0.125, 0.119, 0.107, 0.93], 11),
        "area_rock" => (3, [0.125, 0.119, 0.107, 0.93], 5),
        "area_grass" | "area_park" | "area_leisure" => (2, [0.055, 0.072, 0.024, 0.94], 3),
        "area_landuse" | "area_basin" => (2, [0.072, 0.068, 0.034, 0.95], 3),
        "area_wood" => (4, [0.078, 0.057, 0.037, 0.95], 6),
        "area_scrub" => (3, [0.150, 0.122, 0.083, 0.95], 7),
        "area_wetland" => (3, [0.062, 0.055, 0.040, 0.60], 7),
        "area_grassland" => (2, [0.150, 0.118, 0.056, 0.95], 3),
        "area_turf" => (2, [0.034, 0.066, 0.021, 0.93], 8),
        "area_court" => (0, [0.046, 0.063, 0.040, 0.88], 0),
        "area_rubber" => (0, [0.112, 0.037, 0.026, 0.94], 0),
        "area_yard" => (0, [0.088, 0.086, 0.081, 0.90], 0),
        LINED => (1, [0.150, 0.136, 0.115, 0.92], 13),
        "area_bare" => (3, [0.165, 0.128, 0.088, 0.95], 12),
        // Raked or rolled: no clods or stones.
        "area_earth" => (1, [0.118, 0.096, 0.070, 0.95], 4),
        "area_sand" => (1, [0.36, 0.30, 0.21, 0.95], 4),
        _ => return None,
    })
}

/// The wall that the build hangs from the edge of the surveyed land down into the sea.
pub const SHORE: &str = "skirt";
/// A slope lined with concrete.
pub const LINED: &str = "area_concrete";
/// The broken faces of tall steep banks.
pub const INFERRED_CLIFF: &str = "inferred_cliff";

/// Ground the map says nothing about, where what the player infers is to stand out.
pub const MARKED_TERRAIN: &str = "marked_terrain";

/// What a surface means to the things that stand on it.
pub fn cover(name: &str) -> Option<Cover> {
    Some(match name {
        "road_vehicle" => Cover::Road,
        "road_pedestrian" | "area_paved" | "area_yard" | INFERRED_WALK => Cover::Paved,
        "area_grass" | "area_park" | "area_leisure" => Cover::Lawn,
        "area_landuse" | "area_basin" => Cover::Rough,
        "area_wood" => Cover::Wood,
        "area_scrub" => Cover::Scrub,
        "area_wetland" => Cover::Marsh,
        "area_grassland" => Cover::Meadow,
        "area_turf" | "area_court" | "area_rubber" | LINED => Cover::Kept,
        "area_sand" | "area_earth" | "area_rock" => Cover::Soil,
        "area_bare" => Cover::Bare,
        "terrain" | MARKED_TERRAIN | SHORE | INFERRED_CLIFF => Cover::Unknown,
        _ => return None,
    })
}

/// The sea, and the ponds and lakes the map holds.
pub fn is_water(name: &str) -> bool {
    matches!(name, "water" | "area_water")
}

pub fn is_ground(name: &str) -> bool {
    cover(name).is_some()
}

/// Of each layer: the average linear colour, and the metres one copy covers.
const LAYERS: [[f32; 4]; 6] = [
    [0.1784, 0.2027, 0.2301, 4.0],
    [0.8079, 0.7952, 0.7198, 3.0],
    [0.1516, 0.2253, 0.0752, 3.0],
    [0.5538, 0.5569, 0.5490, 3.0],
    [0.1432, 0.0879, 0.0439, 1.8],
    [0.2, 0.2, 0.2, 4.5],
];

#[derive(Clone, Deserialize)]
struct Thing {
    kind: String,
    lon: f64,
    lat: f64,
    /// Degrees clockwise from north.
    heading: f32,
    /// Which of the car colours, 0 to 1.
    paint: Option<f32>,
    /// Its place in the list, the same in every tile that shows it.
    #[serde(skip)]
    id: usize,
}

/// A parked car: one entity in each tile that shows it, at the car's place on the ground, facing -Z.
/// Its looks and, in the finest tile, its collider are its children.
#[derive(Component, Clone, Debug)]
pub struct Parked {
    pub id: usize,
    /// The model: `car-sedan` and so on.
    pub kind: String,
    pub paint: Option<Handle<StandardMaterial>>,
}

/// Parked cars that someone drove away. They leave every tile, and stay gone when a tile loads again.
#[derive(Resource, Default)]
pub struct Taken(pub HashSet<usize>);

fn leave(mut commands: Commands, taken: Res<Taken>, parked: Query<(Entity, &Parked)>) {
    for (car, _) in parked.iter().filter(|(_, p)| taken.0.contains(&p.id)) {
        commands.entity(car).despawn();
    }
}

struct Model {
    file: Handle<Gltf>,
    retry_at: Option<f32>,
    /// Mesh, material and whether it is the car's own colour. None until the file is here, empty if it cannot be used.
    parts: Option<Vec<(Handle<Mesh>, Handle<StandardMaterial>, bool)>>,
}

impl Model {
    fn load(server: &AssetServer, path: String) -> Self {
        Self {
            file: server
                .load_builder()
                .with_settings(|s: &mut GltfLoaderSettings| {
                    // Add the world finish and its coordinates before sending the mesh to the GPU.
                    s.load_meshes = RenderAssetUsages::MAIN_WORLD;
                    s.load_materials = RenderAssetUsages::MAIN_WORLD;
                })
                .load(path),
            retry_at: None,
            parts: None,
        }
    }
}

/// The ground's materials, and the street maps on their way to them.
struct Maps {
    atlas: Handle<Image>,
    colours: Handle<Image>,
    relief: Handle<Image>,
    /// Ground with a street map has its own material; all other ground of a kind shares one.
    known: HashMap<(Option<TileId>, String), AssetId<Ground>>,
    /// Ground drawn without its map until all pictures are here. Only its material keeps them after that.
    coming: Vec<Coming>,
}

struct Coming {
    ground: AssetId<Ground>,
    tile: TileId,
    /// All pictures were here a frame ago, so that the renderer has them.
    here: bool,
    /// One could not be fetched: its tile is shown without paint while it is asked for again.
    failed: bool,
    paint: Handle<Image>,
    direction: Handle<Image>,
    detail: Handle<Image>,
}

impl Maps {
    /// The material of a surface, or None when that is not this study's to draw.
    fn ground(
        &mut self,
        grounds: &mut Assets<Ground>,
        server: &AssetServer,
        id: TileId,
        map: Option<&StreetMap>,
        surface: &str,
    ) -> Option<Handle<Ground>> {
        let (layer, tint, kind) = made_of(surface)?;
        let map = map.filter(|_| matches!(kind, 1 | 2));
        let key = (map.map(|_| id), surface.to_owned());
        if let Some(kept) = self.known.get(&key).and_then(|id| grounds.get_strong_handle(*id)) {
            return Some(kept);
        }
        let made = grounds.add(ExtendedMaterial {
            base: StandardMaterial::default(),
            extension: Street {
                about: About {
                    tint: tint.into(),
                    mean: LAYERS[layer as usize].into(),
                    offset: offset(id),
                    size: id.size_m().as_vec2(),
                    reach: 0.5 * 2f32.powi(FINEST as i32 - id.level as i32),
                    layer,
                    kind,
                    mapped: 0,
                },
                colours: self.colours.clone(),
                relief: self.relief.clone(),
                paint: None,
                direction: None,
            },
        });
        self.known.insert(key, made.id());
        if let Some(map) = map {
            self.coming.push(Coming {
                ground: made.id(),
                tile: id,
                here: false,
                failed: false,
                paint: server.load(object(&map.paint, PAINT)),
                direction: server.load(object(&map.direction, DIRECTION)),
                detail: server.load(object(&map.detail, DETAIL)),
            });
        }
        Some(made)
    }

    /// Lays the maps that have arrived on their ground.
    fn lay(
        &mut self,
        grounds: &mut Assets<Ground>,
        server: &AssetServer,
        submitted: Option<&crate::upload::Submitted>,
    ) {
        let atlas = &self.atlas;
        self.coming.retain_mut(|c| {
            if !grounds.contains(c.ground) {
                return false;
            }
            let maps = [&c.paint, &c.direction, &c.detail, atlas];
            let states = maps.map(|h| server.load_state(h));
            let failed = states.iter().any(|s| s.is_failed());
            if failed && !c.failed {
                error!(
                    "the street map of {:?} could not be loaded; asking again in {RETRY_S} s",
                    c.tile
                );
            }
            c.failed = failed;
            if !std::mem::replace(&mut c.here, states.iter().all(|s| s.is_loaded()))
                || submitted.is_some_and(|s| maps.iter().any(|h| !s.images.contains(&h.id())))
            {
                return true;
            }
            if let Some(mut ground) = grounds.get_mut(c.ground) {
                ground.extension.paint = Some(c.paint.clone());
                ground.extension.direction = Some(c.direction.clone());
                // Reuse two otherwise idle StandardMaterial bindings so the ground
                // still fits WebGPU's minimum sampled-texture limit. The shader
                // replaces the base colour and the material emits no light.
                ground.base.emissive_texture = Some(c.detail.clone());
                ground.base.base_color_texture = Some(atlas.clone());
                ground.extension.about.mapped = 1;
            }
            false
        });
    }
}

#[derive(Resource)]
pub struct Study {
    maps: Maps,
    things: HashMap<TileId, Vec<Thing>>,
    models: HashMap<String, Model>,
    detail: HashMap<String, String>,
    paints: Vec<Handle<StandardMaterial>>,
    wells: Wells,
    water: Handle<Water>,
    rocks: Option<Rocks>,
}

/// The parts of a street tree's square of soil.
struct Wells {
    soil: Vec<Handle<Mesh>>,
    mulch: Handle<Ground>,
    edge: (Handle<Mesh>, Handle<StandardMaterial>),
    stakes: (Handle<Mesh>, Handle<StandardMaterial>),
}

impl Study {
    /// A model's meshes, their materials, and which of them are the car's own colour. None until it is here.
    pub fn parts(&self, name: &str) -> &[(Handle<Mesh>, Handle<StandardMaterial>, bool)] {
        self.models.get(name).and_then(|m| m.parts.as_deref()).unwrap_or(&[])
    }

    /// Only request the full geometry when a car of this kind comes close.
    pub fn request_car(&mut self, server: &AssetServer, kind: &str) {
        for suffix in ["hero", "hero-wheel"] {
            let key = format!("{kind}-{suffix}");
            self.models.entry(key).or_insert_with_key(|name| {
                let digest = &self.detail[&format!("{name}.glb")];
                Model::load(server, object(digest, "glb"))
            });
        }
    }

    /// Are street maps or models still on their way?
    pub fn coming(&self) -> bool {
        !self.maps.coming.is_empty() || self.models.values().any(|m| m.parts.is_none())
    }
}

/// What the pictures of a street map are called when they are asked for. They are read here and not by
/// Bevy's own reader, which would forget how when it loads one again (texture.rs asks for it).
pub const PAINT: &str = "paint";
pub const DETAIL: &str = "detail";
pub const DIRECTION: &str = "direction";

#[derive(TypePath)]
struct Painted;

impl AssetLoader for Painted {
    type Asset = Image;
    type Settings = ();
    type Error = Error;

    async fn load(&self, file: &mut dyn Reader, _: &(), ctx: &mut LoadContext<'_>) -> Result<Image, Error> {
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes).await?;
        let usage = RenderAssetUsages::RENDER_WORLD;
        if ctx.path().get_full_extension().as_deref() == Some(DETAIL) {
            let img = image::load_from_memory(&bytes)?;
            if img.as_rgba8().is_none() || img.width() != 256 || img.height() != 256 {
                return Err(format!("{}: expected a 256 by 256 RGBA street detail map", ctx.path()).into());
            }
            return Ok(Image::from_dynamic(img, false, usage));
        }
        if ctx.path().get_full_extension().as_deref() == Some(DIRECTION) {
            return Ok(Image::from_dynamic(image::load_from_memory(&bytes)?, false, usage));
        }
        let made = crate::work::run::<mips::StreetMap>(bytes).await?;
        let mut paint = ktx2_buffer_to_image(&made.0, CompressedImageFormats::BC, false)?;
        paint.asset_usage = usage;
        // Streets are seen almost edge on.
        paint.sampler = ImageSampler::Descriptor(ImageSamplerDescriptor {
            anisotropy_clamp: 8,
            ..ImageSamplerDescriptor::linear()
        });
        Ok(paint)
    }

    fn extensions(&self) -> &[&str] {
        &[PAINT, DIRECTION, DETAIL]
    }
}

/// Registers `streets://` for the files the player brings. Add before `DefaultPlugins`.
pub struct StreetSourcePlugin {
    pub streets: bool,
}

/// Inside the Mac app, or where this checkout's pinned assets are installed (tools/world-assets.mjs),
/// or beside the page.
fn own_files() -> String {
    if cfg!(target_arch = "wasm32") {
        return "assets/streets".into();
    }
    let program = std::env::current_exe().unwrap_or_default();
    if program.to_string_lossy().contains(".app/Contents/MacOS/") {
        let inside = program.with_file_name("../Resources/streets");
        return inside.to_string_lossy().into_owned();
    }
    concat!(env!("CARGO_MANIFEST_DIR"), "/streets").into()
}

impl Plugin for StreetSourcePlugin {
    fn build(&self, app: &mut App) {
        if self.streets {
            let mut files = AssetSource::get_default_reader(own_files());
            app.register_asset_source(
                "streets",
                AssetSourceBuilder::new(move || Box::new(Prepared::models_and_pictures(files()))),
            );
        }
    }
}

pub fn plugin(app: &mut App) {
    embedded_asset!(app, "street.wesl");
    app.init_resource::<Taken>()
        .register_asset_loader(Painted)
        .add_plugins(MaterialPlugin::<Ground>::default())
        .add_systems(Startup, open)
        .add_systems(
            Update,
            (lay, arrive, stand, plant, grow, heap, dress)
                .chain()
                .run_if(resource_exists::<Study>),
        )
        // Film cameras see parked cars too, even though they cannot drive one.
        .add_systems(
            Update,
            crate::car::detail
                .before(crate::stream::StreamSet)
                .run_if(resource_exists::<Study>),
        )
        .add_systems(Update, opened.run_if(resource_exists::<Opening>))
        // Gone before the physics runs: the car driven away stands in the same place.
        .add_systems(
            PostUpdate,
            leave
                .run_if(resource_changed::<Taken>)
                .before(bevy_rapier3d::plugin::PhysicsSet::SyncBackend),
        );
}

/// The street files on their way. No tile is laid before they are here.
#[derive(Resource)]
pub struct Opening {
    files: Task<Result<Files, Error>>,
    /// Asked for once the world has opened.
    lists: Option<Task<Result<Lists, Error>>>,
}

/// What stands on the world's streets.
struct Lists {
    things: Vec<Thing>,
    stones: Vec<Stone>,
    detail: HashMap<String, String>,
}

/// What the player's own street files hold, but for the models, which come when they are needed.
struct Files {
    colours: Image,
    relief: Image,
    waves: Vec<u8>,
}

fn open(mut commands: Commands, options: Res<crate::options::Options>, server: Res<AssetServer>) {
    if options.streets {
        commands.insert_resource(Opening {
            files: AsyncComputeTaskPool::get().spawn(read(server.clone())),
            lists: None,
        });
    }
}

async fn file(server: &AssetServer, name: &str) -> Result<Vec<u8>, AssetReaderError> {
    let path = AssetPath::parse(name);
    let source = server
        .get_source(path.source())
        .map_err(|e| crate::release::failed(e.to_string()))?;
    let mut bytes = Vec::new();
    let mut file = source.reader().read(path.path()).await?;
    file.read_to_end(&mut bytes).await?;
    Ok(bytes)
}

/// One of the world's lists, empty where it has none.
async fn list<T: DeserializeOwned>(server: &AssetServer, name: Option<String>) -> Result<Vec<T>, Error> {
    let Some(name) = name else { return Ok(vec![]) };
    let name = object(&name, "json");
    let bytes = file(server, &name).await.map_err(|e| format!("{name}: {e}"))?;
    Ok(serde_json::from_slice(&bytes).map_err(|e| format!("{name}: {e}"))?)
}

async fn read_lists(server: AssetServer, streets: StreetLists) -> Result<Lists, Error> {
    let things: Vec<Thing> = list(&server, streets.objects).await?;
    let kinds: HashSet<_> = things
        .iter()
        .map(|thing| thing.kind.as_str())
        .filter(|name| name.starts_with("car-"))
        .chain([crate::car::DEFAULT_KIND])
        .collect();
    for kind in kinds {
        for suffix in ["hero", "hero-wheel"] {
            let name = format!("{kind}-{suffix}.glb");
            if !streets.models.contains_key(&name) {
                return Err(format!("world missing assets.streets.models[{name}]").into());
            }
        }
    }
    Ok(Lists {
        things,
        detail: streets.models,
        stones: list(&server, streets.rocks).await?,
    })
}

/// A picture's texels with its smaller copies, already on their way when this returns.
fn picture(server: &AssetServer, name: String) -> Task<Result<Image, Error>> {
    let server = server.clone();
    AsyncComputeTaskPool::get().spawn(async move {
        let name = format!("streets://{name}");
        let bytes = file(&server, &name).await.map_err(|e| format!("{name}: {e}"))?;
        Ok(ktx2_buffer_to_image(&bytes, CompressedImageFormats::NONE, false).map_err(|e| format!("{name}: {e}"))?)
    })
}

async fn read(server: AssetServer) -> Result<Files, Error> {
    let all = |what: &str| -> Vec<_> {
        (0..LAYERS.len())
            .map(|i| picture(&server, format!("ground_{i}_{what}.webp")))
            .collect()
    };
    let (colours, relief) = (all("color"), all("relief"));
    let waves = picture(&server, crate::water::SHEET.into());
    Ok(Files {
        colours: layers(colours, TextureFormat::Rgba8UnormSrgb).await?,
        relief: layers(relief, TextureFormat::Rgba8Unorm).await?,
        waves: crate::water::read(waves.await?.data.ok_or("waves.webp is empty")?).await?,
    })
}

/// One texture of all the ground's layers.
async fn layers(pictures: Vec<Task<Result<Image, Error>>>, format: TextureFormat) -> Result<Image, Error> {
    let mut data = Vec::new();
    let mut first = None;
    let count = pictures.len();
    for picture in pictures {
        let picture = picture.await?;
        // Grown step by step, it would end up with room for nearly twice as much.
        if first.is_none() {
            data.reserve_exact(count * picture.data.as_ref().map_or(0, Vec::len));
        }
        let shape = (picture.size(), picture.texture_descriptor.mip_level_count);
        if *first.get_or_insert(shape) != shape {
            return Err("the ground textures differ in size".into());
        }
        data.extend(picture.data.ok_or("an empty ground texture")?);
    }
    let (size, levels) = first.ok_or("no ground textures")?;
    let mut image = Image::new_uninit(
        Extent3d {
            width: size.x,
            height: size.y,
            depth_or_array_layers: LAYERS.len() as u32,
        },
        TextureDimension::D2,
        format,
        RenderAssetUsages::RENDER_WORLD,
    );
    image.data = Some(data);
    image.texture_descriptor.mip_level_count = levels;
    image.texture_view_descriptor = Some(TextureViewDescriptor {
        dimension: Some(TextureViewDimension::D2Array),
        ..default()
    });
    image.sampler = ImageSampler::Descriptor(ImageSamplerDescriptor {
        address_mode_u: ImageAddressMode::Repeat,
        address_mode_v: ImageAddressMode::Repeat,
        anisotropy_clamp: 8,
        ..ImageSamplerDescriptor::linear()
    });
    Ok(image)
}

fn opened(
    mut commands: Commands,
    mut opening: ResMut<Opening>,
    finishes: Option<Res<crate::finish::Finishes>>,
    world: Option<Res<World_>>,
    releases: Res<Assets<Release>>,
    server: Res<AssetServer>,
    mut images: ResMut<Assets<Image>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
    mut meshes: ResMut<Assets<Mesh>>,
    mut grounds: ResMut<Assets<Ground>>,
    mut waters: ResMut<Assets<Water>>,
    mut exit: MessageWriter<AppExit>,
) {
    let Some(release) = world.and_then(|w| releases.get(&w.0)) else {
        return;
    };
    let Some(finishes) = finishes else { return };
    let Opening { files, lists } = &mut *opening;
    let lists = lists
        .get_or_insert_with(|| AsyncComputeTaskPool::get().spawn(read_lists(server.clone(), release.streets.clone())));
    if !files.is_finished() || !lists.is_finished() {
        return;
    }
    let (files, lists) = (block_on(files), block_on(lists));
    commands.remove_resource::<Opening>();
    match files.and_then(|files| Ok((files, lists?))) {
        Ok((mut files, lists)) => {
            let sea = crate::water::make(std::mem::take(&mut files.waves), &mut images, &mut waters);
            let study = Study::new(
                files,
                lists,
                sea.0.clone(),
                &finishes,
                &server,
                &mut images,
                &mut materials,
                &mut meshes,
                &mut grounds,
            );
            info!(
                "street study: {} models, {} tiles with things on them",
                study.models.len(),
                study.things.len()
            );
            commands.insert_resource(sea);
            commands.insert_resource(study);
            commands.insert_resource(Verge::new(&mut meshes, |material| {
                materials.add(finishes.tint("grass", material))
            }));
        }
        Err(e) => {
            error!("the street files cannot be read: {e}. `--streets off` plays without them");
            exit.write(AppExit::error());
        }
    }
}

impl Study {
    fn new(
        files: Files,
        lists: Lists,
        water: Handle<Water>,
        finishes: &crate::finish::Finishes,
        server: &AssetServer,
        images: &mut Assets<Image>,
        materials: &mut Assets<StandardMaterial>,
        meshes: &mut Assets<Mesh>,
        grounds: &mut Assets<Ground>,
    ) -> Self {
        let mut things: HashMap<TileId, Vec<Thing>> = default();
        let mut models: HashMap<String, Model> = default();
        models.insert(
            UNDERGROWTH.into(),
            Model::load(server, format!("streets://models/{UNDERGROWTH}.glb")),
        );
        for part in ["body", "wheel"] {
            let name = format!("{}-{part}", crate::car::DEFAULT_KIND);
            models.insert(
                name.clone(),
                Model::load(server, format!("streets://models/{name}.glb")),
            );
        }
        for (id, mut thing) in lists.things.into_iter().enumerate() {
            thing.id = id;
            let names = if thing.kind.starts_with("car-") {
                ["", "-far", "-body", "-wheel"]
                    .map(|part| format!("{}{part}", thing.kind))
                    .to_vec()
            } else {
                vec![thing.kind.clone()]
            };
            for name in names {
                models
                    .entry(name)
                    .or_insert_with_key(|name| Model::load(server, format!("streets://models/{name}.glb")));
            }
            for level in FURNISHED..=FINEST {
                let id = TileId::containing(level, DVec2::new(thing.lon, thing.lat));
                things.entry(id).or_default().push(thing.clone());
            }
        }
        let (colours, relief) = (images.add(files.colours), images.add(files.relief));
        let mut plain = |kind, r, g, b| {
            materials.add(finishes.tint(
                kind,
                StandardMaterial {
                    base_color: Color::linear_rgb(r, g, b),
                    perceptual_roughness: 0.9,
                    ..default()
                },
            ))
        };
        let wells = Wells {
            soil: (0..4).map(|v| meshes.add(well_soil(v))).collect(),
            mulch: grounds.add(ExtendedMaterial {
                base: StandardMaterial::default(),
                extension: Street {
                    about: About {
                        tint: Vec4::new(0.034, 0.026, 0.019, 0.96),
                        mean: LAYERS[4].into(),
                        offset: Vec2::ZERO,
                        size: Vec2::ONE,
                        reach: 1.0,
                        layer: 4,
                        kind: 0,
                        mapped: 0,
                    },
                    colours: colours.clone(),
                    relief: relief.clone(),
                    paint: None,
                    direction: None,
                },
            }),
            edge: (meshes.add(well_edge()), plain("mineral", 0.15, 0.145, 0.13)),
            stakes: (meshes.add(stakes()), plain("wood", 0.17, 0.10, 0.055)),
        };
        Self {
            rocks: (!lists.stones.is_empty()).then(|| Rocks::new(lists.stones, server, materials)),
            wells,
            water,
            maps: Maps {
                atlas: finishes.street_atlas(),
                colours,
                relief,
                known: default(),
                coming: vec![],
            },
            things,
            detail: lists.detail,
            models,
            paints: CAR_COLOURS
                .iter()
                .enumerate()
                .map(|(index, (_, [r, g, b]))| {
                    materials.add(finishes.tint(
                        "paint",
                        StandardMaterial {
                            base_color: Color::linear_rgb(*r, *g, *b),
                            // White and black enamel, graphite and silver flake, tinted metallics.
                            metallic: match index {
                                0 | 1 => 0.,
                                2 | 3 => 0.48,
                                _ => 0.28,
                            },
                            perceptual_roughness: 0.31,
                            reflectance: 0.45,
                            ..default()
                        },
                    ))
                })
                .collect(),
        }
    }
}

fn lay(
    mut study: ResMut<Study>,
    mut grounds: ResMut<Assets<Ground>>,
    server: Res<AssetServer>,
    submitted: Option<Res<crate::upload::Submitted>>,
) {
    if !study.maps.coming.is_empty() {
        study.maps.lay(&mut grounds, &server, submitted.as_deref());
    }
}

/// A tile whose paint or stones are still on their way. The coarser tile, which has its own, is shown until then.
#[derive(Component)]
pub struct Undressed(TileId);

fn dress(
    mut commands: Commands,
    study: Res<Study>,
    tiles: Query<(Entity, &Undressed)>,
    heaps: Query<&ChildOf, With<Heap>>,
) {
    for (visual, Undressed(id)) in &tiles {
        if !study.maps.coming.iter().any(|c| c.tile == *id && !c.failed) && !heaps.iter().any(|h| h.parent() == visual)
        {
            commands.entity(visual).remove::<Undressed>();
        }
    }
}

/// Takes the parts out of the models that have arrived.
fn arrive(
    mut commands: Commands,
    mut study: ResMut<Study>,
    time: Res<Time<Real>>,
    files: Res<Assets<Gltf>>,
    meshes: Res<Assets<GltfMesh>>,
    mut geometry: ResMut<Assets<Mesh>>,
    mut images: ResMut<Assets<Image>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
    finishes: Res<crate::finish::Finishes>,
    server: Res<AssetServer>,
) {
    if study.models.values().all(|m| m.parts.is_some()) {
        return;
    }
    let Study { models, detail, .. } = &mut *study;
    for (name, model) in models.iter_mut().filter(|(_, m)| m.parts.is_none()) {
        // A transient failure fetching a world model leaves the near car in place.
        if server.load_state(&model.file).is_failed()
            && let Some(digest) = detail.get(&format!("{name}.glb"))
        {
            let now = time.elapsed_secs();
            match model.retry_at {
                None => {
                    error!("the street model {name} could not be loaded; asking again in {RETRY_S} s");
                    model.retry_at = Some(now + RETRY_S);
                }
                Some(at) if now >= at => *model = Model::load(&server, object(digest, "glb")),
                _ => {}
            }
            continue;
        }
        if server.recursive_dependency_load_state(&model.file).is_failed() {
            error!("the street model {name} cannot be read: it is left out");
            commands.trigger(crate::IncompleteScene);
            model.parts = Some(vec![]);
            continue;
        }
        if !server.is_loaded_with_dependencies(&model.file) {
            continue;
        }
        let Some(gltf) = files.get(&model.file) else { continue };
        let own = gltf.named_materials.get("paint");
        let mut parts = Vec::new();
        for (mesh_index, handle) in gltf.meshes.iter().enumerate() {
            let Some(mesh) = meshes.get(handle) else {
                error!("street model {name} is missing mesh {mesh_index}");
                commands.trigger(crate::IncompleteScene);
                continue;
            };
            for (primitive_index, p) in mesh.primitives.iter().enumerate() {
                let material = p
                    .material
                    .as_ref()
                    .and_then(|made| made.path())
                    .and_then(|path| server.get_handle(format!("{path}/std")))
                    .and_then(|handle| materials.get(&handle))
                    .cloned();
                let group = gltf
                    .named_materials
                    .iter()
                    .find(|(_, handle)| Some(*handle) == p.material.as_ref());
                let (Some(material), Some((group, _)), Some(mut mesh)) = (material, group, geometry.remove(&p.mesh))
                else {
                    error!(
                        "street model {name}, mesh {mesh_index}, primitive {primitive_index} has no usable material"
                    );
                    commands.trigger(crate::IncompleteScene);
                    continue;
                };
                mesh.asset_usage = RenderAssetUsages::RENDER_WORLD;
                // Preserve artwork and its UVs, including the stop sign face.
                if let Some(map) = &material.base_color_texture {
                    let Some(mut image) = images.get_mut(map) else {
                        error!("street model {name} has lost its {group} texture");
                        commands.trigger(crate::IncompleteScene);
                        continue;
                    };
                    image.asset_usage = RenderAssetUsages::RENDER_WORLD;
                    parts.push((geometry.add(mesh), materials.add(material), false));
                    continue;
                }
                let finish = match group.as_ref() {
                    "paint" | "paint_dark" | "frame" | "band" | "cabinet" | "green" => "paint",
                    "glass" | "windshield" | "screen" => "glass",
                    "black" | "rubber" if name.ends_with("-wheel") => "tyre",
                    "black" | "rubber" => "rubber",
                    "bright" | "alloy" | "steel" | "lock" | "back" => "zinc",
                    "concrete" => "mineral",
                    "amber" | "tail_lamp" | "lamp_red" | "lamp_green" | "lamp_amber" => "lens",
                    "upholstery" => "cloth",
                    "dark" | "head" | "panel" | "housing" | "liner" => "polymer",
                    other => {
                        error!("street model {name} has no finish for {other}");
                        commands.trigger(crate::IncompleteScene);
                        continue;
                    }
                };
                let coloured = own == p.material.as_ref();
                crate::finish::project(&mut mesh);
                if name.ends_with("-wheel") {
                    crate::car::wheel_finish(&mut mesh, finish == "tyre");
                } else if coloured && name.starts_with("car-") {
                    crate::car::road_spray(&mut mesh, name);
                }
                let material = materials.add(finishes.tint(finish, material));
                parts.push((geometry.add(mesh), material, coloured));
            }
        }
        if parts.is_empty() {
            error!("the street model {name} has nothing to draw: it is left out");
            commands.trigger(crate::IncompleteScene);
        }
        model.parts = Some(parts);
    }
}

/// Things to stand on a tile once their models are here, already placed.
#[derive(Component)]
struct Awaiting(Vec<(Thing, Transform)>, TileId);

/// Only the visual children wait. The car can be chosen, taken and hit immediately.
#[derive(Component)]
struct Later(TileId, Vec<PartsToPlace>);

struct PartsToPlace {
    whole: Entity,
    at: Vec3,
    name: String,
    paint: Option<Handle<StandardMaterial>>,
    car: Option<usize>,
    near: bool,
    range: VisibilityRange,
}

fn stand(
    mut commands: Commands,
    study: Res<Study>,
    taken: Res<Taken>,
    graphics: Res<Graphics>,
    waiting: Query<(Entity, &Awaiting)>,
    later: Query<(Entity, &mut Later)>,
    frame: Option<Res<crate::geo::Frame>>,
    viewer: Res<crate::stream::Viewer>,
    cameras: Query<&GlobalTransform, With<Camera3d>>,
) {
    let farther = graphics.farther();
    let mut eyes = vec![viewer.position];
    eyes.extend(cameras.iter().map(GlobalTransform::translation));
    let place_parts = |commands: &mut Commands, tile: TileId, parts: &mut Vec<PartsToPlace>| {
        let mut local = Vec::with_capacity(eyes.len());
        if cfg!(target_arch = "wasm32")
            && !crate::touch::fingers()
            && let Some(frame) = &frame
        {
            let inverse = frame.tile(tile).compute_affine().inverse();
            local.extend(eyes.iter().map(|&p| inverse.transform_point3(p)));
        }
        parts.retain(|p| {
            if p.car.is_some_and(|id| taken.0.contains(&id)) {
                return false;
            }
            // A second at driving speed before even the outer edge of the fade.
            let reach = p.range.end_margin.end + 60.;
            if !local.is_empty() && local.iter().all(|eye| eye.distance_squared(p.at) > reach * reach) {
                return true;
            }
            if p.near {
                commands
                    .entity(p.whole)
                    .insert(crate::car::Detail::new(&p.name, p.paint.clone()));
            }
            for (mesh, material, coloured) in study.parts(&p.name) {
                let material = p.paint.as_ref().filter(|_| *coloured).unwrap_or(material).clone();
                let mut part = commands.spawn((
                    Mesh3d(mesh.clone()),
                    MeshMaterial3d(material),
                    Transform::default(),
                    p.range.clone(),
                    ChildOf(p.whole),
                ));
                if p.near {
                    part.insert(crate::car::Near);
                }
                if tile.level != FINEST {
                    part.insert(NotShadowCaster);
                }
            }
            false
        });
    };
    for (visual, mut pending) in later {
        place_parts(&mut commands, pending.0, &mut pending.1);
        if pending.1.is_empty() {
            commands.entity(visual).remove::<Later>();
        }
    }
    for (visual, Awaiting(things, tile)) in &waiting {
        let finest = tile.level == FINEST;
        let mut parts = Vec::new();
        let names = |t: &Thing| {
            if t.kind.starts_with("car-") {
                vec![t.kind.clone(), format!("{}-far", t.kind)]
            } else {
                vec![t.kind.clone()]
            }
        };
        if things
            .iter()
            .flat_map(|(t, _)| names(t))
            .any(|n| study.models[&n].parts.is_none())
        {
            continue;
        }
        for (thing, place) in things.iter().filter(|(t, _)| !taken.0.contains(&t.id)) {
            let car = thing.kind.starts_with("car-");
            let paint = thing.paint.map(|p| study.paints[colour(p)].clone());
            let mut whole = commands.spawn((*place, Visibility::default(), ChildOf(visual)));
            if car {
                whole.insert(Parked {
                    id: thing.id,
                    kind: thing.kind.clone(),
                    paint: paint.clone(),
                });
            }
            let whole = whole.id();
            if car && finest {
                commands.spawn((
                    Collider::cuboid(0.93, 0.72, 2.35),
                    Transform::from_xyz(0.0, 0.74, 0.0),
                    ChildOf(whole),
                ));
            }
            for (i, name) in names(thing).iter().enumerate() {
                let range = match (car, i) {
                    (true, 0) if !finest => continue,
                    (true, 0) => within(0.0, CAR_DETAIL_M * farther),
                    (true, _) => within(if finest { CAR_DETAIL_M * farther } else { 0.0 }, CAR_M * farther),
                    _ if thing.kind.contains("signal") => within(0.0, SIGNAL_M * farther),
                    _ => within(0.0, SMALL_M * farther),
                };
                parts.push(PartsToPlace {
                    whole,
                    at: place.translation,
                    name: name.clone(),
                    paint: paint.clone(),
                    car: car.then_some(thing.id),
                    near: car && i == 0,
                    range,
                });
            }
        }
        place_parts(&mut commands, *tile, &mut parts);
        if !parts.is_empty() {
            commands.entity(visual).insert(Later(*tile, parts));
        }
        commands.entity(visual).remove::<Awaiting>();
    }
}

pub fn within(near: f32, far: f32) -> VisibilityRange {
    let fade = |d: f32| d..d * FADE;
    VisibilityRange {
        start_margin: fade(near),
        end_margin: fade(far),
        use_aabb: false,
    }
}

fn colour(share: f32) -> usize {
    let mut left = share * 100.0;
    CAR_COLOURS
        .iter()
        .position(|(n, _)| {
            left -= *n as f32;
            left < 0.0
        })
        .unwrap_or(0)
}

#[derive(SystemParam)]
pub struct Streets<'w> {
    study: Option<ResMut<'w, Study>>,
    opening: Option<Res<'w, Opening>>,
    grounds: ResMut<'w, Assets<Ground>>,
}

impl Streets<'_> {
    /// Can tiles be laid: are the street files here, or not asked for?
    pub fn ready(&self) -> bool {
        self.opening.is_none()
    }

    /// The coarsest tile level with cars and how far they are drawn, if any stand here.
    pub fn reach(&self) -> Option<(u8, f32)> {
        let study = self.study.as_ref()?;
        (!study.things.is_empty()).then_some((FURNISHED, CAR_M))
    }

    /// What moving water is made of, if the study is open.
    pub fn water(&self) -> Option<Handle<Water>> {
        self.study.as_ref().map(|s| s.water.clone())
    }

    /// Draws a piece of ground with its worn material. False when that is not this study's to do.
    pub fn spawn(
        &mut self,
        commands: &mut Commands,
        visual: Entity,
        mesh: &Handle<Mesh>,
        bounds: Aabb,
        surface: &Surface,
        id: TileId,
        map: Option<&StreetMap>,
        server: &AssetServer,
    ) -> bool {
        let Some(study) = &mut self.study else { return false };
        if is_water(&surface.name) {
            commands.spawn((
                Mesh3d(mesh.clone()),
                MeshMaterial3d(study.water.clone()),
                bounds,
                NoAutoAabb,
                ChildOf(visual),
            ));
            return true;
        }
        let Some(material) = study.maps.ground(&mut self.grounds, server, id, map, &surface.name) else {
            return false;
        };
        commands.spawn((
            Mesh3d(mesh.clone()),
            MeshMaterial3d(material),
            bounds,
            NoAutoAabb,
            ChildOf(visual),
        ));
        true
    }

    /// Stands cars and street furniture on a tile's ground.
    pub fn furnish(&mut self, commands: &mut Commands, visual: Entity, tile: &Tile, props: &Props, farther: f32) {
        let Some(study) = self.study.as_ref() else { return };
        commands.entity(visual).insert(Undressed(tile.id));
        if !tile.grass.is_empty() {
            commands.entity(visual).insert(Lawn::new(tile.grass.clone()));
        }
        if let Some(rocks) = &study.rocks {
            rocks.pile(commands, visual, tile);
        }
        if !tile.wells.is_empty() {
            study.wells.dig(commands, visual, tile, props, farther);
        }
        let Some(things) = study.things.get(&tile.id) else {
            return;
        };
        let placed = placed(things, tile.id, &tile.ground, &tile.decks);
        commands.entity(visual).insert(Awaiting(placed, tile.id));
    }
}

/// Where each of these things stands in its tile. One with nothing under it is left out.
fn placed(things: &[Thing], id: TileId, ground: &[Triangle], decks: &[[Vec3; 3]]) -> Vec<(Thing, Transform)> {
    let (corner, size) = (id.corner(), id.size_m());
    let sites = things
        .iter()
        .map(|thing| (DVec2::new(thing.lon - corner.x, corner.y - thing.lat) / id.side_deg() * size).as_vec2())
        .collect::<Vec<_>>();
    let ground = GroundGrid::for_sites(ground, &sites);
    let mut placed = Vec::with_capacity(things.len());
    for (thing, at) in things.iter().zip(sites) {
        let on_ground = ground.at(at).map(|(height, up, _)| (height, up));
        let Some((height, up)) = on_ground.or_else(|| deck_at(decks, at)) else {
            warn!("no ground under a {} at {}, {}", thing.kind, thing.lat, thing.lon);
            continue;
        };
        let car = thing.kind.starts_with("car-");
        let turn = Quat::from_rotation_y(-thing.heading.to_radians());
        let lean = if car {
            Quat::from_rotation_arc(Vec3::Y, up)
        } else {
            Quat::IDENTITY
        };
        let place = Transform::from_translation(Vec3::new(at.x, height, at.y)).with_rotation(lean * turn);
        placed.push((thing.clone(), place));
    }
    placed
}

impl Wells {
    /// Opens the paving round every tree that stands in it by a road. The size and the soil are
    /// inferred: the map only gives the tree.
    fn dig(&self, commands: &mut Commands, visual: Entity, tile: &Tile, props: &Props, farther: f32) {
        for (i, (o, place)) in tile.objects.iter().zip(&tile.wells).enumerate() {
            let (Some(tall), Some(place)) = (props.tree_height(o), *place) else {
                continue;
            };
            let shown = within(0.0, WELL_M * farther);
            let soil = self.soil[i % self.soil.len()].clone();
            commands.spawn((
                Mesh3d(soil),
                MeshMaterial3d(self.mulch.clone()),
                place,
                shown.clone(),
                NotShadowCaster,
                ChildOf(visual),
            ));
            let mut solid = |(mesh, material): &(Handle<Mesh>, Handle<StandardMaterial>)| {
                commands.spawn((
                    Mesh3d(mesh.clone()),
                    MeshMaterial3d(material.clone()),
                    place,
                    shown.clone(),
                    ChildOf(visual),
                ));
            };
            solid(&self.edge);
            // Only a young tree is staked.
            if tall < 5.5 {
                solid(&self.stakes);
            }
        }
    }
}

/// Metres east and south from the regional anchor to a tile's corner. One scale serves the
/// whole region, so that a texture carries on from tile to tile.
pub fn offset(id: TileId) -> Vec2 {
    let anchor = id.ancestor(ANCHOR);
    let per_degree = anchor.size_m() / anchor.side_deg();
    let from = id.corner() - anchor.corner();
    (DVec2::new(from.x, -from.y) * per_degree).as_vec2()
}

/// Where a tree's square of soil would lie: on paving within five metres of a road, with its kerb
/// across the shortest way there. It lies only where a tree stands.
pub fn well_at(ground: &[Triangle], at: Vec2) -> Option<Transform> {
    let reach = Vec2::splat(5.5);
    let near: Vec<Triangle> = ground
        .iter()
        .filter(|([a, b, c], _)| {
            let (from, to) = (a.min(*b).min(*c).xz(), a.max(*b).max(*c).xz());
            from.cmple(at + reach).all() && to.cmpge(at - reach).all()
        })
        .copied()
        .collect();
    let Some((height, up, Cover::Paved | Cover::Unknown)) = ground_at(&near, at) else {
        return None;
    };
    let way = (1..=10).find_map(|step| {
        (0..24)
            .map(|k| Vec2::from_angle(k as f32 * TAU / 24.0))
            .find(|way| ground_at(&near, at + way * step as f32 * 0.5).is_some_and(|g| g.2 == Cover::Road))
    })?;
    Some(
        Transform::from_translation(Vec3::new(at.x, height, at.y))
            .with_rotation(Quat::from_rotation_arc(Vec3::Y, up) * Quat::from_rotation_y(-way.to_angle() - FRAC_PI_2)),
    )
}

/// Height and upward normal of a triangle where a point of the plan lies in it.
fn face_at([a, b, c]: &[Vec3; 3], at: Vec2) -> Option<(f32, Vec3)> {
    let n = (b - a).cross(c - a);
    if n.y.abs() < 1e-6 {
        return None;
    }
    let side = |p: Vec3, q: Vec3| (q.xz() - p.xz()).perp_dot(at - p.xz()) * n.y.signum();
    // Seen from above a triangle that faces up runs clockwise in east and south.
    if side(*a, *b) > 1e-3 || side(*b, *c) > 1e-3 || side(*c, *a) > 1e-3 {
        return None;
    }
    let y = a.y - ((at.x - a.x) * n.x + (at.y - a.z) * n.z) / n.y;
    Some((y, (n * n.y.signum()).normalize()))
}

/// Height and upward normal of the topmost ground under a point of the plan.
pub fn ground_at<'a>(ground: impl IntoIterator<Item = &'a Triangle>, at: Vec2) -> Option<(f32, Vec3, Cover)> {
    ground
        .into_iter()
        .filter_map(|(face, cover)| face_at(face, at).map(|(y, up)| (y, up, *cover)))
        .max_by(|p, q| p.0.total_cmp(&q.0))
}

/// The same for a deck, where there is no ground. The lowest counts: the map puts things on the
/// pier, not on the walkway above it.
fn deck_at(decks: &[[Vec3; 3]], at: Vec2) -> Option<(f32, Vec3)> {
    decks
        .iter()
        .filter_map(|face| face_at(face, at))
        .min_by(|p, q| p.0.total_cmp(&q.0))
}

/// The ground of a tile by the squares it lies over, for whoever asks about many places.
pub struct GroundGrid<'a>(HashMap<IVec2, Vec<&'a Triangle>>);

impl<'a> GroundGrid<'a> {
    const SQUARE_M: f32 = 4.0;

    fn square(at: Vec2) -> IVec2 {
        (at / Self::SQUARE_M).floor().as_ivec2()
    }

    pub fn new(ground: &'a [Triangle]) -> Self {
        let mut squares: HashMap<IVec2, Vec<&Triangle>> = default();
        for triangle in ground {
            let [a, b, c] = triangle.0.map(|p| p.xz());
            // A little more than its outline: a place on its edge is on it.
            let (from, to) = (a.min(b).min(c) - 0.1, a.max(b).max(c) + 0.1);
            let (from, to) = (Self::square(from), Self::square(to));
            for x in from.x..=to.x {
                for y in from.y..=to.y {
                    squares.entry(IVec2::new(x, y)).or_default().push(triangle);
                }
            }
        }
        Self(squares)
    }

    /// Populate just the squares that will be queried. A near-degenerate face can
    /// pass the signed area test well outside its bounding box. In that case it
    /// is cheaper to visit the occupied squares than to enumerate the whole box.
    fn for_sites(ground: &'a [Triangle], sites: &[Vec2]) -> Self {
        let mut squares: HashMap<IVec2, Vec<&Triangle>> = default();
        let mut extent = 0.0_f32;
        for &at in sites {
            squares.entry(Self::square(at)).or_default();
            extent = extent.max(at.abs().max_element());
        }
        if squares.is_empty() {
            return Self(squares);
        }
        for face in ground {
            let [a, b, c] = face.0.map(|v| v.xz());
            let lo = a.min(b).min(c);
            let hi = a.max(b).max(c);
            let span = (hi - lo).max_element();
            let area = (b - a).perp_dot(c - a).abs();
            if area < 1e-6 {
                continue;
            }
            // Each barycentric weight may be negative by the edge tolerance
            // divided by the doubled area. Two such weights can extend a side.
            // Allow for rounding of the two products and differences too.
            let reach = extent + lo.abs().max(hi.abs()).max_element();
            let roundoff = 16.0 * f32::EPSILON * span * reach;
            if area <= roundoff {
                for list in squares.values_mut() {
                    list.push(face);
                }
                continue;
            }
            let pad = 2.0 * span * (1e-3 + roundoff) / (area - roundoff);
            let from = Self::square(lo - pad.max(0.1));
            let to = Self::square(hi + pad.max(0.1));
            let count = (to.x as f64 - from.x as f64 + 1.) * (to.y as f64 - from.y as f64 + 1.);
            if count > squares.len() as f64 {
                for (&key, list) in &mut squares {
                    if key.cmpge(from).all() && key.cmple(to).all() {
                        list.push(face);
                    }
                }
            } else {
                for x in from.x..=to.x {
                    for y in from.y..=to.y {
                        if let Some(list) = squares.get_mut(&IVec2::new(x, y)) {
                            list.push(face);
                        }
                    }
                }
            }
        }
        Self(squares)
    }

    /// The same as `ground_at` over all of it, but for how far that reaches past an edge shorter than a
    /// centimetre.
    pub fn at(&self, at: Vec2) -> Option<(f32, Vec3, Cover)> {
        ground_at(self.0.get(&Self::square(at))?.iter().copied(), at)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bevy::{
        asset::io::memory::{Dir, MemoryAssetReader},
        ecs::system::RunSystemOnce,
        image::{CompressedImageFormatSupport, CompressedImageFormats},
        render::{RenderPlugin, settings::WgpuSettings},
        time::TimeUpdateStrategy,
    };
    use std::time::Duration;

    const HERE: TileId = TileId {
        level: FINEST,
        x: 5,
        y: 6,
    };

    /// An app that draws nothing, with a world of these files, and the ground of one mapped tile.
    fn mapped(files: &[(&str, Vec<u8>)]) -> (App, Dir, Maps, Handle<Ground>) {
        let dir = Dir::default();
        let world = dir.clone();
        for (name, bytes) in files {
            dir.insert_asset(name.as_ref(), bytes.clone());
        }
        let mut app = App::new();
        app.register_asset_source(
            "world",
            AssetSourceBuilder::new(move || Box::new(MemoryAssetReader { root: world.clone() })),
        )
        .add_plugins(
            DefaultPlugins
                .set(RenderPlugin {
                    render_creation: WgpuSettings {
                        backends: None,
                        ..default()
                    }
                    .into(),
                    ..default()
                })
                .disable::<bevy::winit::WinitPlugin>()
                .disable::<bevy::log::LogPlugin>(),
        )
        .insert_resource(CompressedImageFormatSupport(CompressedImageFormats::BC))
        .init_asset::<Ground>()
        .register_asset_loader(Painted)
        .add_plugins(crate::texture::plugin)
        .insert_resource(TimeUpdateStrategy::ManualDuration(Duration::from_secs(1)));
        app.finish();
        app.cleanup();
        let mut maps = Maps {
            atlas: app.world().resource::<AssetServer>().load(object("shared", DETAIL)),
            colours: default(),
            relief: default(),
            known: default(),
            coming: vec![],
        };
        let server = app.world().resource::<AssetServer>().clone();
        let mut grounds = app.world_mut().resource_mut::<Assets<Ground>>();
        let map = StreetMap {
            paint: "a".into(),
            direction: "b".into(),
            detail: "c".into(),
        };
        let ground = maps
            .ground(&mut grounds, &server, HERE, Some(&map), "road_vehicle")
            .unwrap();
        (app, dir, maps, ground)
    }

    fn settle(app: &mut App, maps: &mut Maps, until: impl Fn(&Maps) -> bool) {
        let server = app.world().resource::<AssetServer>().clone();
        for _ in 0..500 {
            app.update();
            maps.lay(&mut app.world_mut().resource_mut::<Assets<Ground>>(), &server, None);
            if until(maps) {
                return;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        panic!("the maps never settled");
    }

    fn detail_map() -> Vec<u8> {
        let mut out = std::io::Cursor::new(vec![]);
        image::write_buffer_with_format(
            &mut out,
            &vec![0; 256 * 256 * 4],
            256,
            256,
            image::ColorType::Rgba8,
            image::ImageFormat::Png,
        )
        .unwrap();
        out.into_inner()
    }

    fn picture(colour: image::ColorType, format: image::ImageFormat) -> Vec<u8> {
        let mut out = std::io::Cursor::new(vec![]);
        let texels = vec![128; 16 * colour.bytes_per_pixel() as usize];
        image::write_buffer_with_format(&mut out, &texels, 4, 4, colour, format).unwrap();
        out.into_inner()
    }

    /// Whether the renderer would wait for a picture before it draws this ground, and whether it has paint.
    fn drawn(app: &App, ground: &Handle<Ground>) -> (bool, bool) {
        let material = app.world().resource::<Assets<Ground>>().get(ground).unwrap();
        let street = &material.extension;
        let images = app.world().resource::<Assets<Image>>();
        let waits = [
            &street.paint,
            &street.direction,
            &material.base.emissive_texture,
            &material.base.base_color_texture,
        ]
        .iter()
        .any(|i| i.as_ref().is_some_and(|i| !images.contains(i)));
        (waits, street.about.mapped == 1)
    }

    #[test]
    fn every_kind_of_ground_the_build_can_name_has_a_look() {
        let table: serde_json::Value = serde_json::from_str(include_str!("../../assets/materials.json")).unwrap();
        let names = table["materials"].as_object().unwrap().keys();
        let areas: Vec<_> = names.filter(|n| n.starts_with("area_") && !is_water(n)).collect();
        assert!(areas.len() > 10);
        for name in areas {
            assert!(made_of(name).is_some() && cover(name).is_some(), "{name}");
        }
    }

    #[test]
    fn stormwater_basins_follow_the_ground_while_ponds_do_not() {
        assert!(matches!(cover("area_basin"), Some(Cover::Rough)));
        assert_eq!(made_of("area_basin"), made_of("area_landuse"));
        assert!(!is_ground("area_water"));
        assert!(made_of("area_water").is_none());
    }

    #[test]
    fn ground_is_drawn_before_its_map_comes_and_the_map_goes_with_it() {
        let (paint, direction) = (
            picture(image::ColorType::Rgba8, image::ImageFormat::WebP),
            picture(image::ColorType::L8, image::ImageFormat::Png),
        );
        let (mut app, _, mut maps, ground) = mapped(&[
            ("a.paint", paint),
            ("b.direction", direction),
            ("c.detail", detail_map()),
            ("shared.detail", detail_map()),
        ]);
        assert_eq!(drawn(&app, &ground), (false, false), "without paint, and at once");
        settle(&mut app, &mut maps, |m| m.coming.is_empty());
        assert_eq!(drawn(&app, &ground), (false, true));
        let before = app.world().resource::<Assets<Image>>().len();
        drop(ground);
        for _ in 0..3 {
            app.update();
        }
        assert_eq!(
            app.world().resource::<Assets<Image>>().len(),
            before - 3,
            "all maps are let go"
        );
    }

    #[test]
    fn a_map_that_failed_holds_nothing_up_and_is_laid_once_it_comes() {
        let paint = picture(image::ColorType::Rgba8, image::ImageFormat::WebP);
        let direction = picture(image::ColorType::L8, image::ImageFormat::Png);
        for files in [
            vec![("a.paint", b"no picture".to_vec()), ("b.direction", direction.clone())],
            vec![("a.paint", paint.clone())],
            vec![
                ("a.paint", paint.clone()),
                ("b.direction", direction.clone()),
                ("c.detail", detail_map()),
            ],
            vec![
                ("a.paint", paint.clone()),
                ("b.direction", direction.clone()),
                ("c.detail", direction.clone()),
            ],
        ] {
            let (mut app, dir, mut maps, ground) = mapped(&files);
            settle(&mut app, &mut maps, |m| m.coming[0].failed);
            assert_eq!(drawn(&app, &ground), (false, false));
            dir.insert_asset("a.paint".as_ref(), paint.clone());
            dir.insert_asset("b.direction".as_ref(), direction.clone());
            dir.insert_asset("c.detail".as_ref(), detail_map());
            dir.insert_asset("shared.detail".as_ref(), detail_map());
            settle(&mut app, &mut maps, |m| m.coming.is_empty());
            assert_eq!(drawn(&app, &ground), (false, true));
            let street = &app.world().resource::<Assets<Ground>>().get(&ground).unwrap().extension;
            let paint = app
                .world()
                .resource::<Assets<Image>>()
                .get(street.paint.as_ref().unwrap());
            let about = &paint.unwrap().texture_descriptor;
            assert_eq!(
                (about.format, about.array_layer_count(), about.mip_level_count),
                (TextureFormat::Bc5RgUnorm, 2, 3)
            );
        }
    }

    #[test]
    fn a_tree_has_its_soil_in_paving_by_a_road_only() {
        let square = |x: f32, cover| {
            let p = |x: f32, z: f32| Vec3::new(x, 1.0, z);
            [
                ([p(x, 0.0), p(x, 40.0), p(x + 10.0, 0.0)], cover),
                ([p(x + 10.0, 40.0), p(x + 10.0, 0.0), p(x, 40.0)], cover),
            ]
        };
        let ground = [
            square(0.0, Cover::Lawn),
            square(10.0, Cover::Paved),
            square(20.0, Cover::Road),
        ]
        .concat();
        let well = well_at(&ground, Vec2::new(18.0, 20.0)).unwrap();
        assert_eq!(well.translation, Vec3::new(18.0, 1.0, 20.0));
        assert!(
            (well.rotation * Vec3::NEG_Z).distance(Vec3::X) < 0.3 || (well.rotation * Vec3::Z).distance(Vec3::X) < 0.3,
            "its kerb runs across the way to the road"
        );
        assert!(
            well_at(&ground, Vec2::new(12.0, 20.0)).is_none(),
            "too far from the road"
        );
        assert!(well_at(&ground, Vec2::new(9.0, 20.0)).is_none(), "in a lawn");
    }

    #[test]
    fn a_car_driven_away_leaves_every_tile_with_all_its_parts() {
        let mut world = World::new();
        world.insert_resource(Taken([7].into()));
        let car = |id| Parked {
            id,
            kind: "car-sedan".into(),
            paint: None,
        };
        for id in [7, 7, 8] {
            let whole = world.spawn(car(id)).id();
            world.spawn((Collider::cuboid(1.0, 1.0, 1.0), ChildOf(whole)));
        }
        world.run_system_once(leave).unwrap();
        let left: Vec<_> = world.query::<&Parked>().iter(&world).map(|p| p.id).collect();
        assert_eq!(left, [8]);
        assert_eq!(world.query::<&Collider>().iter(&world).count(), 1);
    }

    #[test]
    fn things_stand_on_the_slope_under_them() {
        // Rises one metre in ten to the east.
        let p = |x: f32, z: f32| Vec3::new(x, x / 10.0, z);
        let ground = [
            ([p(0.0, 0.0), p(0.0, 10.0), p(10.0, 0.0)], Cover::Paved),
            ([p(10.0, 10.0), p(10.0, 0.0), p(0.0, 10.0)], Cover::Paved),
        ];
        for at in [Vec2::new(2.0, 3.0), Vec2::new(8.0, 9.0)] {
            let (height, up, _) = ground_at(&ground, at).unwrap();
            assert!(
                (height - at.x / 10.0).abs() < 1e-5 && up.y > 0.99 && up.x < -0.09,
                "{height} {up}"
            );
        }
        assert!(ground_at(&ground, Vec2::new(11.0, 5.0)).is_none());
    }

    #[test]
    fn a_thing_on_a_pier_stands_on_its_deck_and_not_on_the_walkway_above() {
        let floor = |y: f32, to: f32| [Vec3::new(0., y, 0.), Vec3::new(0., y, to), Vec3::new(to, y, 0.)];
        let id = HERE;
        let thing = |at: Vec2| {
            let (corner, side) = (id.corner(), id.side_deg());
            let part = at.as_dvec2() / id.size_m() * side;
            Thing {
                kind: "trash-can".into(),
                lon: corner.x + part.x,
                lat: corner.y - part.y,
                heading: 0.,
                paint: None,
                id: 0,
            }
        };
        // On land under a bridge, on the pier, on the pier under a walkway, and in the water.
        let at = [
            Vec2::new(1., 1.),
            Vec2::new(12., 12.),
            Vec2::new(5., 5.),
            Vec2::new(40., 40.),
        ];
        let ground = [(floor(2., 4.), Cover::Paved)];
        let decks = [floor(8., 12.), floor(4., 30.)];
        let stands = placed(&at.map(thing), id, &ground, &decks);
        let heights: Vec<_> = stands.iter().map(|(_, place)| place.translation.y).collect();
        assert_eq!(heights, [2., 4., 4.]);
    }

    #[test]
    fn placement_matches_full_search_even_beyond_a_thin_triangle() {
        let p = |x, y, z| Vec3::new(x, y, z);
        let thin = [p(0., 2., 0.), p(0., 2., 0.001), p(3.8, 2., 0.)];
        let flat = [p(-6., 1., -6.), p(12., 1., -6.), p(0., 1., 12.)];
        let ground = [
            (flat, Cover::Road),
            (thin, Cover::Paved),
            ([thin[2], thin[1], thin[0]], Cover::Road),
            ([p(0., 3., 0.); 3], Cover::Paved),
            (flat, Cover::Unknown),
        ];
        let sites = (-90..90)
            .flat_map(|x| (-10..10).map(move |z| Vec2::new(x as f32 / 12., z as f32 / 5000.)))
            .collect::<Vec<_>>();
        let grid = GroundGrid::for_sites(&ground, &sites);
        let at = Vec2::new(4.25, 0.);
        assert_eq!(ground_at(&ground, at).unwrap().0, 2.);
        assert_eq!(grid.at(at), ground_at(&ground, at));
        for at in sites {
            assert_eq!(grid.at(at), ground_at(&ground, at), "{at}");
        }
    }

    #[test]
    fn the_grid_finds_the_ground_that_a_search_through_all_of_it_finds() {
        // Slopes of two metres, a wide floor over a part of them, and places on, between and beside them.
        let p = |x: f32, z: f32| Vec3::new(x, (x * 0.7).sin() + z / 9.0, z);
        let mut ground = vec![(
            [[-9.0, 9.0], [-9.0, -30.0], [20.0, 9.0]].map(|[x, z]| Vec3::new(x, 1.0, z)),
            Cover::Road,
        )];
        for x in (-20..20).step_by(2).map(|x| x as f32) {
            for z in (-20..20).step_by(2).map(|z| z as f32) {
                ground.push(([p(x, z), p(x, z + 2.0), p(x + 2.0, z)], Cover::Paved));
                ground.push(([p(x + 2.0, z + 2.0), p(x + 2.0, z), p(x, z + 2.0)], Cover::Paved));
            }
        }
        let grid = GroundGrid::new(&ground);
        for x in -50..=50 {
            for z in -50..=50 {
                let at = Vec2::new(x as f32, z as f32) * 0.5;
                assert_eq!(grid.at(at), ground_at(&ground, at), "{at}");
            }
        }
    }

    #[test]
    fn a_texture_carries_on_from_tile_to_tile() {
        let id = TileId::containing(FINEST, DVec2::new(12.345, 40.2));
        let east = TileId { x: id.x + 1, ..id };
        let gap = offset(east).x - offset(id).x - id.size_m().x as f32;
        assert!(gap.abs() < 0.05, "{gap}");
    }

    #[test]
    fn every_share_has_a_colour() {
        assert_eq!(CAR_COLOURS.iter().map(|c| c.0).sum::<u32>(), 100);
        assert_eq!((colour(0.0), colour(0.999)), (0, 7));
    }
}
