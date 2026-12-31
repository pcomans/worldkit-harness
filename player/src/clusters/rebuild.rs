pub(super) fn changed(levels: &[(f32, String)], before: Option<usize>, after: Option<usize>) -> bool {
    if before == after {
        return false;
    }
    // Priority changes only where the same content is queued.
    let object = |i: usize| {
        let path = levels[i].1.as_str();
        if let Some(name) = path.strip_prefix("world://") {
            name.strip_prefix("simplest/").unwrap_or(name)
        } else {
            path
        }
    };
    before.map(object) != after.map(object)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn priority_is_not_geometry() {
        let levels = [
            (35., "world://a.glb".into()),
            (95., "world://a.glb".into()),
            (220., "world://b.glb".into()),
            (1500., "world://simplest/b.glb".into()),
        ];
        for a in [None, Some(0), Some(1), Some(2), Some(3)] {
            for b in [None, Some(0), Some(1), Some(2), Some(3)] {
                assert_eq!(
                    changed(&levels, a, b),
                    a.map(|i| i / 2) != b.map(|i| i / 2),
                    "{a:?} to {b:?}"
                );
            }
        }
    }
}
