//! A decoder of Snappy's block format, the encoding GitHub serves an attestation bundle in. It reads
//! only that format, not Snappy's framing format, and takes no dependency. It reads the declared
//! length first and refuses one above the bound before it allocates, and it refuses an element
//! that would write past that length or copy from before the start of what it has written.

/// The largest uncompressed length a bundle may declare: 1 MiB, where a bundle is a few kilobytes.
pub(crate) const MAXIMUM_LENGTH: usize = 1_048_576;

/// A varint longer than this cannot fit a length the bound allows.
const VARINT_BYTES: usize = 5;

/// What a block decodes to.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Decoded {
    /// The bytes, exactly the declared length.
    Bytes(Vec<u8>),
    /// A declared length above [`MAXIMUM_LENGTH`].
    TooLong,
    /// A block that does not decode whole to its declared length.
    Malformed,
}

/// Where a decoder is: the input, the next byte to read, and the output so far, which never grows
/// past the declared length.
struct Cursor<'a> {
    input: &'a [u8],
    at: usize,
    output: Vec<u8>,
    length: usize,
}

impl Cursor<'_> {
    /// The `count` bytes at the cursor, which it then moves past, or `None` past the end.
    fn take(&mut self, count: usize) -> Option<&[u8]> {
        let end = self.at.checked_add(count)?;
        let bytes = self.input.get(self.at..end)?;
        self.at = end;
        Some(bytes)
    }

    /// The little-endian unsigned number in the `count` bytes at the cursor, at most four.
    fn little_endian(&mut self, count: usize) -> Option<usize> {
        let bytes = self.take(count)?;
        Some(
            bytes
                .iter()
                .rev()
                .fold(0usize, |value, byte| (value << 8) | usize::from(*byte)),
        )
    }

    /// Copies a literal of `length` bytes from the input, or says it would overrun either side.
    fn copy_literal(&mut self, length: usize) -> bool {
        if self.output.len().saturating_add(length) > self.length {
            return false;
        }
        match self.take(length) {
            Some(bytes) => {
                let bytes = bytes.to_vec();
                self.output.extend_from_slice(&bytes);
                true
            }
            None => false,
        }
    }

    /// Copies `length` bytes from `offset` back in the output, or says it would copy from before
    /// the output's start or write past its end. A copy that overlaps what it writes repeats the
    /// bytes before it.
    fn copy_back(&mut self, length: usize, offset: usize) -> bool {
        let written = self.output.len();
        if offset == 0 || offset > written || written.saturating_add(length) > self.length {
            return false;
        }
        // `offset` is at least 1 and at most what was written, and the output only grows, so
        // `from` stays inside it.
        for _ in 0..length {
            let from = self.output.len() - offset;
            let byte = self.output[from];
            self.output.push(byte);
        }
        true
    }

    /// Decodes one literal whose tag byte is `tag`.
    fn literal(&mut self, tag: u8) -> bool {
        let short = usize::from(tag >> 2);
        let length = if short < 60 {
            Some(short)
        } else {
            self.little_endian(short - 59)
        };
        length.is_some_and(|length| self.copy_literal(length.saturating_add(1)))
    }

    /// Decodes one copy whose tag byte is `tag`.
    fn copy(&mut self, tag: u8) -> bool {
        if tag & 0b11 == 0b01 {
            let Some(low) = self.little_endian(1) else {
                return false;
            };
            let length = usize::from((tag >> 2) & 0b111) + 4;
            let offset = (usize::from(tag >> 5) << 8) + low;
            return self.copy_back(length, offset);
        }
        let bytes = if tag & 0b11 == 0b10 { 2 } else { 4 };
        let Some(offset) = self.little_endian(bytes) else {
            return false;
        };
        let length = usize::from((tag >> 2) & 0b11_1111) + 1;
        self.copy_back(length, offset)
    }

    /// Decodes every element after the declared length, and says whether they fill it exactly.
    fn elements(&mut self) -> bool {
        while let Some(&tag) = self.input.get(self.at) {
            self.at += 1;
            let decoded = if tag & 0b11 == 0 {
                self.literal(tag)
            } else {
                self.copy(tag)
            };
            if !decoded {
                return false;
            }
        }
        self.output.len() == self.length
    }
}

/// The declared uncompressed length and where the elements start, or `None` for a bad varint.
fn declared_length(input: &[u8]) -> Option<(u64, usize)> {
    let header = input.get(..VARINT_BYTES.min(input.len()))?;
    let last = header.iter().position(|byte| byte & 0x80 == 0)?;
    let start = last + 1;
    let length = header[..start]
        .iter()
        .rev()
        .fold(0u64, |value, byte| (value << 7) | u64::from(byte & 0x7f));
    Some((length, start))
}

/// What a Snappy block decodes to: its bytes, [`Decoded::TooLong`] for a declared length above
/// 1 MiB, which is refused before anything is allocated, or [`Decoded::Malformed`].
pub(crate) fn decode_block(input: &[u8]) -> Decoded {
    let Some((length, start)) = declared_length(input) else {
        return Decoded::Malformed;
    };
    let Ok(length) = usize::try_from(length) else {
        return Decoded::TooLong;
    };
    if length > MAXIMUM_LENGTH {
        return Decoded::TooLong;
    }
    let mut cursor = Cursor {
        input,
        at: start,
        output: Vec::with_capacity(length),
        length,
    };
    if cursor.elements() {
        Decoded::Bytes(cursor.output)
    } else {
        Decoded::Malformed
    }
}

