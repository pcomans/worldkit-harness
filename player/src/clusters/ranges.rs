type Old = Option<(usize, usize)>;
pub(super) fn assign(sizes: &[(usize, Old)], limit: usize) -> Option<Vec<usize>> {
    let mut out = vec![0; sizes.len()];
    let mut live = Vec::new();
    let mut fresh = Vec::new();
    for (i, &(size, prior)) in sizes.iter().enumerate() {
        if size == 0 {
            continue;
        }
        if let Some((at, len)) = prior {
            assert_eq!(size, len);
            out[i] = at;
            live.push((at, at + len));
        } else {
            fresh.push((size, i));
        }
    }
    live.sort_unstable();
    fresh.sort_unstable_by(|a, b| b.0.cmp(&a.0));
    let mut holes = Vec::new();
    let mut end = 0;
    for (a, b) in live {
        assert!(a >= end && b <= limit);
        if a > end {
            holes.push((end, a));
        }
        end = b;
    }
    holes.push((end, limit));
    for (len, i) in fresh {
        let hole = holes
            .iter_mut()
            .filter(|(a, b)| b - a >= len)
            .min_by_key(|(a, b)| b - a)?;
        out[i] = hole.0;
        hole.0 += len;
    }
    Some(out)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_change_cannot_move_live_vertices() {
        assert_eq!(
            assign(&[(5, None), (3, Some((1, 3))), (1, Some((4, 1)))], 10),
            Some(vec![5, 1, 4])
        );
        assert_eq!(assign(&[(4, None), (2, Some((3, 2)))], 8), None);
    }
    #[test]
    fn slots_never_alias() {
        let mut seed = 17u32;
        let mut sizes = vec![(0, None); 48];
        for _ in 0..5000 {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            let at = seed as usize % 48;
            sizes[at] = ((seed >> 16) as usize % 25, None);
            let Some(offsets) = assign(&sizes, 640) else {
                sizes.fill((0, None));
                continue;
            };
            let mut used = [false; 640];
            for ((size, prior), base) in sizes.iter_mut().zip(offsets) {
                if *size == 0 {
                    continue;
                }
                if let Some((start, _)) = *prior {
                    assert_eq!(base, start);
                }
                for bit in &mut used[base..base + *size] {
                    assert!(!*bit);
                    *bit = true
                }
                *prior = Some((base, *size));
            }
        }
    }
}
