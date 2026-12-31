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

pub async fn run<J: Job>(bytes: Vec<u8>) -> Result<J::Made, Error> {
    submit::<J>(bytes, false).await
}

#[cfg(not(target_arch = "wasm32"))]
pub async fn submit<J: Job>(bytes: Vec<u8>, _first: bool) -> Result<J::Made, Error> {
    J::run(&bytes)
}

#[cfg(target_arch = "wasm32")]
pub use browser::submit;

#[cfg(target_arch = "wasm32")]
pub mod browser {
    use js_sys::{Array, Uint8Array};
    use serde::de::DeserializeOwned;
    use wasm_bindgen::prelude::*;

    use super::{Error, Job};

    #[wasm_bindgen(module = "/web/workers.js")]
    extern "C" {
        #[wasm_bindgen(catch)]
        async fn away(
            program: JsValue,
            job: &str,
            bytes: Uint8Array,
            fingers: bool,
            ticket: &JsValue,
            first: bool,
        ) -> Result<JsValue, JsValue>;
        fn release(ticket: &JsValue);
    }

    // Also runs when an asset load is cancelled while waiting for a worker or the next frame.
    struct Ticket(JsValue);
    impl Drop for Ticket {
        fn drop(&mut self) {
            release(&self.0);
        }
    }

    /// Takes the program's memory in one piece, before anything is in it. Where Safari has to grow it,
    /// it copies all of it to a new place and for a moment holds both: on an iPhone that was too much.
    /// What is not used of it costs nothing.
    pub fn claim_memory() {
        const ROOM: usize = 896 << 20;
        drop(std::hint::black_box(Vec::<u8>::with_capacity(ROOM)));
        crate::memory::heap::begin();
    }

    fn said(e: JsValue) -> String {
        e.as_string().unwrap_or_else(|| format!("{e:?}"))
    }

    /// Reads what a worker made, and frees each piece once it is read. A browser is in no hurry to: while
    /// the world loaded, hundreds of megabytes that had long been read were waiting for it.
    fn received<T: DeserializeOwned>(pieces: Array) -> Result<T, Error> {
        let mut pieces = pieces.into_iter();
        super::read(move || {
            let theirs = Uint8Array::from(pieces.next()?);
            let ours = theirs.to_vec();
            theirs
                .buffer()
                .transfer_with_length(0)
                .expect("a piece that came over is ours to free");
            Some(ours)
        })
    }

    pub async fn submit<J: Job>(bytes: Vec<u8>, first: bool) -> Result<J::Made, Error> {
        let input = Uint8Array::from(&bytes[..]);
        drop(bytes);
        let ticket = Ticket(js_sys::Object::new().into());
        let made = away(
            wasm_bindgen::module(),
            J::NAME,
            input,
            crate::touch::fingers(),
            &ticket.0,
            first,
        )
        .await
        .map_err(said)?;
        // It waits outside the program's own memory, which never shrinks again.
        let _work = crate::pace::turn().await;
        received(made.into())
    }

    /// What a worker calls.
    #[wasm_bindgen]
    pub fn work(job: &str, bytes: &[u8], fingers: bool) -> Result<Array, String> {
        crate::touch::FINGERS.get_or_init(|| fingers);
        fn made<J: Job>(bytes: &[u8]) -> Result<Array, String> {
            let made = J::run(bytes).map_err(|e| e.to_string())?;
            let pieces = Array::new();
            super::write(&made, |piece| {
                pieces.push(&Uint8Array::from(piece));
            })
            .map_err(|e| e.to_string())?;
            Ok(pieces)
        }
        match job {
            crate::facade::shell::Assemble::NAME => made::<crate::facade::shell::Assemble>(bytes),
            crate::tile::Unpack::<true>::NAME => made::<crate::tile::Unpack<true>>(bytes),
            crate::tile::Unpack::<false>::NAME => made::<crate::tile::Unpack<false>>(bytes),
            crate::mips::Prepare::NAME => made::<crate::mips::Prepare>(bytes),
            crate::mips::Sheet::NAME => made::<crate::mips::Sheet>(bytes),
            crate::mips::StreetMap::NAME => made::<crate::mips::StreetMap>(bytes),
            crate::mips::Picture::NAME => made::<crate::mips::Picture>(bytes),
            crate::water::Moments::NAME => made::<crate::water::Moments>(bytes),
            _ => Err(format!("no worker does {job:?}")),
        }
    }
}

/// Neither side ever holds the whole of what goes over a second time: one tile can come to a hundred
/// megabytes, and a program keeps for good the most it ever held.
#[cfg(any(test, target_arch = "wasm32"))]
const PIECE: usize = 1 << 20;

/// Hands over `made` in pieces.
#[cfg(any(test, target_arch = "wasm32"))]
fn write(made: &impl Serialize, send: impl FnMut(&[u8])) -> postcard::Result<()> {
    struct Pieces<F>(Vec<u8>, F);
    impl<F: FnMut(&[u8])> postcard::ser_flavors::Flavor for Pieces<F> {
        type Output = ();

        fn try_extend(&mut self, data: &[u8]) -> postcard::Result<()> {
            // What is written in one go stays in one piece.
            if self.0.len() + data.len() > PIECE {
                (self.1)(&self.0);
                self.0.clear();
            }
            self.0.extend_from_slice(data);
            Ok(())
        }

        fn try_push(&mut self, data: u8) -> postcard::Result<()> {
            self.try_extend(&[data])
        }

        fn finalize(mut self) -> postcard::Result<()> {
            (self.1)(&self.0);
            Ok(())
        }
    }
    postcard::serialize_with_flavor(made, Pieces(Vec::with_capacity(PIECE), send))
}

