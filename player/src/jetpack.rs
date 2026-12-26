//! The jetpack on the person's back: its shape, how a body hangs in it, and its flames.

use std::f32::consts::{PI, TAU};

use bevy::{app::AnimationSystems, light::NotShadowCaster, mesh::ConeAnchor, prelude::*};

/// On the entity the avatar's scene hangs from. Each is from 0 to 1.
#[derive(Component, Default)]
pub struct Flight {
    /// Off the ground.
    pub aloft: f32,
    /// How much of the flight is forward.
    pub ahead: f32,
    pub thrust: f32,
}

pub fn plugin(app: &mut App) {
    app.add_systems(Update, fit).add_systems(
        PostUpdate,
        (
            hang.after(AnimationSystems).before(TransformSystems::Propagate),
            burn.before(TransformSystems::Propagate),
        ),
    );
}

#[derive(Component)]
pub(crate) struct Pack;

/// The joints that flight bends, each with its turn at rest.
#[derive(Component)]
struct Rig {
    wearer: Entity,
    joints: Vec<(Entity, Quat, Bend)>,
}

/// Degrees about a joint's own axes: how it bends, when still in the air and at full speed.
#[derive(Clone, Copy)]
struct Bend {
    bone: &'static str,
    still: Vec3,
    ahead: Vec3,
}

const fn bend(bone: &'static str, still: [f32; 3], ahead: [f32; 3]) -> Bend {
    Bend {
        bone,
        still: Vec3::from_array(still),
        ahead: Vec3::from_array(ahead),
    }
}

/// Bones run along x, and knees and elbows bend about z. One leg hangs lower than the other, as a
/// person's do, and the arms hang a little out from the body, for balance.
const BENDS: [Bend; 12] = [
    bend("Neck", [0.0, 0.0, 0.0], [0.0, 0.0, -16.0]),
    bend("Head", [0.0, 0.0, 0.0], [0.0, 0.0, -22.0]),
    bend("L Thigh", [0.0, 0.0, 14.0], [0.0, 0.0, 10.0]),
    bend("R Thigh", [0.0, 0.0, 4.0], [0.0, 0.0, 5.0]),
    bend("L Calf", [0.0, 0.0, -34.0], [0.0, 0.0, -9.0]),
    bend("R Calf", [0.0, 0.0, -20.0], [0.0, 0.0, -16.0]),
    bend("L Foot", [0.0, 0.0, -22.0], [0.0, 0.0, -38.0]),
    bend("R Foot", [0.0, 0.0, -22.0], [0.0, 0.0, -38.0]),
    bend("L UpperArm", [0.0, 28.0, 0.0], [0.0, 34.0, 30.0]),
    bend("R UpperArm", [0.0, -28.0, 0.0], [0.0, -34.0, 30.0]),
    bend("L Forearm", [0.0, 0.0, -22.0], [0.0, 0.0, -6.0]),
    bend("R Forearm", [0.0, 0.0, -22.0], [0.0, 0.0, -6.0]),
];

/// Half the distance between the engines, and where they end, in metres from the ground between the feet.
const ENGINE: Vec3 = Vec3::new(0.125, 1.02, -0.235);

#[derive(Component)]
struct Flame {
    wearer: Entity,
    length: f32,
    phase: f32,
}

