/** Each tile's size compressed (stats.json, brotli_bytes), measured on the
 * workers once nothing changes the tiles any more. */
export async function measureTiles({ workers, writer: { statsRows, worldTiles } }) {
  await workers.inOrder(worldTiles.length, (k) => ({ name: `tile ${statsRows[k].name}`, task: "compressedSize", data: { glb: worldTiles[k].glb } }), (k, bytes) => {
    statsRows[k].brotli_bytes = bytes;
  });
}
