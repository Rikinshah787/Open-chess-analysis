//! Labels every move by how much of the mover's winning chances it kept.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use shakmaty::{Board, Chess, Color, Move, Position, Rank, Role, san::SanPlus, uci::UciMove};

use crate::{
    coach,
    game::{Game, fen, uci},
    material, openings, rating,
    score::{Score, accuracy, weighted_moves},
};

/// Winning chances a move may give away and still get the label.
/// The bands follow the "expected points" table chess.com documents publicly.
const EXCELLENT: f64 = 0.02;
const GOOD: f64 = 0.05;
const INACCURACY: f64 = 0.10;
const MISTAKE: f64 = 0.20;

/// Longest best line shown to the player, in plies.
const LINE_PLIES: usize = 10;

/// Engine output for one position, from the side to move's point of view.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct PositionEval {
    #[serde(default)]
    pub depth: u32,
    /// Best line first. Empty when the game is over in this position.
    #[serde(default)]
    pub lines: Vec<EngineLine>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct EngineLine {
    #[serde(flatten)]
    pub score: Score,
    /// Moves in UCI notation.
    pub pv: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Label {
    Brilliant,
    Great,
    Best,
    Excellent,
    Good,
    Book,
    Forced,
    Inaccuracy,
    Mistake,
    Miss,
    Blunder,
}

#[derive(Serialize)]
pub struct LineMove {
    pub san: String,
    pub uci: String,
    pub fen: String,
}

#[derive(Serialize)]
pub struct ReviewedMove {
    pub san: String,
    pub uci: String,
    pub label: Label,
    /// Winning chances given away, 0 to 1.
    pub loss: f64,
    pub comment: String,
    /// What the engine preferred, when that was something else.
    pub best: Option<Vec<LineMove>>,
    pub clock: Option<f64>,
    /// Seconds spent, when clocks are known.
    pub spent: Option<f64>,
}

#[derive(Serialize)]
pub struct PositionReport {
    pub fen: String,
    /// From White's point of view.
    #[serde(flatten)]
    pub score: Score,
    pub win: f64,
}

#[derive(Serialize)]
pub struct SideReport {
    pub accuracy: Option<f64>,
    pub rating: Option<rating::Estimate>,
    pub counts: BTreeMap<Label, u32>,
    pub phases: BTreeMap<&'static str, f64>,
}

#[derive(Serialize)]
pub struct Opening {
    pub eco: &'static str,
    pub name: &'static str,
}

#[derive(Serialize)]
pub struct Report {
    pub headers: BTreeMap<String, String>,
    pub opening: Option<Opening>,
    pub positions: Vec<PositionReport>,
    pub moves: Vec<ReviewedMove>,
    /// Indexes of the moves that decided the game, in order.
    pub moments: Vec<usize>,
    pub white: SideReport,
    pub black: SideReport,
}

pub fn review(game: &Game, evals: &[PositionEval]) -> Result<Report, String> {
    if evals.len() != game.positions.len() {
        return Err(format!(
            "Expected {} evaluations, got {}.",
            game.positions.len(),
            evals.len()
        ));
    }
    let scores = scores(game, evals)?;
    let book_plies = book_plies(game);
    let opening = opening_at(game, game.plies.len());

    let mut moves: Vec<ReviewedMove> = Vec::with_capacity(game.plies.len());
    // Winning chances the previous move threw away.
    let mut gift = 0.0;
    for (i, ply) in game.plies.iter().enumerate() {
        let pos = &game.positions[i];
        let lines = &evals[i].lines;
        let best_move = lines
            .first()
            .and_then(|l| l.pv.first())
            .and_then(|u| parse(pos, u));
        let is_best = best_move == Some(ply.mv);
        let best_win = scores[i].win();
        // The search before the move already covers the best move, so its score is
        // used as is: comparing two searches would only add noise.
        let after_win = if is_best {
            best_win
        } else {
            scores[i + 1].flip().win()
        };
        let loss = (best_win - after_win).max(0.0);

        let facts = Facts {
            pos,
            mv: ply.mv,
            is_best,
            loss,
            best_win,
            after_win,
            second_win: lines.get(1).map(|l| l.score.win()),
            gift,
            recapture: recapture(game, i),
            engine: !lines.is_empty(),
            missed_mate: matches!(scores[i], Score::Mate(n) if n > 0)
                && !matches!(scores[i + 1], Score::Mate(n) if n <= 0),
        };
        let sacrificed = facts.sacrificed();
        // The openings list also names blunders, such as Fool's Mate.
        let mate = game.positions[i + 1].is_checkmate();
        let label = if i < book_plies && loss <= INACCURACY && !mate {
            Label::Book
        } else {
            facts.label(sacrificed)
        };
        gift = loss;

        let best = (!is_best && !matches!(label, Label::Book | Label::Forced))
            .then(|| lines.first().map(|l| line(pos, &l.pv)))
            .flatten()
            .filter(|l| !l.is_empty());
        let comment = coach::comment(&coach::Context {
            label,
            before: pos,
            after: &game.positions[i + 1],
            mv: ply.mv,
            best: scores[i],
            result: scores[i + 1].flip(),
            best_san: best.as_ref().map(|l| l[0].san.as_str()),
            line: lines.first().map_or(&[], |l| l.pv.as_slice()),
            reply: evals[i + 1].lines.first().map_or(&[], |l| l.pv.as_slice()),
            recapture: facts.recapture,
            sacrificed,
            opening: opening_at(game, i + 1).map(|o| o.name),
        });
        moves.push(ReviewedMove {
            san: ply.san.clone(),
            uci: uci(ply.mv),
            label,
            loss,
            comment,
            best,
            clock: ply.clock,
            spent: spent(game, i),
        });
    }

    let positions: Vec<PositionReport> = game
        .positions
        .iter()
        .zip(&scores)
        .map(|(pos, &score)| {
            let score = if pos.turn() == Color::White {
                score
            } else {
                score.flip()
            };
            PositionReport {
                fen: fen(pos),
                score,
                win: score.win(),
            }
        })
        .collect();
    let wins: Vec<f64> = positions.iter().map(|p| p.win).collect();
    let white_starts = game.positions[0].turn() == Color::White;
    let weighted = weighted_moves(&wins, white_starts);
    let phases = phases(game);
    let seconds = estimated_seconds(game);
    let side = |color: Color| {
        let own: Vec<usize> = (0..moves.len())
            .filter(|&i| game.positions[i].turn() == color)
            .collect();
        let mut counts = BTreeMap::new();
        for &i in &own {
            *counts.entry(moves[i].label).or_default() += 1;
        }
        let total = accuracy(own.iter().map(|&i| weighted[i]));
        SideReport {
            accuracy: total,
            rating: total
                .filter(|_| moves.len() >= rating::MIN_PLIES)
                .map(|a| rating::estimate(a, seconds)),
            counts,
            phases: ["opening", "middlegame", "endgame"]
                .into_iter()
                .filter_map(|phase| {
                    let plies = own.iter().filter(|&&i| phases[i] == phase);
                    Some((phase, accuracy(plies.map(|&i| weighted[i]))?))
                })
                .collect(),
        }
    };
    let (white, black) = (side(Color::White), side(Color::Black));

    Ok(Report {
        headers: game.headers.clone(),
        opening,
        moments: moments(&moves),
        positions,
        moves,
        white,
        black,
    })
}

struct Facts<'a> {
    pos: &'a Chess,
    mv: Move,
    is_best: bool,
    loss: f64,
    best_win: f64,
    after_win: f64,
    second_win: Option<f64>,
    gift: f64,
    recapture: bool,
    /// Our engine has looked at this position, so the best move is known.
    engine: bool,
    missed_mate: bool,
}