#[cfg(test)]
mod tests {
    //! Ports the Snappy cases of `self-update-attestation-parts.test.ts`.
    #![allow(clippy::unwrap_used, clippy::panic)]

    use super::*;

    fn text(block: &[u8]) -> String {
        match decode_block(block) {
            Decoded::Bytes(bytes) => String::from_utf8(bytes).unwrap(),
            other => panic!("The block does not decode: {other:?}"),
        }
    }

    #[test]
    fn a_snappy_block_of_literals_and_each_copy_kind_decodes() {
        // Length 9: literal "abc", a one-byte-offset copy of 4 from 3 back, a two-byte-offset
        // copy of 2.
        let block = [
            9,
            0b0000_1000,
            0x61,
            0x62,
            0x63,
            0b0000_0001,
            3,
            0b0000_0110,
            7,
            0,
        ];
        assert_eq!(text(&block), "abcabcaab");
        // A four-byte-offset copy of 3 from 3 back, after a literal "xyz".
        assert_eq!(
            text(&[6, 0b0000_1000, 0x78, 0x79, 0x7a, 0b0000_1011, 3, 0, 0, 0]),
            "xyzxyz"
        );
        // A literal whose length less one follows in one byte, tag 60.
        let long = [0x41u8; 70];
        let mut block = vec![70, 60 << 2, 69];
        block.extend_from_slice(&long);
        assert_eq!(decode_block(&block), Decoded::Bytes(long.to_vec()));
    }

    #[test]
    fn a_declared_length_above_1_mib_is_refused_before_anything_is_allocated() {
        assert_eq!(decode_block(&[0x80, 0x80, 0x80, 0x01]), Decoded::TooLong);
        assert_eq!(
            decode_block(&[0xff, 0xff, 0xff, 0xff, 0x0f]),
            Decoded::TooLong
        );
        // Exactly 1 MiB is allowed, and a block with no elements then falls short of it.
        assert_eq!(decode_block(&[0x80, 0x80, 0x40]), Decoded::Malformed);
    }

    #[test]
    fn a_block_that_does_not_decode_whole_is_refused() {
        let cases: [(&str, &[u8]); 9] = [
            (
                "a literal past the declared length",
                &[2, 0b0000_1000, 0x61, 0x62, 0x63],
            ),
            (
                "a copy past the declared length",
                &[5, 0b0000_0100, 0x61, 0x62, 0b0000_0001, 1],
            ),
            (
                "a copy from before the start",
                &[6, 0b0000_0100, 0x61, 0x62, 0b0000_0001, 3],
            ),
            (
                "a copy at offset zero",
                &[6, 0b0000_0100, 0x61, 0x62, 0b0000_0001, 0],
            ),
            ("a truncated literal", &[3, 0b0000_1000, 0x61]),
            (
                "a truncated copy offset",
                &[6, 0b0000_0100, 0x61, 0x62, 0b0000_0110, 2],
            ),
            (
                "output short of the declared length",
                &[4, 0b0000_0100, 0x61, 0x62],
            ),
            (
                "a varint that never ends",
                &[0x80, 0x80, 0x80, 0x80, 0x80, 0x80],
            ),
            ("an empty body", &[]),
        ];
        for (case, block) in cases {
            assert_eq!(decode_block(block), Decoded::Malformed, "{case}");
        }
    }

    /// A cursor over `input` that has written `written` toward a declared length of `length`.
    fn cursor<'a>(input: &'a [u8], written: &[u8], length: usize) -> Cursor<'a> {
        Cursor {
            input,
            at: 0,
            output: written.to_vec(),
            length,
        }
    }

    #[test]
    fn a_literal_past_the_declared_length_is_refused_before_it_is_written() {
        let mut literal = cursor(b"abc", b"", 2);
        assert!(!literal.copy_literal(3));
        assert!(literal.output.is_empty());
        let mut fits = cursor(b"ab", b"", 2);
        assert!(fits.copy_literal(2));
        assert_eq!(fits.output, b"ab");
    }

    #[test]
    fn a_copy_past_the_declared_length_is_refused_before_it_is_written() {
        let mut copy = cursor(b"", b"ab", 5);
        assert!(!copy.copy_back(4, 1));
        assert_eq!(copy.output, b"ab");
        let mut fits = cursor(b"", b"ab", 5);
        assert!(fits.copy_back(3, 2));
        assert_eq!(fits.output, b"ababa");
    }

    #[test]
    fn each_recorded_bundle_decodes_to_a_sigstore_bundle() {
        for (name, body) in [
            (
                "cargo-dist",
                &include_bytes!("../../../tests/fixtures/attestation/cargo-dist.bundle.snappy")[..],
            ),
            (
                "aqua",
                &include_bytes!("../../../tests/fixtures/attestation/aqua.bundle.snappy")[..],
            ),
            (
                "prek",
                &include_bytes!("../../../tests/fixtures/attestation/prek.bundle.snappy")[..],
            ),
        ] {
            let parsed: serde_json::Value = serde_json::from_str(&text(body)).unwrap();
            assert_eq!(
                parsed["mediaType"], "application/vnd.dev.sigstore.bundle.v0.3+json",
                "{name}"
            );
        }
    }
}
