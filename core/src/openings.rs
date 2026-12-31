//! Opening names from the public-domain lichess-org/chess-openings list.

use std::{collections::HashMap, sync::OnceLock};

use shakmaty::{Chess, EnPassantMode, Position, san::San, zobrist::Zobrist64};

pub struct Book {
    names: HashMap<u64, (&'static str, &'static str)>,
    /// Every position on the way to a named one.
    positions: std::collections::HashSet<u64>,
}

pub fn key(pos: &Chess) -> u64 {
    pos.zobrist_hash::<Zobrist64>(EnPassantMode::Legal).0
}

pub fn book() -> &'static Book {
    static BOOK: OnceLock<Book> = OnceLock::new();
    BOOK.get_or_init(|| {
        let mut book = Book {
            names: HashMap::new(),
            positions: Default::default(),
        };
        for line in include_str!("../data/openings.tsv").lines().skip(1) {
            let mut columns = line.split('\t');
            let (Some(eco), Some(name), Some(moves)) =
                (columns.next(), columns.next(), columns.next())
            else {
                continue;
            };
            let mut pos = Chess::default();
            for token in moves.split_whitespace().filter(|t| !t.ends_with('.')) {
                let Some(m) = San::from_ascii(token.trim_end_matches(['+', '#']).as_bytes())
                    .ok()
                    .and_then(|san| san.to_move(&pos).ok())
                else {
                    break;
                };
                pos.play_unchecked(m);
                book.positions.insert(key(&pos));
            }
            book.names.insert(key(&pos), (eco, name));
        }
        book
    })
}

impl Book {
    pub fn contains(&self, pos: &Chess) -> bool {
        self.positions.contains(&key(pos))
    }

    pub fn name(&self, pos: &Chess) -> Option<(&'static str, &'static str)> {
        self.names.get(&key(pos)).copied()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_line_parses() {
        let lines = include_str!("../data/openings.tsv").lines().skip(1).count();
        // A line that failed to parse would collide with a shorter one.
        assert!(
            book().names.len() > lines - 20,
            "{} of {lines}",
            book().names.len()
        );
    }

    #[test]
    fn knows_the_slav() {
        let mut pos = Chess::default();
        for san in ["d4", "c6", "c4", "d5"] {
            let m = san.parse::<San>().unwrap().to_move(&pos).unwrap();
            pos.play_unchecked(m);
        }
        assert!(book().contains(&pos));
        assert_eq!(book().name(&pos).unwrap().1, "Slav Defense");
    }
}
