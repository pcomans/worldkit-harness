//! The time of day, from sunrise to sunset: where the sun stands, and the light that goes with it.
//!
//! It is the day of an equinox everywhere, by the sun's own time: it rises at 6, stands highest at 12 and
//! sets at 18, whatever the latitude, the date and the time zone. The sky and the colour of the sunlight are
//! Bevy's, worked out from the air. What Bevy leaves to us follows the sun's height here: how much light
//! streets and walls throw back, and how bright the camera takes the picture.

use bevy::{
    camera::{Exposure, visibility::RenderLayers},
    light::{
        Atmosphere, AtmosphereEnvironmentMapLight, CascadeShadowConfigBuilder, SunDisk,
        atmosphere::{EARTH_ATMOSPHERE_HEIGHT, Falloff, PhaseFunction, ScatteringMedium, ScatteringTerm},
        light_consts::lux,
    },
    prelude::*,
};
use std::{f32::consts::PI, ops::RangeInclusive, time::Duration};

use crate::{
    geo::Frame,
    look::{Programs, SHADOW_ONLY},
    options::Options,
};

/// From just after sunrise to just before sunset. Night is not drawn.
pub const HOURS: RangeInclusive<f64> = 6.1..=17.9;
/// Late afternoon: the light is warm, and shadows are long enough to show the shape of things.
const START: f64 = 16.5;

/// The sun's own time, in hours. A frame is too short a time to add to it in `f32`.
#[derive(Resource, Clone, Copy, Debug, PartialEq)]
pub struct Day(pub f64);

impl Default for Day {
    fn default() -> Self {
        Self(START)
    }
}

impl std::fmt::Display for Day {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        let minutes = (self.0 * 60.0).round() as u32;
        write!(f, "{:02}:{:02}", minutes / 60, minutes % 60)
    }
}

impl std::str::FromStr for Day {
    type Err = String;

    fn from_str(text: &str) -> Result<Self, String> {
        let hours = text
            .split_once(':')
            .and_then(|(h, m)| Some((h.parse::<u8>().ok()?, m.parse::<u8>().ok().filter(|m| *m < 60)?)))
            .map(|(h, m)| h as f64 + m as f64 / 60.0)
            .ok_or(format!("{text:?} is not <hours>:<minutes>"))?;
        if !HOURS.contains(&hours) {
            return Err(format!(
                "{text} is not from {} to {}",
                Self(*HOURS.start()),
                Self(*HOURS.end())
            ));
        }
        Ok(Self(hours))
    }
}

impl Day {
    fn after(self, time: Duration) -> Self {
        Self((self.0 + time.as_secs_f64() / 3600.0).min(*HOURS.end()))
    }

    /// Towards the sun, east, up and south.
    fn to_sun(self, latitude_deg: f32) -> Vec3 {
        let (sin, cos) = latitude_deg.to_radians().sin_cos();
        let past_noon = ((self.0 - 12.0) * 15.0).to_radians() as f32;
        Vec3::new(-past_noon.sin(), cos * past_noon.cos(), sin * past_noon.cos())
    }
}

pub fn plugin(app: &mut App) {
    app.insert_resource(app.world().resource::<Options>().time.unwrap_or_default())
        .insert_resource(GlobalAmbientLight::NONE)
        // Above the air there is nothing behind it.
        .insert_resource(ClearColor(Color::BLACK))
        .add_systems(Startup, sky)
        .add_systems(Update, (pass, shine, thin, light_from_sky).chain());
}

#[derive(Component)]
struct Sun;

/// Air over a city on a clear day: six tenths of OPAC's average continental aerosol, for red, green and blue.
/// Bevy's own air is as clear as it ever gets, and leaves what is far as sharp as what is near.
const HAZE_DEPTH: Vec3 = Vec3::new(0.067, 0.091, 0.124);
const HAZE_HEIGHT_M: f32 = 2_000.0;
const HAZE_SCATTERS: f32 = 0.925;
/// What the rest of the air takes from light that comes straight down.
const AIR_DEPTH: Vec3 = Vec3::new(0.056, 0.137, 0.267);

