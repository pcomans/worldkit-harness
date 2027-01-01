//! What can be asked for on the command line, or in the page's address.

use bevy::{math::DVec2, prelude::*};

use crate::{day::Day, debug::Debug, graphics::Graphics, release::Release};

#[derive(Resource, Clone, Default)]
pub struct Options {
    /// A channel's https URL, or the folder a build wrote.
    pub world: String,
    /// Where to begin, rather than at `start`.
    pub at: Option<Place>,
    /// The time of day to begin at.
    pub time: Option<Day>,
    pub shot: Option<String>,
    pub shot_timeout_s: f32,
    /// The window in exact pixels, whatever the screen's density.
    pub size: Option<UVec2>,
    /// What the debug menu shows from the first frame on.
    pub debug: Debug,
    /// Whether to draw street paint and what stands on the streets. `--streets off` does not.
    pub streets: bool,
    /// A folder for the pictures of a scripted, timed run.
    pub tour: Option<String>,
    pub film: Option<String>,
    pub fps: Option<u32>,
    pub output: Option<String>,
    /// For a scripted run, which does not follow what the person chose in the menu.
    pub graphics: Option<Graphics>,
    /// Where the menu can take the person, besides the world's own start.
    pub places: Vec<Listed>,
    /// Whether the world is the one that came with the list.
    pub places_here: bool,
}

/// A place the menu can go to, and the heading it is listed under, if any.
#[derive(Clone, Debug, PartialEq)]
pub struct Listed {
    pub group: Option<String>,
    pub name: String,
    pub place: Place,
}

/// A view of the Earth, as a geographic link carries it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Place {
    pub lonlat: DVec2,
    /// Metres; on the ground when absent.
    pub height: Option<f32>,
    pub heading_deg: f32,
    pub pitch_deg: f32,
}

impl Place {
    /// `lat,lon[,height|ground[,heading[,pitch]]]`
    fn parse(text: &str) -> Result<Self, String> {
        let parts: Vec<_> = text.split(',').map(str::trim).collect();
        let number = |i: usize, name: &str| match parts.get(i) {
            Some(p) => p
                .parse::<f64>()
                .map(Some)
                .map_err(|_| format!("{name} {p:?} is not a number")),
            None => Ok(None),
        };
        let lat = number(0, "latitude")?
            .filter(|v| v.abs() <= 84.0)
            .ok_or("latitude must be within 84 degrees")?;
        let lon = number(1, "longitude")?
            .filter(|v| v.abs() <= 180.0)
            .ok_or("longitude is missing or past 180 degrees")?;
        Ok(Self {
            lonlat: DVec2::new(lon, lat),
            height: if parts.get(2) == Some(&"ground") {
                None
            } else {
                number(2, "height")?.map(|v| v as f32)
            },
            heading_deg: number(3, "heading")?.unwrap_or(0.0) as f32,
            pitch_deg: number(4, "pitch")?.unwrap_or(0.0) as f32,
        })
    }
}

/// A place on each line, `name: lat,lon[,height|ground[,heading[,pitch]]]`; `#` begins a remark. A line
/// `[heading]` groups the places below it: the menu shows the heading first and opens it to them.
pub fn named(text: &str) -> Result<Vec<Listed>, String> {
    let mut group = None;
    text.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .filter_map(|line| {
            let heading = line.strip_prefix('[').and_then(|line| line.strip_suffix(']'));
            if let Some(heading) = heading {
                group = Some(heading.trim().to_owned());
                return None;
            }
            Some((group.clone(), line))
        })
        .map(|(group, line)| {
            let (name, place) = line
                .split_once(':')
                .ok_or(format!("WK_PLACES: {line:?} is not <name>: <place>"))?;
            let place = Place::parse(place).map_err(|e| format!("WK_PLACES: {name}: {e}"))?;
            let name = name.trim().to_owned();
            Ok(Listed { group, name, place })
        })
        .collect()
}

/// What was asked for: the command line, or on the web the page's address, where
/// `?at=1.5,2.5,ground` stands for `--at 1.5,2.5,ground`.
#[cfg(not(target_arch = "wasm32"))]
pub fn asked() -> impl Iterator<Item = String> {
    std::env::args().skip(1)
}

#[cfg(target_arch = "wasm32")]
pub fn asked() -> impl Iterator<Item = String> {
    let query = web_sys::window()
        .and_then(|w| w.location().search().ok())
        .unwrap_or_default();
    let query = web_sys::UrlSearchParams::new_with_str(&query).expect("a page's address can be read");
    ["world", "at", "time", "size", "shot", "streets", "debug"]
        .into_iter()
        .filter_map(move |name| Some([format!("--{name}"), query.get(name)?]))
        .flatten()
}

impl Options {
    /// Is this a run for pictures or timings, with nobody at the keys?
    pub fn scripted(&self) -> bool {
        self.shot.is_some() || self.tour.is_some() || self.film.is_some()
    }

    /// The first of the listed places, or where the world itself says when it did not come with the list:
    /// another world need not hold those places.
    pub fn start(&self, release: &Release) -> Place {
        self.at.or(self.first_place()).unwrap_or_else(|| release.start())
    }

