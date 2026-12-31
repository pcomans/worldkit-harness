# Bevy: what we build on, and our fork

The [player](../player/README.md) is built on a Bevy release, with six of its
crates taken from our fork. This page says how that fits together, what has
to stay true, and what we have already found out. Checked on 2026-12-31 with
Bevy 0.20.1.

## How it fits together

[`player/Cargo.toml`](../player/Cargo.toml) takes Bevy from crates.io. Its
`[patch.crates-io]` section replaces `bevy_pbr`, `bevy_asset`, `bevy_render`,
`bevy_mesh`, `bevy_camera` and `bevy_light` with those of [pcomans/bevy](https://github.com/pcomans/bevy), at an exact commit. The
comment above each patch says what it is for.

| Crate | Fix | Whose | Until |
|---|---|---|---|
| `bevy_camera` | Visibility masks use entity slots and check generations. Native range tests run in parallel. | ours | Bevy supports equivalent range checks |
| `bevy_mesh` | Desktop web groups pass interleaved vertices directly to the renderer through `Mesh::packed_pbr_stream` | ours | replace the constructor in [clusters.rs](../player/src/clusters.rs) and verify the vertex layout, bounds and partial writes |
| `bevy_render` | Look up indexed mesh ranges together and share resource references during a render pass | ours | review with the matching PBR draw commands |
| `bevy_pbr` | Reuse queued mesh IDs, avoid redundant built-in shader variants and skip unused material bindings in eligible opaque shadow passes | ours | recheck shader inputs and alpha-tested shadows on upgrade |
| `bevy_pbr` | The buffers of the lights are reused, not made anew for every frame | Bevy's, [bevyengine/bevy#25869](https://github.com/bevyengine/bevy/pull/25869), merged after 0.20 was split off | a release has it |
| `bevy_pbr` | Surfaces near the end of the built world fade into the horizon, in the pass that draws the sky (`AtmosphereEdge`). [`haze.rs`](../player/src/haze.rs) says where the world ends | ours; Bevy's `main` does not have it | Bevy has a way to do this from outside |
| `bevy_render` | No 4 MB of books for every block of meshes | ours; Bevy's `main` does not have it | Bevy changes that code itself |
| `bevy_render` | A graphics device is asked for its limits once, not at every draw. In a browser each time is some thirty calls into JavaScript: 12 % more frames per second in dense streets | ours; Bevy's `main` does not have it (2026-12-29) | Bevy stops asking at every draw |
| `bevy_asset`, `bevy_render`, `bevy_mesh` | Changed assets, visible ranges and packed vertices are looked up and copied with less work | ours | Bevy changes that code itself |
| `bevy_mesh` | A mesh with packed positions keeps the box they are fractions of when it goes to the graphics card. Without it nothing packed is drawn | ours; Bevy's `main` does not have it | Bevy mends it |
| `bevy_light`, `bevy_pbr` | The air's haze scatters light, and lies as low as on Earth. In 0.20.1 it mostly swallows the light, because two numbers are swapped | Bevy's, [bevyengine/bevy#26143](https://github.com/bevyengine/bevy/pull/26143), merged after 0.20 was split off | a release has it |
| `bevy_pbr` | The sky and the sun's disc stay within what a 16-bit texture holds. An iPhone stores brighter light as infinity: its world turned black, and the sun was a black dot. Macs store the largest number by themselves | ours; Bevy's `main` does not have it (2026-12-30) | Bevy limits it |

`wesl`, which Bevy uses to put shaders together, is patched there too,
straight from its own repository.

So is `wgpu`, through which Bevy draws, from branch `worldkit-30.0.2` of
[pcomans/wgpu](https://github.com/pcomans/wgpu/tree/worldkit-30.0.2): the
release with a fix that frees dropped buffers and textures in browsers at
once. It is [gfx-rs/wgpu#11527](https://github.com/gfx-rs/wgpu/pull/11527)
with our addition, [gfx-rs/wgpu#11576](https://github.com/gfx-rs/wgpu/pull/11576).
It also binds a texture itself in place of a view of all of it, because of
[a leak in Safari](SAFARI.md#the-graphics-process-fills-by-itself); that part is
not offered to wgpu yet. The code is for browsers only. The patch goes with
the first `wgpu` that has the first two and that Bevy asks for, once no Safari
in use needs the third. As in the Bevy fork, the branch takes the other
`wgpu` crates from crates.io.

The fork has:

- **`main`**: Bevy's `main`, exactly. Nothing of ours is on it, so it can
  always be fast-forwarded.
- **A branch for each Bevy release we use**, starting at the release's tag,
  with our commits on top. For 0.20.1 the player's pin is the tip of `perf/worldkit-web-013f`. GitHub shows
  it hundreds of commits behind `main`. That is normal: Bevy releases from a
  side branch while `main` moves on. Our whole difference is what it has
  [on top of the tag](https://github.com/bevyengine/bevy/compare/v0.20.1...pcomans:perf/worldkit-web-013f).
  (`0.20.1-reuse-cluster-buffers` is an earlier pin, contained in it.)

We follow releases, not Bevy's `main`: `bevy_rapier3d` is made for a
release, and our shaders import from inside `bevy_pbr`.

## What gets built

Every build reads the same `Cargo.toml` and `Cargo.lock`, so each has the
same Bevy and the same fixes. Nobody has to check out the fork to build.

| Build | Made by | Profile |
|---|---|---|
| Native, for play, shots and films | `cargo run --release` in `player/` | `release` |
| Browser | [`web/build.sh`](../player/web/build.sh) | `web`: small rather than fast, because an iPhone counts the program's size several times over ([SAFARI.md](SAFARI.md)) |
| Mac app | [`mac-app.sh`](../player/mac-app.sh), here and in the release workflow | `release` |

A change to `Cargo.toml` or `Cargo.lock` goes into the Mac app. Once main is
mirrored to the public repository, a new app is released and people have to
download it ([PUBLISHING.md](PUBLISHING.md#launch-and-distribute-the-player)).
The browser version changes only when someone
[deploys it](../.claude/skills/player-release/SKILL.md).

## What has to stay true

- **A commit that a player pins stays on a branch of the fork.** Builds
  fetch it from there, those of older checkouts too. Add commits and move the
  pin; do not rewrite or delete the branch.
- **A crate we replace takes the other Bevy crates from crates.io**, not by
  `path` as Bevy's repository does. With paths, the player gets a second
  `bevy_ecs`, whose types do not match the first. This is what the changes to
  the patched `Cargo.toml` files in the fork are for.
- **The fork's version is the one Bevy asks for.** Otherwise Cargo uses the
  crate from crates.io and only warns: `patch … was not used in the crate
  graph`. The player still builds, without our fixes. In `player/`,
  `cargo tree -i bevy_render --depth 1` shows where the crate comes from. The
  same goes for `wesl`.
- **Nothing goes from us to Bevy**, neither pull requests nor comments (the
  owner, 2026-12-24). Bevy's [AI policy](https://bevy.org/learn/contribute/policies/ai/)
  accepts no commits or prose written by AI. Taking Bevy's own fixes from its
  `main` before they are released is fine, and better than writing our own.

## Good to know

- **Trying a change to the engine** needs no push. From `player/`, with a
  checkout of the fork:

  ```sh
  cargo run --release --config "patch.crates-io.bevy_render.path='/full/path/to/bevy/crates/bevy_render'" -- --world "$OUT"
  ```

  This rewrites `Cargo.lock`, which should not be committed that way.
- **Test in the player, not in the fork.** There, `bevy_pbr` is built with the
  `bevy_render` from crates.io, so it does not see our changes to it.
- **`gh repo sync --force` did not reset the fork's `main`** when it had a
  commit of ours, although its help promises that. It made a merge (seen
  2026-12-25). Setting the branch to Bevy's commit through the GitHub API
  worked.

## When Bevy releases

The new release gets its own branch in the fork, with only the fixes it still
lacks. These are tied to the version of Bevy:

- `bevy` itself, named twice in `player/Cargo.toml`, `bevy_rapier3d` with
  `rapier3d`, and `wgpu-types`;
- the `wgpu` patch: Bevy's new version of `wgpu` either has both fixes, or
  needs a branch of its own in the fork;
- the `wesl` patch: it can go once Bevy asks for a `wesl` release that has the
  fix;
- our shaders, `player/src/*.wesl`;
- the workaround for Safari in
  [`player/web/index.html`](../player/web/index.html), until
  [bevyengine/bevy#26780](https://github.com/bevyengine/bevy/pull/26780) is in
  the release.

Both forks also carry browser memory fixes. Passing the player tests alone
cannot establish browser memory use. [SAFARI.md](SAFARI.md) has the figures to
compare with and how they were measured.