/// Reads back what `write` handed over.
#[cfg(any(test, target_arch = "wasm32"))]
fn read<T: DeserializeOwned>(next: impl FnMut() -> Option<Vec<u8>> + 'static) -> Result<T, Error> {
    struct Pieces<F>(Vec<u8>, usize, F);
    impl<'de, F: FnMut() -> Option<Vec<u8>> + 'de> postcard::de_flavors::Flavor<'de> for Pieces<F> {
        type Remainder = ();
        type Source = ();

        fn pop(&mut self) -> postcard::Result<u8> {
            self.try_take_n_temp(1).map(|b| b[0])
        }

        /// Nothing can be lent for longer than its piece is here.
        fn try_take_n(&mut self, _: usize) -> postcard::Result<&'de [u8]> {
            Err(postcard::Error::WontImplement)
        }

        fn try_take_n_temp<'a>(&'a mut self, n: usize) -> postcard::Result<&'a [u8]>
        where
            'de: 'a,
        {
            use postcard::Error::DeserializeUnexpectedEnd as End;
            if self.1 == self.0.len() && n > 0 {
                self.0 = (self.2)().ok_or(End)?;
                self.1 = 0;
            }
            let taken = self.0.get(self.1..self.1 + n).ok_or(End)?;
            self.1 += n;
            Ok(taken)
        }

        fn finalize(self) -> postcard::Result<()> {
            Ok(())
        }
    }
    let mut from = postcard::Deserializer::from_flavor(Pieces(vec![], 0, next));
    Ok(T::deserialize(&mut from)?)
}

/// Numbers as blocks of bytes. Left to itself serde takes them one by one.
pub mod plain {
    use bytemuck::{AnyBitPattern, NoUninit};
    use serde::{Deserializer, Serialize, Serializer, de};
    use std::{fmt, marker::PhantomData};

    const BLOCK: usize = 1 << 16;

    pub fn serialize<T: NoUninit, S: Serializer>(numbers: &[T], to: S) -> Result<S::Ok, S::Error> {
        struct Block<'a>(&'a [u8]);
        impl Serialize for Block<'_> {
            fn serialize<S: Serializer>(&self, to: S) -> Result<S::Ok, S::Error> {
                to.serialize_bytes(self.0)
            }
        }
        to.collect_seq(
            numbers
                .chunks(BLOCK / size_of::<T>())
                .map(|b| Block(bytemuck::cast_slice(b))),
        )
    }

    pub fn deserialize<'de, T: AnyBitPattern + NoUninit, D: Deserializer<'de>>(from: D) -> Result<Vec<T>, D::Error> {
        struct Numbers<T>(PhantomData<T>);
        impl<'de, T: AnyBitPattern + NoUninit> de::Visitor<'de> for Numbers<T> {
            type Value = Vec<T>;

            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("blocks of bytes")
            }

            fn visit_seq<A: de::SeqAccess<'de>>(self, mut blocks: A) -> Result<Vec<T>, A::Error> {
                let mut all = Vec::new();
                while blocks
                    .next_element_seed(Block(&mut all, blocks.size_hint().unwrap_or(0)))?
                    .is_some()
                {}
                Ok(all)
            }
        }

        /// Adds a block to the numbers, with room for as many again as are still to come.
        struct Block<'a, T>(&'a mut Vec<T>, usize);
        impl<'de, T: AnyBitPattern + NoUninit> de::DeserializeSeed<'de> for Block<'_, T> {
            type Value = ();

            fn deserialize<D: Deserializer<'de>>(self, from: D) -> Result<(), D::Error> {
                from.deserialize_byte_buf(self)
            }
        }
        impl<T: AnyBitPattern + NoUninit> de::Visitor<'_> for Block<'_, T> {
            type Value = ();

            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("bytes")
            }

            fn visit_bytes<E: de::Error>(self, bytes: &[u8]) -> Result<(), E> {
                if bytes.len() % size_of::<T>() != 0 {
                    return Err(E::invalid_length(bytes.len(), &self));
                }
                self.0.reserve_exact((bytes.len() / size_of::<T>()) * self.1);
                if let Ok(block) = bytemuck::try_cast_slice::<u8, T>(bytes) {
                    self.0.extend_from_slice(block);
                } else {
                    self.0.extend(bytemuck::pod_collect_to_vec::<u8, T>(bytes));
                }
                Ok(())
            }
        }
        from.deserialize_seq(Numbers(PhantomData))
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::{cell::Cell, rc::Rc};

    /// `made` as it comes out on the other side.
    pub fn sent<T: Serialize + DeserializeOwned>(made: &T) -> T {
        let mut pieces = vec![];
        write(made, |p| pieces.push(p.to_vec())).unwrap();
        let mut pieces = pieces.into_iter();
        read(move || pieces.next()).unwrap()
    }

    #[test]
    fn a_large_result_goes_over_in_pieces_and_leaves_no_spare_room() {
        #[derive(Serialize, serde::Deserialize)]
        struct Made(String, #[serde(with = "plain")] Vec<[u32; 3]>, Vec<f32>);
        let made = Made(
            "a wall".into(),
            (0..400_000).map(|i| [i, i + 1, i + 2]).collect(),
            vec![0.5; 9],
        );
        let most = Rc::new(Cell::new(0));
        let seen = most.clone();
        write(&made, move |p| seen.set(seen.get().max(p.len()))).unwrap();
        assert!(most.get() <= PIECE, "{}", most.get());
        let back = sent(&made);
        assert_eq!((&back.0, &back.2), (&made.0, &made.2));
        assert!(back.1 == made.1);
        assert!(back.1.capacity() < made.1.len() + 6000, "{}", back.1.capacity());
    }
}
