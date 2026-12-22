// Opaque lit materials of the world (WorldLoader.tile_material): what a
// StandardMaterial3D with these settings draws (albedo, roughness, metallic 0,
// specular 0.5, Burley diffuse, Schlick-GGX specular, back faces culled; the
// vertex colour as albedo, converted from sRGB, where `vertex_colour` is on:
// the hand-made pieces), its vertex placed by its tile (tile.gdshaderinc). Godot 4.7's generated StandardMaterial3D code does the
// same arithmetic for these settings (its textures unset: white). Where
// `vertex_colour` is on, a vertex may also carry its surface's roughness and
// metallic (CUSTOM0's red and green, a tile's surface bytes: 0 the material's
// own, else (byte - 1) / 254; docs/CHUNK_FORMAT.md, Tiles, Roughness and
// metallic): the same code natively and on the web.
//
// Where `textured` is on (a swatch's texture set: docs/LOOKS.md, Textures),
// the albedo, normal and roughness come from its maps, mapped face-aligned
// in the tile's own metres with no UVs: on a wall (|normal.y| < 0.7071) u
// runs along the face to the right seen from outside, v down the height
// (the image's top up); on a roof or floor u east and v south. One tile of
// the maps covers tile_m metres. The roughness is the map's as it is
// (white rough), never times a factor; metallic 0 (every textured swatch's).
shader_type spatial;
render_mode skip_vertex_transform, blend_mix, depth_draw_opaque, cull_back, diffuse_burley, specular_schlick_ggx;

#include "res://shaders/tile_surface.gdshaderinc"