    pub fn first_place(&self) -> Option<Place> {
        self.places
            .first()
            .filter(|_| self.places_here)
            .map(|listed| listed.place)
    }

    pub fn read(mut args: impl Iterator<Item = String>) -> Result<Self, String> {
        let mut o = Self {
            shot_timeout_s: 90.0,
            streets: true,
            ..default()
        };
        o.world = std::env::var("WK_WORLD_CHANNEL")
            .ok()
            .or(option_env!("WK_WORLD_CHANNEL").map(Into::into))
            .unwrap_or_default();
        let own = o.world.clone();
        let places = std::env::var("WK_PLACES")
            .ok()
            .or(option_env!("WK_PLACES").map(Into::into));
        o.places = named(&places.unwrap_or_default())?;
        while let Some(arg) = args.next() {
            let mut value = || args.next().ok_or(format!("{arg} needs a value"));
            match arg.as_str() {
                "--world" => o.world = value()?,
                "--at" => o.at = Some(Place::parse(&value()?).map_err(|e| format!("--at: {e}"))?),
                "--time" => o.time = Some(value()?.parse().map_err(|e| format!("--time: {e}"))?),
                "--size" => {
                    let text = value()?;
                    let size = text
                        .split_once('x')
                        .and_then(|(w, h)| Some(UVec2::new(w.parse().ok()?, h.parse().ok()?)));
                    o.size = Some(size.ok_or(format!("--size: {text:?} is not <width>x<height>"))?);
                }
                "--shot" => o.shot = Some(value()?),
                "--debug" => o.debug = Debug::parse(&value()?).map_err(|e| format!("--debug: {e}"))?,
                "--streets" => match value()?.as_str() {
                    "off" => o.streets = false,
                    other => return Err(format!("--streets: {other:?} is not off")),
                },
                "--tour" => o.tour = Some(value()?),
                #[cfg(not(target_arch = "wasm32"))]
                "--film" => o.film = Some(value()?),
                #[cfg(not(target_arch = "wasm32"))]
                "--fps" => {
                    o.fps = Some(
                        value()?
                            .parse()
                            .ok()
                            .filter(|n| *n > 0)
                            .ok_or("--fps needs a positive integer")?,
                    )
                }
                #[cfg(not(target_arch = "wasm32"))]
                "--output" => o.output = Some(value()?),
                "--graphics" => {
                    let mut graphics = Graphics::default();
                    for choice in value()?.split(',') {
                        choice
                            .split_once('=')
                            .ok_or(format!("{choice:?} is not <name>=<value>"))
                            .and_then(|(name, value)| graphics.set(name.trim(), value.trim()))
                            .map_err(|e| format!("--graphics: {e}"))?;
                    }
                    o.graphics = Some(graphics);
                }
                _ => {
                    return Err(format!(
                        "unknown option {arg}: --world <channel url|build folder>, --at <lat,lon[,height|ground[,heading[,pitch]]]>, --time <hours>:<minutes>, --graphics <name>=<value>,..., --shot <png>, --size <width>x<height>, --streets off, --tour <folder>, --film <route.json> [--fps <rate>] --output <movie.mp4>, --debug <text,camera,tiles,holes,unknown,reflections>"
                    ));
                }
            }
        }
        if o.film.is_some() {
            if o.shot.is_some() || o.tour.is_some() || o.at.is_some() {
                return Err(
                    "--film supplies the camera path and cannot be combined with --shot, --tour or --at".into(),
                );
            }
            if o.debug
                != (Debug {
                    camera: o.debug.camera,
                    unknown: o.debug.unknown,
                    reflections: o.debug.reflections,
                    ..default()
                })
            {
                return Err("--film accepts --debug camera, unknown and reflections".into());
            }
            if !o.output.as_deref().is_some_and(|p| p.ends_with(".mp4")) {
                return Err("--film needs --output <movie.mp4>".into());
            }
            if o.size
                .is_some_and(|s| s.min_element() == 0 || s.x % 2 != 0 || s.y % 2 != 0)
            {
                return Err("--film needs positive even dimensions for --size".into());
            }
            if o.graphics.as_ref().is_some_and(|g| g.resolution != 100) {
                return Err("--film renders at 100% resolution, use --size to change it".into());
            }
        } else if o.output.is_some() || o.fps.is_some() {
            return Err("--output and --fps require --film".into());
        }
        let published = o.world.starts_with("https://") && o.world.ends_with("/channels/v1.json");
        let built =
            cfg!(not(target_arch = "wasm32")) && std::path::Path::new(&o.world).join("tiles/tileset.json").is_file();
        o.places_here = published && o.world == own;
        if !published && !built {
            return Err(format!(
                "{:?} is no world: --world or WK_WORLD_CHANNEL names an https URL ending in /channels/v1.json, or the folder a build wrote, which holds tiles/tileset.json",
                o.world
            ));
        }
        Ok(o)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn places_are_read_and_mistakes_are_named() {
        let p = Place::parse("37.5,-122.25,ground,90").unwrap();
        assert_eq!(
            (p.lonlat, p.height, p.heading_deg),
            (DVec2::new(-122.25, 37.5), None, 90.0)
        );
        assert!(Place::parse("91,0").is_err());
        assert!(Place::parse("1,x").unwrap_err().contains("longitude"));
    }

    #[test]
    fn a_list_of_places_keeps_its_order_and_names_the_wrong_line() {
        let list = named("# made up\nMill: 10,20,ground,90\n\n Far pier : 11,21\n").unwrap();
        assert_eq!(
            list.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(),
            ["Mill", "Far pier"]
        );
        assert_eq!(list[0].place.lonlat, DVec2::new(20.0, 10.0));
        assert!(named("").unwrap().is_empty());
        assert!(named("Mill: 95,20").unwrap_err().contains("Mill"));
        assert!(named("Mill").is_err());
    }

    #[test]
    fn places_below_a_heading_belong_to_it() {
        let list =
            named("Mill: 10,20\n[Far away]\nPier: 11,21\n# a remark\nDune: 12,22\n[ Farther ]\nReef: 13,23").unwrap();
        let listed: Vec<_> = list.iter().map(|p| (p.group.as_deref(), p.name.as_str())).collect();
        assert_eq!(
            listed,
            [
                (None, "Mill"),
                (Some("Far away"), "Pier"),
                (Some("Far away"), "Dune"),
                (Some("Farther"), "Reef")
            ]
        );
    }

    #[test]
    fn a_world_is_a_channel_or_a_build() {
        let build = std::env::temp_dir().join(format!("worldkit-options-{}", std::process::id()));
        let read = || Options::read(["--world".to_string(), build.to_string_lossy().into()].into_iter());
        assert!(read().err().unwrap().contains("tiles/tileset.json"));
        std::fs::create_dir_all(build.join("tiles")).unwrap();
        std::fs::write(build.join("tiles/tileset.json"), "{}").unwrap();
        let world = read().map(|o| o.world);
        std::fs::remove_dir_all(&build).unwrap();
        assert_eq!(world.unwrap(), build.to_string_lossy());
    }

    #[test]
    fn play_begins_at_the_first_listed_place_of_the_world_they_came_with() {
        let mut o = Options {
            places_here: true,
            ..default()
        };
        assert_eq!(o.first_place(), None);
        o.places = named("Mill: 10,20\nPier: 11,21").unwrap();
        assert_eq!(o.first_place(), Some(o.places[0].place));
        // Tests run without WK_WORLD_CHANNEL, so any named world is another.
        let args = ["--world", "https://example.test/channels/v1.json"];
        o.places_here = Options::read(args.map(String::from).into_iter()).unwrap().places_here;
        assert_eq!(o.first_place(), None);
    }

    #[test]
    fn streets_are_drawn_unless_turned_off() {
        let streets = |args: &[&str]| {
            let args = ["--world", "https://made.up/channels/v1.json"].iter().chain(args);
            Options::read(args.map(|a| a.to_string())).map(|o| o.streets)
        };
        assert_eq!(streets(&[]), Ok(true));
        assert_eq!(streets(&["--streets", "off"]), Ok(false));
        assert!(streets(&["--streets", "/mine"]).unwrap_err().contains("/mine"));
    }
}

#[cfg(all(test, not(target_arch = "wasm32")))]
#[test]
fn film_is_a_scripted_native_run() {
    let args = [
        "--world",
        "https://example.test/channels/v1.json",
        "--film",
        "route.json",
        "--fps",
        "60",
        "--output",
        "take.mp4",
    ];
    let parse = |extra: &[&str]| Options::read(args.iter().chain(extra).map(|s| s.to_string()));
    assert!(parse(&[]).unwrap().scripted());
    assert!(parse(&["--debug", "camera"]).unwrap().debug.camera);
    for extra in [
        ["--shot", "a.png"],
        ["--tour", "images"],
        ["--at", "1,2"],
        ["--size", "721x480"],
        ["--fps", "0"],
        ["--debug", "text"],
    ] {
        assert!(parse(&extra).is_err(), "{extra:?}");
    }
}

#[test]
fn graphics_are_named_and_mistakes_too() {
    let read = |text: &str| {
        let args = ["--world", "https://example.test/channels/v1.json", "--graphics", text];
        Options::read(args.map(String::from).into_iter()).map(|o| o.graphics.unwrap())
    };
    let chosen = read("full_detail_m=1500, shadows=high,objects=200").unwrap();
    let usual = Graphics::default();
    assert_eq!((chosen.full_detail_m, chosen.farther()), (1500, 2.0));
    assert_eq!(
        (chosen.resolution, chosen.detail, chosen.shadows_m),
        (usual.resolution, usual.detail, usual.shadows_m)
    );
    for (wrong, named) in [
        ("100,high", "\"100\""),
        ("detial=200", "\"detial\""),
        ("detail=1000", "1000"),
        ("shadows=soft", "\"soft\""),
        ("full_detail_m=near", "\"near\""),
    ] {
        let problem = read(wrong).unwrap_err();
        assert!(problem.contains(named), "{problem}");
    }
}