/// Straps the pack to an avatar that has just arrived and still stands as it was modelled.
fn fit(
    mut commands: Commands,
    bare: Query<Entity, (With<AnimationPlayer>, Without<Rig>)>,
    children: Query<&Children>,
    parents: Query<&ChildOf>,
    wearers: Query<&GlobalTransform, With<Flight>>,
    bones: Query<(&Name, &Transform, &GlobalTransform)>,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
    finishes: Option<Res<crate::finish::Finishes>>,
) -> Result {
    let Some(finishes) = finishes else { return Ok(()) };
    for avatar in &bare {
        let Some(wearer) = parents.iter_ancestors(avatar).find(|e| wearers.contains(*e)) else {
            continue;
        };
        let bone = |name: &str| {
            children
                .iter_descendants(avatar)
                .find(|e| bones.get(*e).is_ok_and(|b| b.0.strip_prefix("Bip01 ") == Some(name)))
                .ok_or(format!("the avatar has no bone {name:?}"))
        };
        let mut joints = Vec::new();
        for bend in BENDS {
            let joint = bone(bend.bone)?;
            joints.push((joint, bones.get(joint)?.1.rotation, bend));
        }
        let back = bone("Spine2")?;
        let place = bones.get(back)?.2.affine().inverse() * wearers.get(wearer)?.affine();
        let pack = commands
            .spawn((
                Pack,
                Transform::from_matrix(place.into()),
                Visibility::default(),
                ChildOf(back),
            ))
            .id();
        for (mut mesh, material) in shape() {
            crate::finish::project(&mut mesh);
            let material = finishes.tint(if material.metallic > 0.25 { "zinc" } else { "polymer" }, material);
            commands.spawn((
                Mesh3d(meshes.add(mesh)),
                MeshMaterial3d(materials.add(material)),
                ChildOf(pack),
            ));
        }
        // A pale core within a wide blue flame. Light adds up, so neither hides what is behind it.
        for (radius, length, color) in [(0.052, 0.62, [0.10, 0.32, 1.0]), (0.03, 0.34, [0.9, 0.95, 1.0])] {
            let cone = meshes.add(Cone::new(radius, 1.0).mesh().resolution(20).anchor(ConeAnchor::Base));
            let glow = materials.add(finishes.tint(
                "lens",
                StandardMaterial {
                    base_color: LinearRgba::rgb(color[0], color[1], color[2]).into(),
                    unlit: true,
                    alpha_mode: AlphaMode::Add,
                    cull_mode: None,
                    ..default()
                },
            ));
            for side in [-1.0, 1.0] {
                commands.spawn((
                    Flame {
                        wearer,
                        length,
                        phase: side + length,
                    },
                    Mesh3d(cone.clone()),
                    MeshMaterial3d(glow.clone()),
                    Transform::from_translation(ENGINE * Vec3::new(side, 1.0, 1.0))
                        .with_rotation(Quat::from_rotation_x(PI + 0.12)),
                    NotShadowCaster,
                    ChildOf(pack),
                ));
            }
        }
        commands.entity(avatar).insert(Rig { wearer, joints });
    }
    Ok(())
}

/// Bends the body into the harness, from whatever pose its clip has given it.
fn hang(time: Res<Time>, rigs: Query<&Rig>, flights: Query<&Flight>, mut bones: Query<&mut Transform>) {
    for rig in &rigs {
        let Ok(flight) = flights.get(rig.wearer) else { continue };
        if flight.aloft <= 0.0 {
            continue;
        }
        for (i, (joint, rest, bend)) in rig.joints.iter().enumerate() {
            let Ok(mut bone) = bones.get_mut(*joint) else { continue };
            // Legs swing a little, each in its own time.
            let sway = if bend.bone.ends_with("Thigh") || bend.bone.ends_with("Calf") {
                (time.elapsed_secs() * (1.1 + i as f32 * 0.13) + i as f32).sin() * 2.5
            } else {
                0.0
            };
            let turn = (bend.still.lerp(bend.ahead, flight.ahead) + Vec3::Z * sway) * PI / 180.0;
            let hung = *rest * Quat::from_euler(EulerRot::XYZ, turn.x, turn.y, turn.z);
            bone.rotation = bone.rotation.slerp(hung, flight.aloft);
        }
    }
}

/// A flame that is out is too small to see, not hidden: what is first drawn at take-off holds up the
/// picture while the graphics card gets ready for it.
fn burn(time: Res<Time>, flights: Query<&Flight>, mut flames: Query<(&Flame, &mut Transform)>) {
    for (flame, mut at) in &mut flames {
        let thrust = flights.get(flame.wearer).map_or(0.0, |f| f.thrust * f.aloft);
        let t = time.elapsed_secs() * 31.0 + flame.phase * 5.0;
        let flicker = 1.0 + 0.09 * t.sin() + 0.06 * (t * 2.3).sin();
        let lit = (thrust * 10.0).clamp(0.001, 1.0);
        at.scale = Vec3::new(lit, flame.length * (0.35 + 0.65 * thrust) * flicker * lit, lit);
    }
}

