//! Stream a single frame at a time. Never expose an incomplete take at the requested path.
use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
};

pub struct Encoder {
    child: Child,
    partial: PathBuf,
    output: PathBuf,
}

impl Encoder {
    pub fn start(path: &Path, width: u32, height: u32, fps: u32) -> io::Result<Self> {
        let output = std::path::absolute(path)?;
        if output.try_exists()? {
            return Err(io::Error::new(
                io::ErrorKind::AlreadyExists,
                format!("{} already exists", output.display()),
            ));
        }
        let partial = output.with_extension(format!("{}.part", std::process::id()));
        fs::File::create_new(&partial)?;
        let child = Command::new("ffmpeg")
            .args([
                "-nostdin",
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "rawvideo",
                "-pixel_format",
                "rgba",
                "-video_size",
            ])
            .arg(format!("{width}x{height}"))
            .arg("-framerate")
            .arg(fps.to_string())
            .args([
                "-i",
                "pipe:0",
                "-an",
                "-c:v",
                "libx264",
                "-crf",
                "17",
                "-pix_fmt",
                "yuv420p",
                "-movflags",
                "+faststart",
                "-f",
                "mp4",
                "-y",
            ])
            .arg(&partial)
            .stdin(Stdio::piped())
            .spawn()
            .inspect_err(|_| {
                let _ = fs::remove_file(&partial);
            })?;
        Ok(Self { child, partial, output })
    }

    pub fn write(&mut self, rgba: &[u8]) -> io::Result<()> {
        self.child.stdin.as_mut().unwrap().write_all(rgba)
    }

    pub fn finish(&mut self) -> io::Result<()> {
        // wait closes stdin first, letting FFmpeg flush delayed frames and the MP4 index.
        let status = self.child.wait()?;
        if !status.success() {
            return Err(io::Error::other(format!("ffmpeg exited with {status}")));
        }
        // A file created by someone else during the render must survive.
        fs::hard_link(&self.partial, &self.output)?;
        fs::remove_file(&self.partial)
    }
}

impl Drop for Encoder {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = fs::remove_file(&self.partial);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires FFmpeg with libx264"]
    fn only_publish_complete_movies() {
        let output = std::env::temp_dir().join(format!("film-test-{}.mp4", std::process::id()));
        let mut encoder = Encoder::start(&output, 32, 16, 60).unwrap();
        encoder.write(&[255; 32 * 16 * 4]).unwrap();
        drop(encoder);
        assert!(!output.exists());
        let mut encoder = Encoder::start(&output, 32, 16, 60).unwrap();
        for shade in [0, 160, 255] {
            encoder.write(&[shade; 32 * 16 * 4]).unwrap();
        }
        encoder.finish().unwrap();
        assert!(Encoder::start(&output, 32, 16, 60).is_err());
        let decoded = Command::new("ffmpeg")
            .args(["-v", "error", "-i"])
            .arg(&output)
            .args(["-f", "rawvideo", "-pix_fmt", "rgba", "-"])
            .output()
            .unwrap();
        assert!(decoded.status.success());
        assert_eq!(decoded.stdout.len(), 3 * 32 * 16 * 4);
        assert_eq!(decoded.stdout[0], 0);
        assert!(decoded.stdout[2 * 32 * 16 * 4] > 250);
        fs::remove_file(output).unwrap();
    }
}
