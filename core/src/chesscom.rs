//! chess.com's web client describes a game as JSON with a compact move string
//! ("TCN", two characters per move). This turns it into an ordinary PGN.

use serde::Deserialize;
use shakmaty::{
    CastlingMode, Chess, Color, Position, Role, Square, fen::Fen, san::SanPlus, uci::UciMove,
};

const ALPHABET: &str =
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!?{~}(^)[_]@#$,./&-*++=";

#[derive(Deserialize)]
struct Response {
    game: ChesscomGame,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChesscomGame {
    id: u64,
    #[serde(default)]
    is_finished: bool,
    #[serde(rename = "type")]
    kind: Option<String>,
    #[serde(default)]
    initial_setup: String,
    move_list: String,
    #[serde(default)]
    move_timestamps: String,
    #[serde(default)]
    pgn_headers: serde_json::Map<String, serde_json::Value>,
}

fn decode(pair: [char; 2]) -> Option<UciMove> {
    let index = |c| ALPHABET.chars().position(|a| a == c).map(|i| i as i32);
    let from = index(pair[0])?;
    let mut to = index(pair[1])?;
    let mut promotion = None;
    if to > 63 {
        promotion = Some(match (to - 64) / 3 {
            0 => Role::Queen,
            1 => Role::Knight,
            2 => Role::Rook,
            3 => Role::Bishop,
            _ => return None,
        });
        let forward = if from < 16 { -8 } else { 8 };
        to = from + forward + (to - 1) % 3 - 1;
    }
    Some(UciMove::Normal {
        from: Square::try_from(from).ok()?,
        to: Square::try_from(to).ok()?,
        promotion,
    })
}

pub fn to_pgn(json: &str) -> Result<String, String> {
    let game = serde_json::from_str::<Response>(json)
        .map_err(|_| "chess.com sent something unexpected for this game.".to_string())?
        .game;
    if !game.is_finished {
        return Err("This game is still being played. Reviews open once it is over.".into());
    }
    if game.kind.as_deref().is_some_and(|k| k != "chess") {
        return Err("Only standard chess games are supported yet.".into());
    }

    let mut pos = Chess::default();
    let custom_start = !game.initial_setup.is_empty();
    if custom_start {
        pos = game
            .initial_setup
            .parse::<Fen>()
            .map_err(|e| e.to_string())?
            .into_position(CastlingMode::Standard)
            .map_err(|e| e.to_string())?;
    }

    let mut pgn = String::new();
    for (name, value) in &game.pgn_headers {
        if !custom_start && (name == "FEN" || name == "SetUp") {
            continue;
        }
        let value = value
            .as_str()
            .map_or_else(|| value.to_string(), str::to_owned);
        let value = value.replace('\\', "\\\\").replace('"', "\\\"");
        pgn.push_str(&format!("[{name} \"{value}\"]\n"));
    }
    pgn.push_str(&format!(
        "[Link \"https://www.chess.com/game/live/{}\"]\n\n",
        game.id
    ));

    // Clocks are in tenths of a second.
    let mut clocks = game
        .move_timestamps
        .split(',')
        .map(|t| t.parse::<u32>().ok());
    let symbols: Vec<char> = game.move_list.chars().collect();
    for pair in symbols.chunks(2) {
        let mv = <[char; 2]>::try_from(pair)
            .ok()
            .and_then(decode)
            .and_then(|uci| uci.to_move(&pos).ok())
            .ok_or("Could not decode the moves chess.com sent.")?;
        let dots = if pos.turn() == Color::White {
            "."
        } else {
            "..."
        };
        let number = pos.fullmoves();
        let san = SanPlus::from_move_and_play_unchecked(&mut pos, mv);
        pgn.push_str(&format!("{number}{dots} {san} "));
        if let Some(t) = clocks.next().flatten() {
            let (h, m, s) = (t / 36_000, t / 600 % 60, t / 10 % 60);
            pgn.push_str(&format!("{{[%clk {h}:{m:02}:{s:02}.{}]}} ", t % 10));
        }
    }
    let result = game
        .pgn_headers
        .get("Result")
        .and_then(|r| r.as_str())
        .unwrap_or("*");
    pgn.push_str(result);
    Ok(pgn)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::game::Game;

    const BULLET: &str = include_str!("../tests/fixtures/chesscom-bullet.json");

    #[test]
    fn converts_a_real_game() {
        let game = Game::from_pgn(&to_pgn(BULLET).unwrap()).unwrap();
        assert_eq!(game.plies.len(), 107);
        let sans: Vec<&str> = game.plies.iter().map(|p| p.san.as_str()).collect();
        assert_eq!(
            &sans[..8],
            ["d4", "c6", "c4", "d5", "Nc3", "Bf5", "Nf3", "e6"]
        );
        assert_eq!(
            &sans[100..],
            ["Kc4", "Ka5", "Kc5", "h5", "b6", "hxg4", "hxg4"]
        );
        assert_eq!(game.plies[0].clock, Some(58.2));
        assert_eq!(game.plies[106].clock, Some(5.4));
        assert_eq!(game.headers["Result"], "1-0");
    }

    #[test]
    fn refuses_a_game_in_progress() {
        let live = BULLET.replace("\"isFinished\":true", "\"isFinished\":false");
        assert!(to_pgn(&live).unwrap_err().contains("still being played"));
        let unknown = BULLET.replace("\"isFinished\":true,", "");
        assert!(to_pgn(&unknown).unwrap_err().contains("still being played"));
    }

    #[test]
    fn decodes_promotions() {
        // a7 = 48, straight ahead to a8 as a queen, right-capture to b8 as a knight.
        let uci = |a, b| decode([a, b]).unwrap().to_string();
        assert_eq!(uci('W', '~'), "a7a8q");
        assert_eq!(uci('W', ')'), "a7b8n");
        assert_eq!(uci('i', '~'), "a2a1q");
    }
}