impl Facts<'_> {
    /// The piece given up, if this is a sound sacrifice worth celebrating.
    fn sacrificed(&self) -> Option<Role> {
        let sound = self.loss <= EXCELLENT && self.after_win >= 0.5;
        let already_winning = self.second_win.is_some_and(|w| w > 0.9);
        (sound && !already_winning)
            .then(|| material::sacrifice(self.pos, self.mv))
            .flatten()
    }

    fn label(&self, sacrificed: Option<Role>) -> Label {
        if self.pos.legal_moves().len() == 1 {
            return Label::Forced;
        }
        if sacrificed.is_some() {
            return Label::Brilliant;
        }
        if self.is_best {
            // The only move that keeps the result, unless it was obvious.
            let only_move = self
                .second_win
                .is_some_and(|w| self.best_win - w >= INACCURACY && w < 0.9);
            let hopeless = self.best_win < 0.2;
            let obvious = self.recapture || self.mates() || self.wins_loose_piece();
            return if only_move && !hopeless && !obvious {
                Label::Great
            } else {
                Label::Best
            };
        }
        if self.loss > INACCURACY {
            // A chance the opponent just handed over (or a forced mate) that
            // slipped by, without ending up worse than before it.
            let before_gift = self.best_win - self.gift;
            let unpunished = self.gift >= INACCURACY && self.after_win >= before_gift - GOOD;
            if unpunished || (self.missed_mate && self.after_win >= 0.5) {
                return Label::Miss;
            }
        }
        match self.loss {
            // With only the site's evaluations, a move that loses nothing is
            // as good as the best one.
            l if !self.engine && l <= 0.0 => Label::Best,
            l if l <= EXCELLENT => Label::Excellent,
            l if l <= GOOD => Label::Good,
            l if l <= INACCURACY => Label::Inaccuracy,
            l if l <= MISTAKE => Label::Mistake,
            _ => Label::Blunder,
        }
    }

    fn mates(&self) -> bool {
        let mut next = self.pos.clone();
        next.play_unchecked(self.mv);
        next.is_checkmate()
    }

    /// Taking a piece that was simply left hanging.
    fn wins_loose_piece(&self) -> bool {
        self.mv.capture().is_some_and(|role| {
            let mut next = self.pos.clone();
            next.play_unchecked(self.mv);
            let won = -material::settled(&next) - material::balance(self.pos, self.pos.turn());
            won >= 3 && won >= material::value(role)
        })
    }
}