/// The air, or only `part` of it.
fn air(part: f32) -> ScatteringMedium {
    let mut air = ScatteringMedium::earth(256, 256);
    let haze = HAZE_DEPTH / HAZE_HEIGHT_M;
    air.terms.push(ScatteringTerm {
        absorption: haze * (1.0 - HAZE_SCATTERS),
        scattering: haze * HAZE_SCATTERS,
        falloff: Falloff::Exponential {
            scale: HAZE_HEIGHT_M / EARTH_ATMOSPHERE_HEIGHT,
        },
        // Narrow, or the sky around the sun turns white and the sun is lost in it.
        phase: PhaseFunction::Mie { asymmetry: 0.85 },
    });
    air.with_density_multiplier(part)
}

/// From below the first height, metres, one looks through all of the air. Above the second it is as thin as it gets.
const THINS: [f32; 2] = [3_000.0, 60_000.0];
/// From space the light of the air outshines dark land. Published pictures have most of it taken out, and so has this.
const THINNEST: f32 = 0.15;

fn thin(
    camera: Single<&Transform, With<Camera3d>>,
    atmosphere: Single<&Atmosphere>,
    mut media: ResMut<Assets<ScatteringMedium>>,
    mut now: Local<Option<f32>>,
) {
    let part = ((camera.translation.y / THINS[0]).max(1.0).ln() / (THINS[1] / THINS[0]).ln()).min(1.0);
    let part = THINNEST.powf(part);
    if (now.unwrap_or(1.0) - part).abs() > 0.01 || (part == 1.0 && now.is_some_and(|now| now != 1.0)) {
        *now = Some(part);
        let _ = media.insert(&atmosphere.medium, air(part));
    }
}

fn sky(mut commands: Commands, mut media: ResMut<Assets<ScatteringMedium>>) {
    commands.spawn(Atmosphere {
        // Streets, not open land.
        ground_albedo: Vec3::new(0.21, 0.19, 0.16),
        ..Atmosphere::earth(media.add(air(1.0)))
    });
    commands.spawn((
        Sun,
        DirectionalLight {
            illuminance: lux::RAW_SUNLIGHT,
            shadow_maps_enabled: true,
            contact_shadows_enabled: true,
            ..default()
        },
        SunDisk::EARTH,
        RenderLayers::from_layers(&[0, SHADOW_ONLY]),
        CascadeShadowConfigBuilder {
            num_cascades: 3,
            first_cascade_far_bound: 15.0,
            maximum_distance: 300.0,
            ..default()
        }
        .build(),
    ));
}

/// Time passes at its real pace, but for a picture or a film it stands still. At sunset it stops.
fn pass(mut day: ResMut<Day>, options: Res<Options>, time: Res<Time>) {
    if !options.scripted() {
        day.set_if_neq(day.after(time.delta()));
    }
}

/// The light of the sun at this height, for red, green and blue, as it gets through the air.
fn sunlight(up: f32) -> Vec3 {
    // After Kasten and Young: how much more air there is than straight above.
    let height_deg = up.asin().to_degrees();
    let air = 1.0 / (up + 0.50572 * (height_deg + 6.07995).powf(-1.6364));
    (-(AIR_DEPTH + HAZE_DEPTH) * air).exp() * lux::RAW_SUNLIGHT
}

/// How much of the sun's light meets streets and walls: a low sun lights walls, a high one the ground.
fn on_streets(up: f32) -> Vec3 {
    sunlight(up) * (0.35 + 0.65 * up)
}

/// The light of the whole sky on level ground: half of what the air takes from the sun's.
fn skylight(up: f32) -> Vec3 {
    (Vec3::splat(lux::RAW_SUNLIGHT) - sunlight(up)) * up / 2.0
}

