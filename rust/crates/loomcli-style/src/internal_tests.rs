//! Representative unicode-width and grapheme cluster tests for `loomcli-style`.

use crate::width::grapheme_widths;

fn chars(text: &str) -> Vec<char> {
    text.chars().collect()
}

/// Each cluster as UTF-16 offsets, as the reference reports them.
fn utf16_segments(text: &str) -> Vec<[usize; 3]> {
    let characters = chars(text);
    let mut offsets = vec![0];
    for character in &characters {
        offsets.push(offsets.last().copied().unwrap_or(0) + character.len_utf16());
    }
    grapheme_widths(&characters)
        .into_iter()
        .map(|cluster| {
            [
                offsets.get(cluster.start).copied().unwrap_or(0),
                offsets.get(cluster.end).copied().unwrap_or(0),
                cluster.width,
            ]
        })
        .collect()
}

#[test]
fn named_sequences_measure_as_the_pinned_uucode_release_does() {
    let cases: [(&str, &[[usize; 3]]); 15] = [
        ("\u{1f469}\u{200d}\u{1f4bb}", &[[0, 5, 2]]),
        (
            "\u{1f468}\u{200d}\u{1f469}\u{200d}\u{1f467}\u{200d}\u{1f466}",
            &[[0, 11, 2]],
        ),
        ("\u{1f1ef}\u{1f1f5}", &[[0, 4, 2]]),
        ("\u{1f1ef}\u{1f1f5}\u{1f1fa}", &[[0, 4, 2], [4, 6, 1]]),
        ("\u{1f44b}\u{1f3fd}", &[[0, 4, 2]]),
        ("\u{263a}\u{fe0f}", &[[0, 2, 2]]),
        ("\u{231a}\u{fe0e}", &[[0, 2, 1]]),
        ("e\u{301}\u{302}x", &[[0, 3, 1], [3, 4, 1]]),
        ("\u{915}\u{94d}\u{200d}\u{937}", &[[0, 4, 2]]),
        ("\u{1100}\u{1161}\u{11a8}", &[[0, 3, 2]]),
        (
            "a\r\nb\u{7}\u{7f}",
            &[[0, 1, 1], [1, 3, 0], [3, 4, 1], [4, 5, 0], [5, 6, 0]],
        ),
        ("a\u{200d}\u{1f4bb}", &[[0, 2, 1], [2, 4, 2]]),
        (
            "\u{1f469}\u{200d}\u{1f4bb}\u{65e5}\u{672c}",
            &[[0, 5, 2], [5, 6, 2], [6, 7, 2]],
        ),
        ("ab\u{301}", &[[0, 1, 1], [1, 3, 1]]),
        ("", &[]),
    ];
    for (text, expected) in cases {
        assert_eq!(utf16_segments(text), expected, "{text:?}");
    }
}

#[test]
fn graphemes_split_text_into_its_extended_clusters() {
    assert_eq!(
        crate::graphemes("aé👨‍👩‍👧‍👦日\u{200b}"),
        ["a", "é", "👨‍👩‍👧‍👦", "日", "\u{200b}"]
    );
    assert!(crate::graphemes("").is_empty());
}
