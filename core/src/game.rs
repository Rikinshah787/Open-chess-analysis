//! PGN in, list of positions out.

use std::{collections::BTreeMap, ops::ControlFlow};

use pgn_reader::{RawComment, RawTag, Reader, SanPlus, Skip, Visitor};
use serde::Serialize;
use shakmaty::{CastlingMode, Chess, Color, EnPassantMode, Move, Position, fen::Fen};

use crate::score::Score;

/// Long enough for any real game, short enough to keep the engine work bounded.
const MAX_PLIES: usize = 600;

pub struct Ply {
    pub mv: Move,
    pub san: String,
    /// Seconds left on the mover's clock after the move.
    pub clock: Option<f64>,
    /// The site's own evaluation after the move, from White's point of view.
    pub eval: Option<Score>,
}

pub struct Game {
    pub headers: BTreeMap<String, String>,
    /// `positions[i]` is the position before `plies[i]`; the last one is final.
    pub positions: Vec<Chess>,
    pub plies: Vec<Ply>,
}

#[derive(Serialize)]
pub struct Summary {
    pub headers: BTreeMap<String, String>,
    pub fens: Vec<String>,
    pub moves: Vec<MoveSummary>,
    /// Positions with no legal moves need no engine.
    pub terminal: Vec<bool>,
    /// The site already analysed this game, so a report can be shown at once.
    pub evaluated: bool,
}

#[derive(Serialize)]
pub struct MoveSummary {
    pub san: String,
    pub uci: String,
    pub clock: Option<f64>,
}

pub fn fen(pos: &Chess) -> String {
    Fen::from_position(pos, EnPassantMode::Legal).to_string()
}

pub fn uci(m: Move) -> String {
    m.to_uci(CastlingMode::Standard).to_string()
}

impl Game {
    pub fn from_pgn(pgn: &str) -> Result<Game, String> {
        let mut reader = Reader::new(pgn.trim().as_bytes());
        let game = reader
            .read_game(&mut Loader)
            .map_err(|e| format!("Could not read the PGN: {e}"))?
            .ok_or("There is no game in this PGN.")??;
        if game.plies.is_empty() {
            return Err("This game has no moves to review.".into());
        }
        Ok(game)
    }

    /// Whether every move that needs one came with an evaluation.
    pub fn is_evaluated(&self) -> bool {
        self.plies
            .iter()
            .zip(&self.positions[1..])
            .all(|(ply, after)| ply.eval.is_some() || after.is_game_over())
    }

    /// The site's evaluation of position `i` for the side to move.
    pub fn site_score(&self, i: usize) -> Option<Score> {
        let score = self.plies[i.checked_sub(1)?].eval?;
        Some(match self.positions[i].turn() {
            Color::White => score,
            Color::Black => score.flip(),
        })
    }

    pub fn summary(&self) -> Summary {
        Summary {
            headers: self.headers.clone(),
            fens: self.positions.iter().map(fen).collect(),
            moves: self
                .plies
                .iter()
                .map(|p| MoveSummary {
                    san: p.san.clone(),
                    uci: uci(p.mv),
                    clock: p.clock,
                })
                .collect(),
            terminal: self.positions.iter().map(Position::is_game_over).collect(),
            evaluated: self.is_evaluated(),
        }
    }
}

struct Loader;

#[allow(clippy::result_large_err)] // shakmaty's position error carries the position
impl Visitor for Loader {
    type Tags = BTreeMap<String, String>;
    type Movetext = Game;
    type Output = Result<Game, String>;

    fn begin_tags(&mut self) -> ControlFlow<Self::Output, Self::Tags> {
        ControlFlow::Continue(BTreeMap::new())
    }

    fn tag(
        &mut self,
        tags: &mut Self::Tags,
        name: &[u8],
        value: RawTag<'_>,
    ) -> ControlFlow<Self::Output> {
        tags.insert(
            String::from_utf8_lossy(name).into_owned(),
            value.decode_utf8_lossy().into_owned(),
        );
        ControlFlow::Continue(())
    }

    fn begin_movetext(&mut self, tags: Self::Tags) -> ControlFlow<Self::Output, Self::Movetext> {
        if let Some(variant) = tags.get("Variant") {
            let known = ["standard", "chess", "from position"];
            if !known.contains(&variant.to_ascii_lowercase().as_str()) {
                return ControlFlow::Break(Err(format!(
                    "{variant} games are not supported yet, only standard chess."
                )));
            }
        }
        let start = match tags.get("FEN") {
            None => Chess::default(),
            Some(text) => {
                let position = text
                    .parse::<Fen>()
                    .map_err(|e| e.to_string())
                    .and_then(|f| {
                        f.into_position(CastlingMode::Standard)
                            .or_else(|e| e.ignore_too_much_material())
                            .map_err(|e: shakmaty::PositionError<Chess>| e.to_string())
                    });
                match position {
                    Ok(position) => position,
                    Err(e) => {
                        return ControlFlow::Break(Err(format!("Bad starting position: {e}")));
                    }
                }
            }
        };
        ControlFlow::Continue(Game {
            headers: tags,
            positions: vec![start],
            plies: Vec::new(),
        })
    }