/// The height of the sun the camera is set for: its exposure, and what it takes for white.
const HIGH: f32 = 0.79;

/// The colour of daylight under a high sun, as CIE 1931 *xy*. A camera takes this for white all day:
/// then white walls are white by day, and only a low sun is golden.
pub fn white() -> Vec2 {
    let light = on_streets(HIGH) + skylight(HIGH);
    let xyz = Mat3::from_cols_array_2d(&[
        [0.4124, 0.2126, 0.0193],
        [0.3576, 0.7152, 0.1192],
        [0.1805, 0.0722, 0.9505],
    ]) * light;
    xyz.xy() / xyz.element_sum()
}

fn shine(
    day: Res<Day>,
    frame: Res<Frame>,
    mut sun: Single<&mut Transform, With<Sun>>,
    camera: Single<(&Transform, &mut Exposure), (With<Camera3d>, Without<Sun>)>,
    mut bounced: ResMut<GlobalAmbientLight>,
) {
    let (at, mut exposure) = camera.into_inner();
    let (here, _) = frame.to_earth(at.translation);
    let to_sun = day.to_sun(here.y as f32);
    let axes = frame.orientation(here);
    // South is never where the sun is by day. Up can be, and the shadows would turn around it.
    sun.set_if_neq(Transform::default().looking_to(-(axes * to_sun), axes * Vec3::Z));

    let light = on_streets(to_sun.y);
    // What sunlit walls and streets throw into the shade: about a fifth of their light. Bevy takes a luminance.
    let thrown = light * Vec3::new(1.0, 0.92, 0.8) * 0.22 / PI;
    let brightness = thrown.max_element();
    let c = thrown / brightness;
    bounced.color = Color::linear_rgb(c.x, c.y, c.z);
    bounced.brightness = brightness;

    // A camera follows the light, but not all the way: a low sun should look like less light.
    let stops = |up| (on_streets(up) + skylight(up)).y.log2();
    exposure.ev100 = 12.8 + 0.4 * (stops(to_sun.y) - stops(HIGH));
}

/// The sky's light, being worked out for the sun at this place.
#[derive(Component)]
struct Coming {
    to_sun: Vec3,
    /// Frames drawn when it was asked for.
    since: u32,
}

/// The light of the sky is worked out again when the sun has moved this far.
const STEP_DEG: f32 = 0.1;