/// One score per position, from the side to move's point of view. The site's own
/// evaluations come first: servers search far deeper than a browser can.
fn scores(game: &Game, evals: &[PositionEval]) -> Result<Vec<Score>, String> {
    // Mixing two engines within a game would turn their differences into "mistakes".
    let trust_site = game.is_evaluated();
    game.positions
        .iter()
        .zip(evals)
        .enumerate()
        .map(|(i, (pos, eval))| {
            if pos.is_checkmate() {
                return Ok(Score::Mate(0));
            }
            if pos.is_game_over() {
                return Ok(Score::Cp(0));
            }
            let site = trust_site.then(|| game.site_score(i)).flatten();
            let ours = || eval.lines.first().map(|l| l.score);
            // Nobody evaluates the starting position; Lichess counts it as +0.15.
            let start = || (trust_site && i == 0).then_some(Score::Cp(15));
            site.or_else(ours)
                .or_else(start)
                .ok_or_else(|| format!("Position {i} has not been evaluated."))
        })
        .collect()
}

/// Whether move `i` takes back on the square where something was just taken.
fn recapture(game: &Game, i: usize) -> bool {
    i > 0 && game.plies[i - 1].mv.is_capture() && game.plies[i - 1].mv.to() == game.plies[i].mv.to()
}

/// Positions worth a longer look after a quick first pass: those around moves
/// that look like mistakes, or like the only good move.
pub fn second_look(game: &Game, evals: &[PositionEval]) -> Result<Vec<usize>, String> {
    let scores = scores(game, evals)?;
    let mut again = std::collections::BTreeSet::new();
    for (i, ply) in game.plies.iter().enumerate() {
        let lines = &evals[i].lines;
        let best = lines.first().and_then(|l| l.pv.first());
        let win = scores[i].win();
        if best.is_some_and(|b| parse(&game.positions[i], b) == Some(ply.mv)) {
            // The limits are a little wider than those of Label::Great.
            let only_move = lines
                .get(1)
                .is_some_and(|l| win - l.score.win() > 0.06 && l.score.win() < 0.92);
            if only_move && win > 0.17 && !recapture(game, i) {
                again.insert(i);
            }
        } else if win - scores[i + 1].flip().win() > 0.035 {
            again.extend([i, i + 1]);
        }
    }
    Ok(again
        .into_iter()
        .filter(|&i| !game.positions[i].is_game_over())
        .collect())
}