    fn san(&mut self, game: &mut Self::Movetext, san: SanPlus) -> ControlFlow<Self::Output> {
        if game.plies.len() >= MAX_PLIES {
            return ControlFlow::Break(Err(format!(
                "This game is longer than {} moves.",
                MAX_PLIES / 2
            )));
        }
        let mut pos = game.positions.last().expect("start position").clone();
        let number = pos.fullmoves();
        match san.san.to_move(&pos) {
            Ok(mv) => {
                let san = SanPlus::from_move_and_play_unchecked(&mut pos, mv).to_string();
                game.plies.push(Ply {
                    mv,
                    san,
                    clock: None,
                    eval: None,
                });
                game.positions.push(pos);
                ControlFlow::Continue(())
            }
            Err(_) => ControlFlow::Break(Err(format!("Move {number} ({san}) is not legal."))),
        }
    }

    fn comment(
        &mut self,
        game: &mut Self::Movetext,
        comment: RawComment<'_>,
    ) -> ControlFlow<Self::Output> {
        if let Some(ply) = game.plies.last_mut() {
            let text = String::from_utf8_lossy(comment.as_bytes());
            ply.clock = ply.clock.or_else(|| clock(&text));
            ply.eval = ply.eval.or_else(|| eval(&text));
        }
        ControlFlow::Continue(())
    }

    fn begin_variation(&mut self, _: &mut Self::Movetext) -> ControlFlow<Self::Output, Skip> {
        ControlFlow::Continue(Skip(true))
    }

    fn end_game(&mut self, game: Self::Movetext) -> Self::Output {
        Ok(game)
    }
}

/// Reads `[%eval -0.35]`, `[%eval #-3]` or `[%eval 1.2,18]` from a comment.
fn eval(comment: &str) -> Option<Score> {
    let (_, rest) = comment.split_once("[%eval ")?;
    let (text, _) = rest.split_once(']')?;
    let text = text.split(',').next()?.trim();
    match text.strip_prefix('#') {
        Some(mate) => mate.parse().ok().map(Score::Mate),
        None => {
            let pawns: f64 = text.parse().ok()?;
            Some(Score::Cp((pawns * 100.0).round() as i32))
        }
    }
}

/// Reads `[%clk 0:01:02.5]` from a comment.
fn clock(comment: &str) -> Option<f64> {
    let (_, rest) = comment.split_once("[%clk ")?;
    let (time, _) = rest.split_once(']')?;
    time.trim().split(':').try_fold(0.0, |total, part| {
        Some(total * 60.0 + part.parse::<f64>().ok()?)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_moves_clocks_and_skips_variations() {
        let game = Game::from_pgn(
            "[White \"A\"]\n\n1. e4 {[%eval 0.1] [%clk 0:01:00.5]} (1. d4 d5) 1... e5 2. Nf3 *",
        )
        .unwrap();
        assert_eq!(game.headers["White"], "A");
        assert_eq!(game.plies.len(), 3);
        assert_eq!(game.positions.len(), 4);
        assert_eq!(game.plies[0].clock, Some(60.5));
        assert_eq!(game.plies[2].san, "Nf3");
        assert_eq!(game.plies[0].eval, Some(Score::Cp(10)));
        assert!(!game.is_evaluated());
    }

    #[test]
    fn explains_what_is_wrong() {
        let error = |pgn| Game::from_pgn(pgn).err().unwrap();
        assert_eq!(error("1. e4 e5 2. Ke3"), "Move 2 (Ke3) is not legal.");
        assert!(error("").contains("no"));
        assert!(error("[White \"A\"]\n\n*").contains("no moves"));
        assert!(error("[Variant \"Atomic\"]\n\n1. e4 *").contains("Atomic"));
    }

    #[test]
    fn supports_custom_starting_positions() {
        let game = Game::from_pgn("[FEN \"4k3/8/8/8/8/8/4P3/4K3 b - - 0 1\"]\n\n1... Kd7 2. e4 *")
            .unwrap();
        assert_eq!(game.plies.len(), 2);
    }

    #[test]
    fn reads_site_evaluations() {
        let game = Game::from_pgn(
            "1. f3 { [%eval -0.7] } e5 { [%eval -0.6,20] } 2. g4 { [%eval #-1] } Qh4# 0-1",
        )
        .unwrap();
        assert!(game.is_evaluated());
        assert_eq!(game.site_score(0), None);
        assert_eq!(game.site_score(1), Some(Score::Cp(70)));
        assert_eq!(game.site_score(2), Some(Score::Cp(-60)));
        assert_eq!(game.site_score(3), Some(Score::Mate(1)));
        assert_eq!(game.site_score(4), None);
    }
}
