//! What can be asked for on the command line, or in the page's address.

use bevy::{math::DVec2, prelude::*};

use crate::graphics::{Graphics, Shadows};

#[derive(Resource, Clone, Default)]
pub struct Options {
    pub channel: String,
    /// Where to begin; the world's own first start without it.
    pub at: Option<Place>,
    pub shot: Option<String>,
    pub shot_timeout_s: f32,
    /// The window in exact pixels, whatever the screen's density.
    pub size: Option<UVec2>,
    /// Trees of unknown kind as a plain ball that stands out, not as a likely tree, and in orange
    /// what the build inferred.
    pub unknown: bool,
    /// A folder of street maps, ground textures and what stands on the street (tools/street-study).
    /// None draws the world without them: `--streets off`.
    pub streets: Option<String>,
    /// A folder for the pictures of a scripted, timed run.
    pub tour: Option<String>,
    /// For a scripted run, which does not follow what the person chose in the menu.
    pub graphics: Option<Graphics>,
    /// Where the menu can take the person, besides the world's own start.
    pub places: Vec<(String, Place)>,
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

/// A place on each line, `name: lat,lon[,height|ground[,heading[,pitch]]]`; `#` begins a remark.
fn named(text: &str) -> Result<Vec<(String, Place)>, String> {
    text.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .map(|line| {
            let (name, place) = line
                .split_once(':')
                .ok_or(format!("WK_PLACES: {line:?} is not <name>: <place>"))?;
            let place = Place::parse(place).map_err(|e| format!("WK_PLACES: {name}: {e}"))?;
            Ok((name.trim().to_owned(), place))
        })
        .collect()
}

/// Where the street files are: inside the Mac app, or in this machine's cache, which all checkouts share.
/// A browser has no such folder.
fn own_streets() -> Option<String> {
    if cfg!(target_arch = "wasm32") {
        return None;
    }
    let program = std::env::current_exe().unwrap_or_default();
    let folder = if program.to_string_lossy().contains(".app/Contents/MacOS/") {
        program.with_file_name("../Resources/streets")
    } else {
        std::env::home_dir().unwrap_or_default().join(".worldkit-cache/streets")
    };
    Some(folder.to_string_lossy().into_owned())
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
    let unknown = query.has("unknown").then(|| "--unknown".into());
    ["world", "at", "size", "shot"]
        .into_iter()
        .filter_map(move |name| Some([format!("--{name}"), query.get(name)?]))
        .flatten()
        .chain(unknown)
}

impl Options {
    /// Is this a run for pictures or timings, with nobody at the keys?
    pub fn scripted(&self) -> bool {
        self.shot.is_some() || self.tour.is_some()
    }

    pub fn read(mut args: impl Iterator<Item = String>) -> Result<Self, String> {
        let mut o = Self {
            shot_timeout_s: 90.0,
            streets: own_streets(),
            ..default()
        };
        o.channel = std::env::var("WK_WORLD_CHANNEL")
            .ok()
            .or(option_env!("WK_WORLD_CHANNEL").map(Into::into))
            .unwrap_or_default();
        let places = std::env::var("WK_PLACES")
            .ok()
            .or(option_env!("WK_PLACES").map(Into::into));
        o.places = named(&places.unwrap_or_default())?;
        while let Some(arg) = args.next() {
            let mut value = || args.next().ok_or(format!("{arg} needs a value"));
            match arg.as_str() {
                "--world" => o.channel = value()?,
                "--at" => o.at = Some(Place::parse(&value()?).map_err(|e| format!("--at: {e}"))?),
                "--size" => {
                    let text = value()?;
                    let size = text
                        .split_once('x')
                        .and_then(|(w, h)| Some(UVec2::new(w.parse().ok()?, h.parse().ok()?)));
                    o.size = Some(size.ok_or(format!("--size: {text:?} is not <width>x<height>"))?);
                }
                "--shot" => o.shot = Some(value()?),
                "--unknown" => o.unknown = true,
                "--streets" => o.streets = Some(value()?).filter(|folder| folder != "off"),
                "--tour" => o.tour = Some(value()?),
                "--graphics" => {
                    let text = value()?;
                    let wrong = || format!("--graphics: {text:?} is not <percent>,<off|low|medium|high>");
                    let (percent, shadows) = text.split_once(',').ok_or_else(wrong)?;
                    o.graphics = Some(Graphics {
                        resolution: percent
                            .parse()
                            .ok()
                            .filter(|p| (25..=100).contains(p))
                            .ok_or_else(wrong)?,
                        shadows: match shadows {
                            "off" => Shadows::Off,
                            "low" => Shadows::Low,
                            "medium" => Shadows::Medium,
                            "high" => Shadows::High,
                            _ => return Err(wrong()),
                        },
                        ..default()
                    });
                }
                _ => {
                    return Err(format!(
                        "unknown option {arg}: --world <channel url>, --at <lat,lon[,height|ground[,heading[,pitch]]]>, --graphics <percent>,<off|low|medium|high>, --shot <png>, --size <width>x<height>, --streets <folder|off>, --tour <folder>, --unknown"
                    ));
                }
            }
        }
        if !o.channel.starts_with("https://") || !o.channel.ends_with("/channels/v1.json") {
            return Err("name the world: --world or WK_WORLD_CHANNEL, an https URL ending in /channels/v1.json".into());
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
            list.iter().map(|p| p.0.as_str()).collect::<Vec<_>>(),
            ["Mill", "Far pier"]
        );
        assert_eq!(list[0].1.lonlat, DVec2::new(20.0, 10.0));
        assert!(named("").unwrap().is_empty());
        assert!(named("Mill: 95,20").unwrap_err().contains("Mill"));
        assert!(named("Mill").is_err());
    }

    #[test]
    fn streets_are_drawn_unless_turned_off() {
        let streets = |args: &[&str]| {
            let args = ["--world", "https://example.test/channels/v1.json"].iter().chain(args);
            Options::read(args.map(|a| a.to_string())).unwrap().streets
        };
        assert!(streets(&[]).unwrap().ends_with("streets"));
        assert_eq!(streets(&["--streets", "off"]), None);
        assert_eq!(streets(&["--streets", "/mine"]).unwrap(), "/mine");
    }
}
