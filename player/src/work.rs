//! Heavy loading work: bytes in, something plain out. The native player does it on the thread that
//! loads. A page draws on its only thread, so there the work goes to workers (web/workers.js), each
//! running this same program.

use serde::{Serialize, de::DeserializeOwned};

use crate::release::Error;

pub trait Job {
    /// What a worker is told to do.
    #[cfg_attr(not(target_arch = "wasm32"), expect(dead_code))]
    const NAME: &str;
    type Made: Serialize + DeserializeOwned;
    fn run(bytes: &[u8]) -> Result<Self::Made, Error>;
}

#[cfg(not(target_arch = "wasm32"))]
pub async fn run<J: Job>(bytes: Vec<u8>) -> Result<J::Made, Error> {
    J::run(&bytes)
}

#[cfg(target_arch = "wasm32")]
pub use browser::run;

#[cfg(target_arch = "wasm32")]
pub mod browser {
    use js_sys::Uint8Array;
    use wasm_bindgen::prelude::*;

    use super::{Error, Job};

    #[wasm_bindgen(module = "/web/workers.js")]
    extern "C" {
        #[wasm_bindgen(catch)]
        async fn away(program: JsValue, job: &str, bytes: Uint8Array, fingers: bool) -> Result<JsValue, JsValue>;
    }

    /// Takes the program's memory in one piece, before anything is in it. Where Safari has to grow it,
    /// it copies all of it to a new place and for a moment holds both: on an iPhone that was too much.
    /// What is not used of it costs nothing.
    pub fn claim_memory() {
        const ROOM: usize = 448 << 20;
        drop(std::hint::black_box(Vec::<u8>::with_capacity(ROOM)));
    }

    fn said(e: JsValue) -> String {
        e.as_string().unwrap_or_else(|| format!("{e:?}"))
    }

    pub async fn run<J: Job>(bytes: Vec<u8>) -> Result<J::Made, Error> {
        let bytes = Uint8Array::from(&bytes[..]);
        let made = away(wasm_bindgen::module(), J::NAME, bytes, crate::touch::fingers())
            .await
            .map_err(said)?;
        // It waits outside the program's own memory, which never shrinks again.
        let _work = crate::pace::turn().await;
        let theirs = Uint8Array::from(made);
        let made = theirs.to_vec();
        // Free it now. A browser is in no hurry to: while the world loaded, hundreds of megabytes that had
        // long been read were waiting for it.
        theirs.buffer().transfer_with_length(0).map_err(said)?;
        Ok(postcard::from_bytes(&made)?)
    }

    /// What a worker calls.
    #[wasm_bindgen]
    pub fn work(job: &str, bytes: &[u8], fingers: bool) -> Result<Vec<u8>, String> {
        crate::touch::FINGERS.get_or_init(|| fingers);
        fn made<J: Job>(bytes: &[u8]) -> Result<Vec<u8>, String> {
            postcard::to_stdvec(&J::run(bytes).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
        }
        match job {
            crate::tile::Unpack::NAME => made::<crate::tile::Unpack>(bytes),
            crate::mips::Prepare::NAME => made::<crate::mips::Prepare>(bytes),
            crate::mips::Sheet::NAME => made::<crate::mips::Sheet>(bytes),
            crate::mips::Picture::NAME => made::<crate::mips::Picture>(bytes),
            crate::water::Moments::NAME => made::<crate::water::Moments>(bytes),
            _ => Err(format!("no worker does {job:?}")),
        }
    }
}

/// Numbers as one run of bytes. Left to itself serde takes them one by one.
pub mod plain {
    use bytemuck::{AnyBitPattern, NoUninit};
    use serde::{Deserializer, Serializer, de};
    use std::{fmt, marker::PhantomData};

    pub fn serialize<T: NoUninit, S: Serializer>(numbers: &[T], to: S) -> Result<S::Ok, S::Error> {
        to.serialize_bytes(bytemuck::cast_slice(numbers))
    }

    pub fn deserialize<'de, T: AnyBitPattern + NoUninit, D: Deserializer<'de>>(from: D) -> Result<Vec<T>, D::Error> {
        struct Numbers<T>(PhantomData<T>);
        impl<T: AnyBitPattern + NoUninit> de::Visitor<'_> for Numbers<T> {
            type Value = Vec<T>;

            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("bytes")
            }

            fn visit_bytes<E: de::Error>(self, bytes: &[u8]) -> Result<Vec<T>, E> {
                if bytes.len() % size_of::<T>() != 0 {
                    return Err(E::invalid_length(bytes.len(), &self));
                }
                Ok(bytemuck::pod_collect_to_vec(bytes))
            }
        }
        from.deserialize_bytes(Numbers(PhantomData))
    }
}