/// The pack in metres, on a person who stands at the origin and faces +Z.
fn shape() -> Vec<(Mesh, StandardMaterial)> {
    let paint = |r, g, b, metallic, perceptual_roughness| StandardMaterial {
        base_color: Color::srgb(r, g, b),
        metallic,
        perceptual_roughness,
        cull_mode: None,
        ..default()
    };
    let at = |mesh: Mesh, x: f32, y: f32, z: f32| mesh.translated_by(Vec3::new(x, y, z));
    let ring = |radius: f32, thick: f32| {
        Mesh::from(Torus {
            minor_radius: thick,
            major_radius: radius,
        })
    };
    let (mut shell, mut dark, mut metal, mut trim) = (vec![], vec![], vec![], vec![]);
    let z = ENGINE.z;

    // A spine plate against the back, and a housing between the tanks.
    dark.push(at(rounded(Vec3::new(0.13, 0.21, 0.022), 0.02), 0.0, 1.29, -0.135));
    shell.push(at(rounded(Vec3::new(0.07, 0.17, 0.055), 0.03), 0.0, 1.30, -0.2));
    trim.push(at(rounded(Vec3::new(0.012, 0.10, 0.006), 0.005), 0.0, 1.31, -0.256));
    for x in [-ENGINE.x, ENGINE.x] {
        // A tank with a domed top, its bands, and the engine below.
        shell.push(at(
            Capsule3d::new(0.077, 0.25).mesh().longitudes(40).latitudes(20).build(),
            x,
            1.31,
            z,
        ));
        for y in [1.205, 1.415] {
            dark.push(at(ring(0.0765, 0.007), x, y, z));
        }
        trim.push(at(
            Cylinder::new(0.0785, 0.035).mesh().resolution(40).build(),
            x,
            1.375,
            z,
        ));
        metal.push(at(Cylinder::new(0.018, 0.03).mesh().resolution(20).build(), x, 1.52, z));
        dark.push(at(Cylinder::new(0.05, 0.05).mesh().resolution(32).build(), x, 1.115, z));
        // Narrow at the throat, wide at the mouth, and open.
        let bell: Vec<_> = (0..=10)
            .map(|i| i as f32 / 10.0)
            .map(|t| Vec2::new(0.032 + 0.036 * t.powf(0.6), 1.095 - 0.085 * t))
            .collect();
        metal.push(turned(&bell).translated_by(Vec3::new(x, 0.0, z)));
        metal.push(at(ring(0.068, 0.004), x, 1.01, z));
        let s = x.signum();
        // A fuel line from each tank into the housing.
        metal.push(tube(
            &[
                [x, 1.525, z],
                [x * 0.8, 1.56, z],
                [x * 0.35, 1.54, z + 0.01],
                [x * 0.3, 1.46, z + 0.02],
            ]
            .map(Vec3::from),
            Vec2::splat(0.008),
        ));
        // Over the shoulder, down the chest and back under the arm.
        dark.push(tube(
            &[
                [s * 0.085, 1.42, -0.15],
                [s * 0.095, 1.525, -0.10],
                [s * 0.10, 1.555, -0.02],
                [s * 0.10, 1.51, 0.075],
                [s * 0.105, 1.40, 0.135],
                [s * 0.125, 1.28, 0.135],
                [s * 0.17, 1.19, 0.075],
                [s * 0.18, 1.16, -0.02],
                [s * 0.12, 1.16, -0.13],
            ]
            .map(Vec3::from),
            Vec2::new(0.02, 0.005),
        ));
    }
    // A buckle across the chest.
    dark.push(tube(
        &[[-0.11, 1.36, 0.14], [0.0, 1.355, 0.155], [0.11, 1.36, 0.14]].map(Vec3::from),
        Vec2::new(0.012, 0.004),
    ));
    metal.push(at(rounded(Vec3::new(0.024, 0.017, 0.007), 0.005), 0.0, 1.355, 0.158));

    let merged = |parts: Vec<Mesh>| {
        parts
            .into_iter()
            .map(|m| m.with_removed_attribute(Mesh::ATTRIBUTE_UV_0))
            .reduce(|mut whole, part| {
                whole.merge(&part).expect("all have places and normals");
                whole
            })
            .expect("each has parts")
    };
    vec![
        (merged(shell), paint(0.86, 0.87, 0.88, 0.1, 0.32)),
        (merged(dark), paint(0.07, 0.075, 0.085, 0.0, 0.6)),
        (merged(metal), paint(0.55, 0.56, 0.58, 0.95, 0.35)),
        (merged(trim), paint(0.05, 0.42, 0.78, 0.1, 0.35)),
    ]
}