/// The biggest turning points: at most six, and only moves worth talking about.
fn moments(moves: &[ReviewedMove]) -> Vec<usize> {
    const MOST: usize = 6;
    let weight = |m: &ReviewedMove| match m.label {
        Label::Brilliant => 1.0,
        // Strong replies come after the mistakes that made them possible.
        Label::Great => 0.05,
        Label::Mistake | Label::Miss | Label::Blunder => m.loss,
        _ => 0.0,
    };
    let mut found: Vec<usize> = (0..moves.len())
        .filter(|&i| weight(&moves[i]) > 0.0)
        .collect();
    found.sort_by(|&a, &b| weight(&moves[b]).total_cmp(&weight(&moves[a])));
    found.truncate(MOST);
    found.sort_unstable();
    found
}

pub fn parse(pos: &Chess, uci: &str) -> Option<Move> {
    uci.parse::<UciMove>().ok()?.to_move(pos).ok()
}

fn line(pos: &Chess, pv: &[String]) -> Vec<LineMove> {
    let mut pos = pos.clone();
    let mut out = Vec::new();
    for text in pv.iter().take(LINE_PLIES) {
        let Some(m) = parse(&pos, text) else { break };
        let san = SanPlus::from_move_and_play_unchecked(&mut pos, m).to_string();
        out.push(LineMove {
            san,
            uci: uci(m),
            fen: fen(&pos),
        });
    }
    out
}

fn from_standard_start(game: &Game) -> bool {
    game.positions[0] == Chess::default()
}

fn book_plies(game: &Game) -> usize {
    if !from_standard_start(game) {
        return 0;
    }
    game.positions[1..]
        .iter()
        .take_while(|p| openings::book().contains(p))
        .count()
}

/// The most specific opening name reached within the first `plies` moves.
fn opening_at(game: &Game, plies: usize) -> Option<Opening> {
    if !from_standard_start(game) {
        return None;
    }
    game.positions[..=plies]
        .iter()
        .rev()
        .find_map(|p| openings::book().name(p))
        .map(|(eco, name)| Opening { eco, name })
}

fn time_control(game: &Game) -> Option<(f64, f64)> {
    let control = game.headers.get("TimeControl")?;
    let (base, increment) = control.split_once('+').unwrap_or((control, "0"));
    Some((base.parse().ok()?, increment.parse().ok()?))
}

/// Lichess's measure of game speed: base time plus 40 increments.
fn estimated_seconds(game: &Game) -> Option<f64> {
    time_control(game).map(|(base, inc)| base + 40.0 * inc)
}

fn spent(game: &Game, i: usize) -> Option<f64> {
    let (base, inc) = time_control(game)?;
    let now = game.plies[i].clock?;
    let before = match i.checked_sub(2) {
        Some(j) => game.plies[j].clock?,
        None => base,
    };
    Some((before + inc - now).max(0.0))
}

/// The phase each move was played in.
fn phases(game: &Game) -> Vec<&'static str> {
    let mut phase = "opening";
    game.positions
        .iter()
        .map(|pos| {
            let board = pos.board();
            let pieces = (board.occupied() & !board.pawns() & !board.kings()).count();
            if pieces <= 6 {
                phase = "endgame";
            } else if phase == "opening" && (pieces <= 10 || developed(board)) {
                phase = "middlegame";
            }
            phase
        })
        .collect()
}

