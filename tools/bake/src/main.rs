//! Makes the textures the graphics card reads from a material's pictures. Reads what to make from standard
//! input: `[{"kind": "basecolor|normal|roughness", "png": …, "ktx2": …}, …]`, and writes each `ktx2`.

mod texture;

fn main() -> Result<(), String> {
    let jobs: Vec<_> = serde_json::from_reader(std::io::stdin().lock()).map_err(|e| format!("the request: {e}"))?;
    texture::all(&jobs)
}