/// Bevy works out the sky's light anew in every frame, at a third of the frame's cost here. Do it beside
/// the picture, for a few frames, whenever the sun has moved on, and then change to the new one at once.
fn light_from_sky(
    mut commands: Commands,
    drawn: Res<Programs>,
    sun: Single<&Transform, With<Sun>>,
    camera: Single<(Entity, Has<EnvironmentMapLight>), With<Camera3d>>,
    coming: Option<Single<(Entity, &Coming, Option<&EnvironmentMapLight>)>>,
    mut lit_for: Local<Option<Vec3>>,
) {
    let (camera, lit) = *camera;
    let to_sun = *sun.back();
    if let Some(coming) = coming {
        let (sky, coming, light) = coming.into_inner();
        // The first one takes longer: textures are still on their way when its programs are built.
        let frames = if lit { 8 } else { 30 };
        if let Some(light) = light
            && drawn.drawn() >= coming.since + frames
        {
            commands.entity(camera).insert(light.clone());
            commands.entity(sky).despawn();
            *lit_for = Some(coming.to_sun);
        }
    } else if lit_for.is_none_or(|lit_for| lit_for.angle_between(to_sun) > STEP_DEG.to_radians()) {
        commands.spawn((
            Coming {
                to_sun,
                since: drawn.drawn(),
            },
            AtmosphereEnvironmentMapLight::default(),
        ));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bevy::{math::DVec2, render::view::ColorGradingUniform};

    #[test]
    fn the_sun_rises_in_the_east_and_stands_over_the_equator_at_noon() {
        for latitude in [-60.0, -20.0, 0.0, 38.0, 70.0] {
            let at = |hours| Day(hours).to_sun(latitude);
            assert!(at(6.0).abs_diff_eq(Vec3::X, 1e-6) && at(18.0).abs_diff_eq(-Vec3::X, 1e-6));
            let noon = at(12.0);
            assert!(
                (noon.y.asin().to_degrees() - (90.0 - latitude.abs())).abs() < 0.01,
                "{noon}"
            );
            assert!(noon.z * latitude >= 0.0, "{noon} is on the pole's side at {latitude}");
            assert!((at(9.3).length() - 1.0).abs() < 1e-6);
        }
    }

    #[test]
    fn a_time_is_read_as_it_is_written_and_night_is_refused() {
        for text in ["06:06", "12:00", "16:42", "17:54"] {
            assert_eq!(text.parse::<Day>().unwrap().to_string(), text);
        }
        for wrong in ["", "noon", "12", "12:60", "-1:30"] {
            assert!(
                wrong.parse::<Day>().unwrap_err().contains("<hours>:<minutes>"),
                "{wrong}"
            );
        }
        for night in ["05:00", "18:00", "23:15"] {
            assert!(night.parse::<Day>().unwrap_err().contains("06:06 to 17:54"), "{night}");
        }
    }

    #[test]
    fn a_minute_takes_a_minute_at_any_frame_rate_and_the_day_ends_at_sunset() {
        for rate in [30, 60, 144, 1000] {
            let mut day = Day(16.5);
            for _ in 0..60 * rate {
                day = day.after(Duration::from_secs(1) / rate);
            }
            assert!(
                (day.0 - Day(16.5).0 - 1.0 / 60.0).abs() < 1e-6,
                "{rate} a second: {day:?}"
            );
        }
        assert_eq!(Day(17.8).after(Duration::from_secs(3600)), Day(*HOURS.end()));
    }

    #[test]
    fn the_sun_is_where_the_camera_is_and_the_picture_opens_as_it_sinks() {
        // Away from where the scene touches the Earth, west and up lean.
        let frame = Frame::at(DVec2::new(10.0, 20.0));
        let here = DVec2::new(10.3, 20.2);
        let mut app = App::new();
        app.insert_resource(frame.clone())
            .insert_resource(GlobalAmbientLight::NONE)
            .add_systems(Update, shine);
        let sun = app.world_mut().spawn((Sun, Transform::default())).id();
        let at = Transform::from_translation(frame.to_scene(here, 0.0));
        let camera = app
            .world_mut()
            .spawn((Camera3d::default(), Exposure::default(), at))
            .id();
        let mut look = |hours| {
            app.insert_resource(Day(hours));
            app.update();
            let to_sun = *app.world().get::<Transform>(sun).unwrap().back();
            let ev = app.world().get::<Exposure>(camera).unwrap().ev100;
            (to_sun, ev, app.world().resource::<GlobalAmbientLight>().brightness)
        };
        let west = (frame.to_scene(here - DVec2::X * 0.001, 0.0) - at.translation).normalize();
        let (evening, dim, little) = look(17.9);
        assert!(evening.dot(west) > 0.999, "{evening} {west}");
        let (noon, bright, much) = look(12.0);
        let south = (frame.to_scene(here - DVec2::Y * 0.001, 0.0) - at.translation).normalize();
        assert!(noon.dot(west).abs() < 0.001 && noon.dot(south) > 0.3, "{noon}");
        assert!(dim < bright - 2.0 && little < much / 10.0);
    }

    #[test]
    fn the_sky_lights_the_world_once_it_is_worked_out_and_again_when_the_sun_has_moved() {
        let mut app = App::new();
        app.init_resource::<Programs>().add_systems(Update, light_from_sky);
        let high = Transform::default().looking_to(Vec3::NEG_Y, Vec3::Z);
        let sun = app.world_mut().spawn((Sun, high)).id();
        let camera = app.world_mut().spawn(Camera3d::default()).id();
        let lit = |app: &App| app.world().get::<EnvironmentMapLight>(camera).map(|l| l.intensity);
        // Asks for the light, and has Bevy answer with one of this strength.
        let ask = |app: &mut App, intensity| {
            app.update();
            let world = app.world_mut();
            let sky = world.query_filtered::<Entity, With<Coming>>().single(world).unwrap();
            world.entity_mut(sky).insert(EnvironmentMapLight {
                diffuse_map: default(),
                specular_map: default(),
                intensity,
                rotation: Quat::IDENTITY,
                affects_lightmapped_mesh_diffuse: true,
            });
            app.update();
        };
        ask(&mut app, 1.0);
        assert_eq!(lit(&app), None);
        app.world().resource::<Programs>().draw(30);
        app.update();
        assert_eq!(lit(&app), Some(1.0));
        app.update();
        let coming = |app: &mut App| app.world_mut().query::<&Coming>().iter(app.world()).count();
        assert_eq!(coming(&mut app), 0, "the sun has not moved");

        let mut at = app.world_mut().get_mut::<Transform>(sun).unwrap();
        at.rotate_x(1f32.to_radians());
        ask(&mut app, 2.0);
        assert_eq!(lit(&app), Some(1.0), "the light before stays until the next is there");
        app.world().resource::<Programs>().draw(8);
        app.update();
        assert_eq!((lit(&app), coming(&mut app)), (Some(2.0), 0));
    }

    #[test]
    fn a_white_wall_is_white_under_a_high_sun_and_golden_under_a_low_one() {
        let seen = |up| {
            let c = ColorGradingUniform::from(crate::look::grading()).balance * (on_streets(up) + skylight(up));
            c / c.y
        };
        assert!(seen(HIGH).abs_diff_eq(Vec3::ONE, 0.02), "{}", seen(HIGH));
        assert!(seen(0.1).x > 1.3 && seen(0.1).z < 0.7, "{}", seen(0.1));
    }

    #[test]
    fn a_low_sun_is_weaker_and_redder() {
        let (high, low) = (sunlight(0.79), sunlight(0.05));
        assert!(low.max_element() < high.max_element() / 2.0);
        assert!(low.x / low.z > 3.0 * high.x / high.z, "{high} {low}");
    }

    /// The haze beside the sun, and the sun itself, are brighter than 16 bits hold. An iPhone stores that as
    /// infinity: what faces the sun turned black, and the sun was a black dot. A Mac does not, so a picture taken
    /// here cannot tell. tools/play-web.mjs plays it.
    #[test]
    fn the_sky_is_stored_within_what_16_bits_hold() {
        let mut app = App::new();
        app.add_plugins((TaskPoolPlugin::default(), AssetPlugin::default()));
        app.init_asset::<Shader>().add_plugins(bevy::pbr::AtmospherePlugin);
        let source = app.world().resource::<AssetServer>().get_source("embedded").unwrap();
        for (shader, limit) in [
            ("sky_view_lut", "vec4(min(result.inscattering, vec3(65504.0)), 1.0)"),
            ("render_sky", "inscattering = min(inscattering, vec3(64512.0));"),
        ] {
            let path = format!("bevy_pbr/atmosphere/{shader}.wesl");
            let text = bevy::tasks::block_on(async {
                let mut bytes = Vec::new();
                source
                    .reader()
                    .read(path.as_ref())
                    .await
                    .unwrap()
                    .read_to_end(&mut bytes)
                    .await
                    .unwrap();
                String::from_utf8(bytes).unwrap()
            });
            assert!(text.contains(limit), "our Bevy no longer limits the light in {path}");
        }
    }
}
