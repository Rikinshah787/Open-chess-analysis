//! Moving pieces by hand, for trying out ideas during a review.

use std::collections::BTreeMap;

use serde::Serialize;
use shakmaty::{CastlingMode, Chess, Move, Position, Square, fen::Fen, san::SanPlus};

use crate::{game, review::parse};

#[derive(Serialize)]
pub struct Played {
    pub san: String,
    pub uci: String,
    pub fen: String,
    pub over: bool,
}

fn position(fen: &str) -> Result<Chess, String> {
    fen.parse::<Fen>()
        .map_err(|e| e.to_string())?
        .into_position(CastlingMode::Standard)
        .map_err(|e| e.to_string())
}

/// Every square a piece can go to, by the square it stands on.
pub fn legal_moves(fen: &str) -> Result<BTreeMap<String, Vec<String>>, String> {
    let mut moves: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for m in position(fen)?.legal_moves() {
        let to = target(m).to_string();
        let list = moves
            .entry(m.from().map_or_else(String::new, |s| s.to_string()))
            .or_default();
        // The four promotions share a square.
        if !list.contains(&to) {
            list.push(to);
        }
    }
    Ok(moves)
}

/// Where the piece visibly lands: castling is stored as king takes rook.
fn target(m: Move) -> Square {
    m.castling_side()
        .zip(m.from())
        .map_or(m.to(), |(side, king)| {
            Square::from_coords(side.king_to_file(), king.rank())
        })
}

/// Plays a move given as squares, such as `e7e8`. Pawns become queens unless the
/// move says otherwise.
pub fn play(fen: &str, uci: &str) -> Result<Played, String> {
    let mut pos = position(fen)?;
    let m = parse(&pos, uci)
        .or_else(|| parse(&pos, &format!("{uci}q")))
        .ok_or("That move is not legal.")?;
    let san = SanPlus::from_move_and_play_unchecked(&mut pos, m).to_string();
    Ok(Played {
        san,
        uci: game::uci(m),
        fen: game::fen(&pos),
        over: pos.is_game_over(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn castles_and_promotes_the_way_people_move_pieces() {
        let castle = "4k3/8/8/8/8/8/8/4K2R w K - 0 1";
        assert!(legal_moves(castle).unwrap()["e1"].contains(&"g1".to_string()));
        assert_eq!(play(castle, "e1g1").unwrap().san, "O-O");

        let promote = "7k/P7/8/8/8/8/8/K7 w - - 0 1";
        assert_eq!(legal_moves(promote).unwrap()["a7"], ["a8"]);
        let played = play(promote, "a7a8").unwrap();
        assert_eq!(
            (played.san.as_str(), played.uci.as_str()),
            ("a8=Q+", "a7a8q")
        );
        assert_eq!(play(promote, "a7a8n").unwrap().san, "a8=N");
    }

    #[test]
    fn rejects_nonsense() {
        assert!(play("4k3/8/8/8/8/8/8/4K2R w K - 0 1", "e1e5").is_err());
        assert!(play("nonsense", "e2e4").is_err());
        assert!(legal_moves("").is_err());
    }
}
