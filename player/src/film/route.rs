//! Geographic keyframes, kept in double precision across changes of scene origin.
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Key {
    seconds: f64,
    pub lat: f64,
    pub lon: f64,
    pub height: f64,
    pub heading: f64,
    pub pitch: f64,
}

pub struct Route {
    keys: Vec<Key>,
    pub frames: u32,
    pub fps: u32,
}

impl Route {
    pub fn read(json: &str, fps: u32) -> Result<Self, String> {
        let mut keys: Vec<Key> = serde_json::from_str(json).map_err(|e| e.to_string())?;
        if keys.len() < 2 || keys[0].seconds != 0.0 {
            return Err("need at least two keys starting at zero seconds".into());
        }
        for i in 0..keys.len() {
            let k = keys[i];
            if k.lat.abs() > 84.
                || k.lon.abs() > 180.
                || k.pitch.abs() > 90.
                || k.heading.abs() > 360.
                || !(k.height as f32).is_finite()
            {
                return Err(format!(
                    "key {i} has an invalid latitude, longitude, height, heading or pitch"
                ));
            }
            if i > 0 {
                let prev = keys[i - 1];
                if k.seconds <= prev.seconds {
                    return Err(format!("key {i} must be later than the previous key"));
                }
                // Keep angles continuous so crossing north or the date line takes the short way.
                let unwrap = |old: f64, new: f64| old + (new - old + 180.).rem_euclid(360.) - 180.;
                keys[i].lon = unwrap(prev.lon, k.lon);
                keys[i].heading = unwrap(prev.heading, k.heading);
            }
        }
        let count = keys.last().unwrap().seconds * fps as f64;
        if count < 1. || count > u32::MAX as f64 || (count - count.round()).abs() > 1e-6 {
            return Err(format!("duration must give a whole number of frames at {fps} fps"));
        }
        Ok(Self {
            keys,
            frames: count.round() as u32,
            fps,
        })
    }

    /// Sample [0, duration). Cubic Hermite with zero speed at the ends and at
    /// reversals. Harmonic mean tangents keep each channel between its keys.
    pub fn sample(&self, index: u32) -> Key {
        let seconds = index as f64 / self.fps as f64;
        let keys = &self.keys;
        let i = keys.partition_point(|k| k.seconds <= seconds) - 1;
        let (a, b) = (keys[i], keys[i + 1]);
        let span = b.seconds - a.seconds;
        let u = (seconds - a.seconds) / span;
        let interpolate = |get: fn(Key) -> f64| {
            let tangent = |j: usize| {
                if j == 0 || j + 1 == keys.len() {
                    return 0.;
                }
                let slope = |k: usize| (get(keys[k + 1]) - get(keys[k])) / (keys[k + 1].seconds - keys[k].seconds);
                let (l, r) = (slope(j - 1), slope(j));
                if l * r <= 0. { 0. } else { 2. / (1. / l + 1. / r) }
            };
            get(a)
                + (get(b) - get(a)) * u * u * (3. - 2. * u)
                + span * u * (1. - u) * ((1. - u) * tangent(i) - u * tangent(i + 1))
        };
        Key {
            seconds,
            lat: interpolate(|k| k.lat),
            lon: interpolate(|k| k.lon),
            height: interpolate(|k| k.height),
            heading: interpolate(|k| k.heading),
            pitch: interpolate(|k| k.pitch),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PATH: &str = r#"[
        {"seconds":0,"lat":2,"lon":179,"height":25,"heading":350,"pitch":-10},
        {"seconds":1,"lat":3,"lon":-179,"height":30,"heading":10,"pitch":-20},
        {"seconds":4,"lat":3,"lon":-179,"height":30,"heading":10,"pitch":-20}
    ]"#;

    #[test]
    fn shortest_turn_across_north_and_date_line_then_hold() {
        let path = Route::read(PATH, 60).unwrap();
        assert_eq!(path.frames, 240);
        let half = path.sample(30);
        assert!((half.lon.abs() - 180.).abs() < 1e-8);
        assert!((half.heading - 360.).abs() < 1e-8);
        assert_eq!(path.sample(60).height, 30.);
        assert_eq!(path.sample(239).height, 30.);
        assert_eq!(path.sample(155).lat, 3.);
    }

    #[test]
    fn rejects_unusable_keys() {
        for text in [
            "[]".to_string(),
            PATH.replace("4,", "1,"),
            PATH.replace("179", "189"),
            PATH.replace("pitch", "roll"),
            PATH.replace("-20", "-100"),
        ] {
            assert!(Route::read(&text, 30).is_err(), "{text}");
        }
    }
}
