import * as T from "three/webgpu";

// Layer zero includes actors and single-part tiles seen by both cameras.
export const surfacesLayer = 1;
export const shadowsLayer = 2;
const shadowMaterial = new T.MeshBasicMaterial({ side: T.DoubleSide });

export function tileShadow({ position, index }) {
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.BufferAttribute(position, 3));
  geometry.setIndex(new T.BufferAttribute(index, 1));
  const mesh = new T.Mesh(geometry, shadowMaterial);
  mesh.layers.set(shadowsLayer);
  mesh.castShadow = true;
  return mesh;
}

export function disposeTile(scene, group, releaseMaterial) {
  scene.remove(group);
  for (const mesh of group.children) {
    mesh.geometry.dispose();
    // Three keeps render objects until the mesh or material is disposed.
    // Neighboring tiles can keep the same material alive indefinitely.
    mesh.dispose();
    if (mesh.material !== shadowMaterial) releaseMaterial(mesh.material);
  }
}
