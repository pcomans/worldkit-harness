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
mod browser {
    use js_sys::Uint8Array;
    use wasm_bindgen::prelude::*;

    use super::{Error, Job};

    #[wasm_bindgen(module = "/web/workers.js")]
    extern "C" {
        #[wasm_bindgen(catch)]
        async fn away(program: JsValue, job: &str, bytes: Uint8Array) -> Result<JsValue, JsValue>;
    }

    pub async fn run<J: Job>(bytes: Vec<u8>) -> Result<J::Made, Error> {
        let bytes = Uint8Array::from(&bytes[..]);
        let made = away(wasm_bindgen::module(), J::NAME, bytes)
            .await
            .map_err(|e| e.as_string().unwrap_or_else(|| format!("{e:?}")))?;
        let made = Uint8Array::from(made).to_vec();
        let _work = crate::pace::turn().await;
        Ok(postcard::from_bytes(&made)?)
    }

    /// What a worker calls.
    #[wasm_bindgen]
    pub fn work(job: &str, bytes: &[u8]) -> Result<Vec<u8>, String> {
        fn made<J: Job>(bytes: &[u8]) -> Result<Vec<u8>, String> {
            postcard::to_stdvec(&J::run(bytes).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
        }
        match job {
            crate::tile::Unpack::NAME => made::<crate::tile::Unpack>(bytes),
            crate::texture::Roughness::NAME => made::<crate::texture::Roughness>(bytes),
            crate::mips::Prepare::NAME => made::<crate::mips::Prepare>(bytes),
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