/// A box with round edges: a ball whose eighths are pulled apart. `half` is half its size.
fn rounded(half: Vec3, radius: f32) -> Mesh {
    let mut mesh = Sphere::new(1.0).mesh().uv(32, 16);
    let normals = mesh
        .attribute(Mesh::ATTRIBUTE_NORMAL)
        .and_then(|n| n.as_float3())
        .unwrap()
        .to_vec();
    let points: Vec<_> = normals
        .iter()
        .map(|n| Vec3::from(*n))
        .map(|n| (n * radius + (half - radius) * n.map(|v| if v < -1e-4 { -1.0 } else { 1.0 })).to_array())
        .collect();
    mesh.insert_attribute(Mesh::ATTRIBUTE_POSITION, points);
    mesh
}

/// An outline of (radius, height) turned about the y axis.
fn turned(outline: &[Vec2]) -> Mesh {
    const N: usize = 36;
    grid(outline.len(), N + 1, |i, j| {
        let (sin, cos) = (j as f32 / N as f32 * TAU).sin_cos();
        let p = outline[i];
        let d = outline[(i + 1).min(outline.len() - 1)] - outline[i.saturating_sub(1)];
        let n = Vec2::new(-d.y, d.x).normalize();
        (
            Vec3::new(p.x * cos, p.y, p.x * sin),
            Vec3::new(n.x * cos, n.y, n.x * sin),
        )
    })
}

/// A smooth line through some points, with an oval section: half its width, and half its thickness
/// away from the body.
fn tube(through: &[Vec3], half: Vec2) -> Mesh {
    const STEPS: usize = 8;
    const N: usize = 14;
    let last = through.len() - 1;
    let line: Vec<Vec3> = (0..=last * STEPS)
        .map(|k| {
            let (i, t) = ((k / STEPS).min(last - 1), k as f32 / STEPS as f32);
            let t = t - i as f32;
            let p = |j: isize| through[(i as isize + j).clamp(0, last as isize) as usize];
            let (a, b, c, d) = (p(-1), p(0), p(1), p(2));
            0.5 * (2.0 * b
                + (c - a) * t
                + (2.0 * a - 5.0 * b + 4.0 * c - d) * t * t
                + (3.0 * b - a - 3.0 * c + d) * t * t * t)
        })
        .collect();
    let middle = Vec3::new(0.0, 1.35, 0.0);
    grid(line.len(), N + 1, |i, j| {
        let along = (line[(i + 1).min(line.len() - 1)] - line[i.saturating_sub(1)]).normalize();
        let out = (line[i] - middle)
            .reject_from_normalized(along)
            .normalize_or(along.any_orthonormal_vector());
        let across = along.cross(out);
        let (sin, cos) = (j as f32 / N as f32 * TAU).sin_cos();
        (
            line[i] + across * cos * half.x + out * sin * half.y,
            (across * cos / half.x + out * sin / half.y).normalize(),
        )
    })
}

/// A sheet of `rows` by `columns` points, each with its normal.
fn grid(rows: usize, columns: usize, at: impl Fn(usize, usize) -> (Vec3, Vec3)) -> Mesh {
    let (mut points, mut normals, mut indices) = (vec![], vec![], vec![]);
    for i in 0..rows {
        for j in 0..columns {
            let (p, n) = at(i, j);
            points.push(p.to_array());
            normals.push(n.to_array());
            if i + 1 < rows && j + 1 < columns {
                let a = (i * columns + j) as u32;
                let b = a + columns as u32;
                indices.extend([a, b, a + 1, a + 1, b, b + 1]);
            }
        }
    }
    Mesh::new(bevy::mesh::PrimitiveTopology::TriangleList, default())
        .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, points)
        .with_inserted_attribute(Mesh::ATTRIBUTE_NORMAL, normals)
        .with_inserted_indices(bevy::mesh::Indices::U32(indices))
}