/// Either side has mostly left its back rank.
fn developed(board: &Board) -> bool {
    [(Color::White, Rank::First), (Color::Black, Rank::Eighth)]
        .into_iter()
        .any(|(color, rank)| {
            (board.by_color(color) & shakmaty::Bitboard::from_rank(rank)).count() < 4
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// One evaluation per position: `(cp, best move, second cp)`.
    fn evals(list: &[(i32, &str, i32)]) -> Vec<PositionEval> {
        list.iter()
            .map(|&(cp, best, second)| PositionEval {
                depth: 20,
                lines: vec![
                    EngineLine {
                        score: Score::Cp(cp),
                        pv: vec![best.into()],
                    },
                    EngineLine {
                        score: Score::Cp(second),
                        pv: vec![],
                    },
                ],
            })
            .collect()
    }

    fn labels(pgn: &str, list: &[(i32, &str, i32)]) -> Vec<Label> {
        let game = Game::from_pgn(pgn).unwrap();
        review(&game, &evals(list))
            .unwrap()
            .moves
            .iter()
            .map(|m| m.label)
            .collect()
    }

    // A rook each, out of each other's way: quiet, and never in the book.
    const ROOKS: &str = "[FEN \"4k2r/8/8/8/8/8/8/R3K3 w - - 0 1\"]\n\n";

    #[test]
    fn labels_follow_the_winning_chances_lost() {
        // Scores are from the side to move, so the one after the move is negated.
        for (after, label) in [
            (0, Label::Excellent),
            (30, Label::Good),
            (80, Label::Inaccuracy),
            (150, Label::Mistake),
            (400, Label::Blunder),
        ] {
            let pgn = format!("{ROOKS}1. Kd2 *");
            assert_eq!(
                labels(&pgn, &[(0, "e1e2", 0), (after, "h8h1", 0)]),
                [label],
                "{after}"
            );
        }
    }

    #[test]
    fn the_only_good_move_is_great() {
        let pgn = format!("{ROOKS}1. Kd2 *");
        assert_eq!(
            labels(&pgn, &[(0, "e1d2", -300), (0, "e8e7", 0)]),
            [Label::Great]
        );
        assert_eq!(
            labels(&pgn, &[(0, "e1d2", -20), (0, "e8e7", 0)]),
            [Label::Best]
        );
    }

    #[test]
    fn a_wasted_gift_is_a_miss() {
        // White blunders, Black does not notice, and the game is level again.
        let pgn = format!("{ROOKS}1. Kd2 Kd7 *");
        let played = labels(&pgn, &[(0, "e1e2", 0), (500, "h8h1", 0), (0, "a1a8", 0)]);
        assert_eq!(played, [Label::Blunder, Label::Miss]);
        // Falling below the level before the gift is a blunder of its own.
        let played = labels(&pgn, &[(0, "e1e2", 0), (500, "h8h1", 0), (500, "a1a8", 0)]);
        assert_eq!(played, [Label::Blunder, Label::Blunder]);
    }

    #[test]
    fn a_sound_queen_sacrifice_is_brilliant() {
        let pgn = "[FEN \"rn1qkbnr/ppp2p1p/3p2p1/4p3/2B1P1b1/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 0 5\"]\n\n5. Nxe5 *";
        let sound = labels(pgn, &[(250, "f3e5", 40), (-250, "d6e5", -300)]);
        assert_eq!(sound, [Label::Brilliant]);
        let unsound = labels(pgn, &[(50, "h2h3", 40), (600, "g4d1", 0)]);
        assert_eq!(unsound, [Label::Blunder]);
        let pointless = labels(pgn, &[(900, "f3e5", 850), (-900, "d6e5", -950)]);
        assert_ne!(pointless, [Label::Brilliant]);
    }

    #[test]
    fn checkmate_needs_no_evaluation() {
        let game = Game::from_pgn("1. f3 e5 2. g4 Qh4# 0-1").unwrap();
        let mut list = evals(&[
            (0, "e2e4", 0),
            (30, "e7e5", 0),
            (-30, "e2e4", -40),
            (0, "d8h4", 0),
        ]);
        list[3].lines[0].score = Score::Mate(1);
        list.push(PositionEval::default());
        let report = review(&game, &list).unwrap();
        let mate = report.moves.last().unwrap();
        assert_eq!(mate.comment, "Checkmate.");
        // Finding a mate in one is no feat, even as the only winning move.
        assert_eq!(mate.label, Label::Best);
        assert_eq!(report.moves[2].label, Label::Blunder);
        assert_eq!(
            report.moves[2].comment,
            "Allows a forced mate in 1. e4 was best."
        );
        assert!(report.positions.last().unwrap().win < 0.05);
    }

    #[test]
    fn key_moments_put_mistakes_before_the_replies_to_them() {
        let pgn = "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 *";
        let game = Game::from_pgn(pgn).unwrap();
        let list = evals(&[(0, "e2e4", 0); 11]);
        let mut moves = review(&game, &list).unwrap().moves;
        for (i, m) in moves.iter_mut().enumerate() {
            m.label = if i < 6 { Label::Great } else { Label::Best };
        }
        (moves[8].label, moves[8].loss) = (Label::Mistake, 0.11);
        (moves[9].label, moves[9].loss) = (Label::Brilliant, 0.0);
        assert_eq!(moments(&moves), [0, 1, 2, 3, 8, 9]);
    }

    #[test]
    fn missing_evaluations_are_an_error() {
        let game = Game::from_pgn("1. e4 e5 *").unwrap();
        assert!(review(&game, &[]).is_err());
        assert!(review(&game, &vec![PositionEval::default(); 3]).is_err());
    }

    #[test]
    fn site_evaluations_give_a_report_without_our_engine() {
        let pgn = "1. f3 { [%eval -0.7] } e5 { [%eval -0.6] } 2. g4 { [%eval #-1] } Qh4# 0-1";
        let game = Game::from_pgn(pgn).unwrap();
        let none = vec![PositionEval::default(); 5];
        let report = review(&game, &none).unwrap();
        assert_eq!(report.moves[2].label, Label::Blunder);
        assert_eq!(report.moves[3].label, Label::Best);
        assert_eq!(report.moments, [2]);
        assert!(report.moves[2].best.is_none());
    }

    #[test]
    fn site_evaluations_win_over_ours_only_when_complete() {
        let quick = evals(&[(0, "e2e4", 0), (0, "e7e5", 0), (0, "g1f3", 0)]);
        let partly = Game::from_pgn("1. e4 { [%eval 3.0] } e5 *").unwrap();
        assert_eq!(
            review(&partly, &quick).unwrap().positions[1].score,
            Score::Cp(0)
        );
        let fully = Game::from_pgn("1. e4 { [%eval 3.0] } e5 { [%eval 2.0] } *").unwrap();
        assert_eq!(
            review(&fully, &quick).unwrap().positions[1].score,
            Score::Cp(300)
        );
    }

    #[test]
    fn doubtful_moves_get_a_second_look() {
        let game = Game::from_pgn(&format!("{ROOKS}1. Kd2 Kd7 *")).unwrap();
        let calm = evals(&[(0, "e1e2", 0), (0, "h8h1", 0), (0, "a1a8", 0)]);
        assert!(second_look(&game, &calm).unwrap().is_empty());
        let wild = evals(&[(0, "e1e2", 0), (300, "e8d7", 290), (-300, "a1a8", 0)]);
        assert_eq!(second_look(&game, &wild).unwrap(), [0, 1]);
        let only = evals(&[(0, "e1d2", -300), (0, "e8d7", 0), (0, "a1a8", 0)]);
        assert_eq!(second_look(&game, &only).unwrap(), [0]);
        // Taking back is never "great", so nothing depends on a closer look.
        let taken = Game::from_pgn("1. e4 d5 2. exd5 Qxd5 *").unwrap();
        let list = evals(&[
            (0, "e2e4", 0),
            (0, "d7d5", 0),
            (0, "e4d5", 0),
            (0, "d8d5", -300),
            (0, "b1c3", 0),
        ]);
        assert!(second_look(&taken, &list).unwrap().is_empty());
    }
}
