//! Reads XDR (Stellar's binary format) straight out of a host `Bytes` object.
//!
//! Every host call costs fees, so bytes are copied over in windows instead of
//! field by field. Nothing here trusts the input: running off the end is an
//! error, never a panic or a wrapped position.

use soroban_sdk::{Bytes, BytesN, Env};

use crate::Error;

const WINDOW: usize = 512;

pub struct Reader<'a> {
    src: &'a Bytes,
    len: u32,
    pos: u32,
    window: [u8; WINDOW],
    window_start: u32,
    window_len: u32,
}

impl<'a> Reader<'a> {
    pub fn new(src: &'a Bytes) -> Self {
        Reader {
            src,
            len: src.len(),
            pos: 0,
            window: [0; WINDOW],
            window_start: 0,
            window_len: 0,
        }
    }

    pub fn pos(&self) -> u32 {
        self.pos
    }

    pub fn at_end(&self) -> bool {
        self.pos == self.len
    }

    pub fn skip(&mut self, n: u32) -> Result<(), Error> {
        let next = self.pos.checked_add(n).ok_or(Error::Malformed)?;
        if next > self.len {
            return Err(Error::Malformed);
        }
        self.pos = next;
        Ok(())
    }

    /// Skips variable-length data: a length, that many bytes, padding to four.
    pub fn skip_var(&mut self) -> Result<(), Error> {
        let n = self.u32()?;
        let padded = n.checked_add(3).ok_or(Error::Malformed)? & !3;
        self.skip(padded)
    }

    pub fn u32(&mut self) -> Result<u32, Error> {
        Ok(u32::from_be_bytes(self.array()?))
    }

    pub fn i32(&mut self) -> Result<i32, Error> {
        Ok(i32::from_be_bytes(self.array()?))
    }

    pub fn u64(&mut self) -> Result<u64, Error> {
        Ok(u64::from_be_bytes(self.array()?))
    }

    pub fn hash(&mut self, env: &Env) -> Result<BytesN<32>, Error> {
        Ok(BytesN::from_array(env, &self.array()?))
    }

    /// Reads a small fixed number of bytes and moves past them.
    pub fn array<const N: usize>(&mut self) -> Result<[u8; N], Error> {
        let n = N as u32;
        let start = self.pos;
        self.skip(n)?;
        let loaded = start >= self.window_start
            && self.pos <= self.window_start + self.window_len;
        if !loaded {
            let take = core::cmp::min(WINDOW as u32, self.len - start);
            self.src
                .slice(start..start + take)
                .copy_into_slice(&mut self.window[..take as usize]);
            self.window_start = start;
            self.window_len = take;
        }
        let at = (start - self.window_start) as usize;
        let mut out = [0u8; N];
        out.copy_from_slice(&self.window[at..at + N]);
        Ok(out)
    }
}
