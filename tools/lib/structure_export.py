"""Export evaluated Blender surfaces as one indexed, Y-up GLB per draw range."""

import hashlib
import json
import struct
from collections import defaultdict
from pathlib import Path

import bpy
import numpy as np


def geometry(objects):
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    batches = defaultdict(list)
    for raw in objects:
        obj = raw.evaluated_get(deps)
        mesh = obj.to_mesh()
        try:
            if len(mesh.materials) != 1 or not mesh.materials[0]:
                raise ValueError(f"{obj.name}: expected one material")
            mesh.calc_loop_triangles()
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
            xyz = points.reshape(-1, 3)[ids] @ basis.T + transform[:3, 3]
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

            rows = np.column_stack((y_up(xyz), y_up(n), uv))[indices].astype("<f4")
            if not len(rows) or not np.isfinite(rows).all():
                raise ValueError(f"{obj.name}: invalid geometry")
            batches[mesh.materials[0]].append(rows)
        finally:
            obj.to_mesh_clear()
    return batches


def write_glb(path, objects, textures):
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

    triangles = 0
    for mat, parts in geometry(objects).items():
        rows = np.concatenate(parts)
        triangles += len(rows) // 3
        rows, index = np.unique(rows, axis=0, return_inverse=True)
        attributes = {
            "POSITION": accessor(rows[:, :3], "VEC3", True),
            "NORMAL": accessor(rows[:, 3:6], "VEC3"),
        }
        rgba = list(mat.diffuse_color)
        pbr = {
            "baseColorFactor": rgba,
            "roughnessFactor": mat.roughness,
            "metallicFactor": mat.metallic,
        }
        if mat.name in textures:
            tile, image = textures[mat.name]
            attributes["TEXCOORD_0"] = accessor(
                (rows[:, 6:] / tile).astype("<f4"), "VEC2"
            )
            pbr.update(
                baseColorTexture={"index": len(images)},
                baseColorFactor=[1, 1, 1, rgba[3]],
            )
            images.append({"bufferView": view(image), "mimeType": "image/jpeg"})
        material = {"name": mat.name, "pbrMetallicRoughness": pbr}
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
            directory / f"{name}-{i}.glb", objects, textures if i < 2 else {}
        )
        print(name, i, info["triangles"], info["bytes"], flush=True)
        variants.append(dict(until_m=reach, **info))
    return {"name": name, "config": config, "lods": variants, "collision": collision}
