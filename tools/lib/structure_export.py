"""Export evaluated Blender surfaces as one indexed, Y-up GLB per draw range."""

import hashlib
import json
import struct
import subprocess
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

import bpy
import numpy as np

from model_budget import check_model


@dataclass(frozen=True)
class Finish:
    """A tintable JPEG with optional linear-space PNG detail maps."""
    tile_m: float
    colour: bytes
    normal: bytes | None = None
    metallic_roughness: bytes | None = None


def srgb(v):
    return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4


def swatch_textures(names, swatches):
    """Each swatch's repeat in metres and a small picture of its colour. Frames and glass are plain."""
    textures = {}
    for name in sorted(names):
        path = swatches / name
        if name.startswith(("frame.", "glass.")):
            continue
        tile = json.loads((path / "texture.json").read_text())["tile_m"]
        command = ["magick", str(path / "basecolor.png"), "-resize", "256x256", "-strip"]
        textures[name] = (
            tile,
            subprocess.check_output([*command, "-quality", "88", "jpeg:-"]),
        )
    return textures


def geometry(objects, move=(0, 0, 0)):
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    batches = defaultdict(list)
    for raw in objects:
        obj = raw.evaluated_get(deps)
        mesh = obj.to_mesh()
        try:
            if not mesh.materials or not all(mesh.materials):
                raise ValueError(f"{obj.name}: a surface without a material")
            mesh.calc_loop_triangles()
            slots = np.empty(len(mesh.loop_triangles), dtype=np.int32)
            mesh.loop_triangles.foreach_get("material_index", slots)
            indices = np.empty(3 * len(mesh.loop_triangles), dtype=np.int32)
            mesh.loop_triangles.foreach_get("loops", indices)
            ids = np.empty(len(mesh.loops), dtype=np.int32)
            mesh.loops.foreach_get("vertex_index", ids)
            points = np.empty(len(mesh.vertices) * 3, dtype=np.float32)
            mesh.vertices.foreach_get("co", points)
            normals = np.empty(len(mesh.loops) * 3, dtype=np.float32)
            mesh.corner_normals.foreach_get("vector", normals)
            transform = np.asarray(obj.matrix_world)
            basis = transform[:3, :3]
            if np.linalg.det(basis) < 0:
                indices = indices.reshape(-1, 3)[:, ::-1].ravel()
            xyz = points.reshape(-1, 3)[ids] @ basis.T + transform[:3, 3] + np.asarray(move)
            n = normals.reshape(-1, 3) @ np.linalg.inv(basis)
            n /= np.linalg.norm(n, axis=1)[:, None]
            # Repeat swatches in metres on the dominant plane of each face.
            axis = np.abs(n).argmax(axis=1)
            uv = np.column_stack(
                (
                    np.where(axis == 0, xyz[:, 1], xyz[:, 0]),
                    -np.where(axis == 2, xyz[:, 1], xyz[:, 2]),
                )
            )

            def y_up(a):
                return np.column_stack((a[:, 0], a[:, 2], -a[:, 1]))

            columns = [y_up(xyz), y_up(n), uv]
            # Optional linear point colours let an instanced mesh share
            # one surface across differently painted opaque details.
            paint = mesh.color_attributes.get("COLOR_0")
            if paint is not None:
                if paint.domain != "POINT" or paint.data_type != "FLOAT_COLOR":
                    raise ValueError(f"{obj.name}: COLOR_0 must be a float point colour")
                colors = np.empty((len(mesh.vertices), 4), dtype=np.float32)
                paint.data.foreach_get("color", colors.ravel())
                if not ((colors >= 0).all() and (colors <= 1).all() and (colors[:, 3] == 1).all()):
                    raise ValueError(f"{obj.name}: COLOR_0 expects opaque colours in [0, 1]")
                columns.append(colors[ids, :3])
            rows = np.column_stack(columns)[indices].astype("<f4")
            if not len(rows) or not np.isfinite(rows).all():
                raise ValueError(f"{obj.name}: invalid geometry")
            for slot in np.unique(slots):
                batches[mesh.materials[slot]].append(rows[np.repeat(slots == slot, 3)])
        finally:
            obj.to_mesh_clear()
    return batches


def surface_values(values, bits):
    """Snap shading attributes to a binary grid before lossless mesh packing."""
    if bits is None:
        return values
    if type(bits) is not int or not 1 <= bits <= 23:
        raise ValueError("surface_bits must be a number of fractional bits from 1 to 23")
    return np.ldexp(np.rint(np.ldexp(values, bits)), -bits)


