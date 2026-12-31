//! Game review for chess: give it a PGN and one engine evaluation per position,
//! get back move labels, accuracy and coaching notes.
//!
//! The engine itself lives outside this crate (Stockfish in a web worker), so
//! everything here is deterministic and testable without one.

pub mod board;
pub mod chesscom;
pub mod coach;
pub mod game;
pub mod material;
pub mod openings;
pub mod rating;
pub mod review;
pub mod score;

use wasm_bindgen::prelude::*;

fn to_js<T: serde::Serialize>(value: Result<T, String>) -> Result<String, JsError> {
    let value = value.map_err(|e| JsError::new(&e))?;
    serde_json::to_string(&value).map_err(|e| JsError::new(&e.to_string()))
}

/// Parses a PGN into the positions the engine has to look at.
#[wasm_bindgen(js_name = parseGame)]
pub fn parse_game_js(pgn: &str) -> Result<String, JsError> {
    to_js(game::Game::from_pgn(pgn).map(|g| g.summary()))
}

/// Builds the full report. `evals` is a JSON array with one entry per position
/// (start position first), each from the side to move's point of view.
#[wasm_bindgen(js_name = reviewGame)]
pub fn review_game_js(pgn: &str, evals: &str) -> Result<String, JsError> {
    let evals: Vec<review::PositionEval> =
        serde_json::from_str(evals).map_err(|e| JsError::new(&e.to_string()))?;
    to_js(game::Game::from_pgn(pgn).and_then(|g| review::review(&g, &evals)))
}

/// Indexes of the positions that deserve a deeper second search.
#[wasm_bindgen(js_name = secondLook)]
pub fn second_look_js(pgn: &str, evals: &str) -> Result<String, JsError> {
    let evals: Vec<review::PositionEval> =
        serde_json::from_str(evals).map_err(|e| JsError::new(&e.to_string()))?;
    to_js(game::Game::from_pgn(pgn).and_then(|g| review::second_look(&g, &evals)))
}

/// Legal target squares by starting square.
#[wasm_bindgen(js_name = legalMoves)]
pub fn legal_moves_js(fen: &str) -> Result<String, JsError> {
    to_js(board::legal_moves(fen))
}

/// Plays a move on a position.
#[wasm_bindgen(js_name = playMove)]
pub fn play_move_js(fen: &str, uci: &str) -> Result<String, JsError> {
    to_js(board::play(fen, uci))
}

/// Converts chess.com's game JSON into a PGN. Fails for unfinished games.
#[wasm_bindgen(js_name = chesscomToPgn)]
pub fn chesscom_to_pgn_js(json: &str) -> Result<String, JsError> {
    chesscom::to_pgn(json).map_err(|e| JsError::new(&e))
}