def write_glb(path, objects, textures, move=(0, 0, 0), palette=None, *, surface_bits=None):
    data = bytearray()
    views, accessors, primitives, materials, images = [], [], [], [], []
    gltf = {
        "asset": {"version": "2.0"},
        "scenes": [{"nodes": [0]}],
        "scene": 0,
        "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": primitives}],
        "materials": materials,
        "bufferViews": views,
        "accessors": accessors,
    }

    def view(payload):
        views.append({"buffer": 0, "byteOffset": len(data), "byteLength": len(payload)})
        data.extend(payload)
        data.extend(bytes(-len(data) % 4))
        return len(views) - 1

    def accessor(array, semantic, bounds=False):
        a = {
            "bufferView": view(array.tobytes()),
            "type": semantic,
            "count": len(array),
            "componentType": 5125 if semantic == "SCALAR" else 5126,
        }
        if bounds:
            a.update(min=array.min(axis=0).tolist(), max=array.max(axis=0).tolist())
        accessors.append(a)
        return len(accessors) - 1

    image_ids = {}

    def texture(payload, mime="image/png"):
        if payload not in image_ids:
            image_ids[payload] = len(images)
            images.append({"bufferView": view(payload), "mimeType": mime})
        return {"index": image_ids[payload]}

    triangles = 0
    for mat, parts in geometry(objects, move).items():
        if len({a.shape[1] for a in parts}) != 1:
            raise ValueError(f"{mat.name}: inconsistent COLOR_0 on a shared material")
        rows = np.concatenate(parts)
        triangles += len(rows) // 3
        rows, index = np.unique(rows, axis=0, return_inverse=True)
        attributes = {
            "POSITION": accessor(rows[:, :3], "VEC3", True),
            "NORMAL": accessor(surface_values(rows[:, 3:6], surface_bits), "VEC3"),
        }
        if rows.shape[1] == 11:
            attributes["COLOR_0"] = accessor(rows[:, 8:], "VEC3")
        rgba = list(mat.diffuse_color)
        roughness, metallic = mat.roughness, mat.metallic
        if palette is not None:
            # The palette says what a swatch looks like, not the study's preview of it.
            swatch = palette[mat.name]
            rgba = [srgb(v / 255) for v in bytes.fromhex(swatch["colour"][1:])]
            rgba.append(0.35 if mat.name == "glass.6" else 1)
            roughness, metallic = swatch["roughness"], swatch["metallic"]
        pbr = {
            "baseColorFactor": rgba,
            "roughnessFactor": roughness,
            "metallicFactor": metallic,
        }
        material = {"name": mat.name, "pbrMetallicRoughness": pbr}
        if "emissiveFactor" in mat:
            emission = list(mat["emissiveFactor"])
            if len(emission) != 3 or not all(0 <= channel <= 1 for channel in emission):
                raise ValueError(f"{mat.name}: invalid emissive factor")
            material["emissiveFactor"] = emission
        if mat.name in textures:
            finish = textures[mat.name]
            if isinstance(finish, Finish):
                tile, image = finish.tile_m, finish.colour
                if finish.normal:
                    material["normalTexture"] = texture(finish.normal)
                if finish.metallic_roughness:
                    pbr["metallicRoughnessTexture"] = texture(finish.metallic_roughness)
            else:
                tile, image = finish
                pbr["baseColorFactor"] = [1, 1, 1, rgba[3]]
            attributes["TEXCOORD_0"] = accessor(
                surface_values((rows[:, 6:8] / tile).astype("<f4"), surface_bits), "VEC2"
            )
            pbr["baseColorTexture"] = texture(image, "image/jpeg")
        if rgba[3] < 0.99:
            material.update(alphaMode="BLEND", doubleSided=True)
        primitives.append(
            {
                "attributes": attributes,
                "indices": accessor(index.ravel().astype("<u4"), "SCALAR"),
                "material": len(materials),
            }
        )
        materials.append(material)
    if not triangles:
        raise ValueError("Empty model")
    if images:
        gltf.update(images=images, textures=[{"source": i} for i in range(len(images))])
    gltf["buffers"] = [{"byteLength": len(data)}]
    meta = json.dumps(gltf, separators=(",", ":"), allow_nan=False).encode()
    meta += b" " * (-len(meta) % 4)
    glb = (
        struct.pack(
            "<4sIII4s", b"glTF", 2, 28 + len(meta) + len(data), len(meta), b"JSON"
        )
        + meta
        + struct.pack("<I4s", len(data), b"BIN\0")
        + data
    )
    glb = subprocess.check_output(["node", str(Path(__file__).with_name("pack-structure.mjs"))], input=glb)
    print(path.name, json.dumps(check_model(path.name, glb)), flush=True)
    path.write_bytes(glb)
    return {
        "file": path.name,
        "bytes": len(glb),
        "sha256": hashlib.sha256(glb).hexdigest(),
        "triangles": triangles,
    }


def export(directory, name, levels, reaches, collision, textures, config):
    directory = Path(directory)
    directory.mkdir(exist_ok=True, parents=True)
    variants = []
    for i, (objects, reach) in enumerate(zip(levels, reaches, strict=True)):
        info = write_glb(
            directory / f"{name}-{i}.glb",
            objects,
            textures if i < 2 else {},
        )
        variants.append(dict(until_m=reach, **info))
    return {"name": name, "config": config, "lods": variants, "collision": collision}
