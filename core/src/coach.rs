//! One or two plain sentences about a move, built only from facts the engine
//! line and the board support.

use shakmaty::{Chess, Color, Move, Position, Role, attacks, san::SanPlus};

use crate::{
    material,
    review::{Label, parse},
    score::Score,
};

pub struct Context<'a> {
    pub label: Label,
    pub before: &'a Chess,
    pub after: &'a Chess,
    pub mv: Move,
    /// Score with best play, for the mover.
    pub best: Score,
    /// Score after the move, for the mover.
    pub result: Score,
    pub best_san: Option<&'a str>,
    /// The engine's best line before the move, in UCI. Empty when unknown.
    pub line: &'a [String],
    /// The opponent's best line after the move, in UCI.
    pub reply: &'a [String],
    pub recapture: bool,
    pub sacrificed: Option<Role>,
    /// Name of the opening reached so far.
    pub opening: Option<&'a str>,
}

impl Context<'_> {
    fn mover(&self) -> Color {
        self.before.turn()
    }

    fn was(&self) -> String {
        standing(self.best, self.mover())
    }

    fn now(&self) -> String {
        standing(self.result, self.mover())
    }
}

pub fn comment(c: &Context) -> String {
    if c.after.is_checkmate() {
        return "Checkmate.".into();
    }
    match c.label {
        Label::Book => match c.opening {
            Some(name) => format!("Opening theory: {name}."),
            None => "Opening theory.".into(),
        },
        Label::Forced => "The only legal move.".into(),
        Label::Brilliant => {
            let piece = c.sacrificed.map_or("piece", name);
            format!("Gives up the {piece}, and it works: {}.", c.now())
        }
        Label::Great => match achievement(c) {
            Some(what) => format!("The only good move: it {what}.{}", outcome(c)),
            None => format!(
                "The only good move here; everything else is clearly worse. {}.",
                capitalize(&c.now())
            ),
        },
        Label::Best => match achievement(c) {
            Some(what) => format!("The best move: it {what}.{}", outcome(c)),
            None if c.recapture => format!("Takes back, and rightly so. {}.", capitalize(&c.now())),
            None => format!("The best move. {}.", capitalize(&c.now())),
        },
        Label::Excellent => format!(
            "Almost as strong as the best move. {}.",
            capitalize(&c.now())
        ),
        Label::Good => with_best("A reasonable move, but there was a slightly better one.", c),
        Label::Miss => missed(c).unwrap_or_else(|| problem(c)),
        Label::Inaccuracy | Label::Mistake | Label::Blunder => problem(c),
    }
}

/// How things stand now, unless the comment has already said it is mate.
fn outcome(c: &Context) -> String {
    if matches!(c.best, Score::Mate(n) if n > 0) {
        return String::new();
    }
    format!(" {}.", capitalize(&c.now()))
}

/// What a good move does, when that is concrete enough to say.
fn achievement(c: &Context) -> Option<String> {
    if let Score::Mate(n) = c.best
        && n > 0
    {
        return Some(format!("forces mate in {n}"));
    }
    if c.recapture {
        return None;
    }
    tactic(c.before, c.line, material::balance(c.before, c.mover()))
}

/// For a chance that went by: what was there to be had.
fn missed(c: &Context) -> Option<String> {
    let best = c.best_san?;
    if matches!(c.best, Score::Mate(n) if n > 0) {
        return None; // problem() has the words for a missed mate
    }
    let what = tactic(c.before, c.line, material::balance(c.before, c.mover()))?;
    Some(format!("Missed {best}, which {what}. Now {}.", c.now()))
}

fn problem(c: &Context) -> String {
    if let Score::Mate(n) = c.result
        && n < 0
        && !matches!(c.best, Score::Mate(m) if m <= 0)
    {
        return with_best(&format!("Allows a forced mate in {}.", -n), c);
    }
    if let Score::Mate(n) = c.best
        && n > 0
        && !matches!(c.result, Score::Mate(m) if m > 0)
    {
        let start = c
            .best_san
            .map(|s| format!(", starting with {s}"))
            .unwrap_or_default();
        return format!("There was a forced mate in {n}{start}.");
    }
    let before = material::balance(c.before, c.mover());
    if let Some(reply) = c.reply.first().and_then(|r| parse(c.after, r))
        && let Some(what) = tactic(c.after, c.reply, -before)
    {
        let san = SanPlus::from_move(c.after.clone(), reply);
        return with_best(&format!("Allows {san}, which {what}. Now {}.", c.now()), c);
    }
    if let Some(best) = c.best_san
        && let Some(what) = tactic(c.before, c.line, before)
    {
        return format!("Better was {best}, which {what}. Now {}.", c.now());
    }
    let text = match (c.was(), c.now()) {
        (was, now) if was == now => "Gives the opponent more than necessary.".into(),
        (was, now) => {
            let was = was
                .replacen(" is ", " was ", 1)
                .replacen(" has ", " had ", 1);
            format!("{} before this move. Now {now}.", capitalize(&was))
        }
    };
    with_best(&text, c)
}

/// How the first move of an engine line wins something, as words that follow
/// "which" or "it". `had` is the material balance to compare with, for the side
/// that starts the line. Says nothing unless the line really wins material.
fn tactic(start: &Chess, line: &[String], had: i32) -> Option<String> {
    let first = parse(start, line.first()?)?;
    let side = start.turn();
    let won = line_balance(start, line, side) - had;
    if won < 1 {
        return None;
    }
    let mut after = start.clone();
    after.play_unchecked(first);

    if let Some(role) = first.promotion() {
        return Some(format!("turns a pawn into a {}", name(role)));
    }
    if let Some(role) = first.capture().filter(|&r| r != Role::Pawn)
        && won >= material::value(role)
    {
        return Some(format!("wins the {} on {}", name(role), first.to()));
    }
    if won >= 2 {
        if let Some((a, b)) = fork(&after, first) {
            return Some(format!("forks the {} and the {}", name(a), name(b)));
        }
        if let Some(text) = lined_up(&after, first).or_else(|| discovered(start, &after, first)) {
            return Some(text);
        }
    }
    let what = match won {
        1 => "a pawn",
        2 => "two pawns' worth of material",
        3 | 4 => "a piece",
        5..=8 => "a lot of material",
        _ => "decisive material",
    };
    Some(format!("wins {what}"))
}

/// Two enemy pieces on one line with the bishop, rook or queen that just moved.
fn lined_up(pos: &Chess, mv: Move) -> Option<String> {
    let board = pos.board();
    let from = mv.to();
    let piece = board.piece_at(from)?;
    if !matches!(piece.role, Role::Bishop | Role::Rook | Role::Queen) {
        return None;
    }
    let enemies = board.by_color(!piece.color);
    let seen = attacks::attacks(from, piece, board.occupied());
    (seen & enemies).into_iter().find_map(|front| {
        // Take the front piece away and see what stands behind it.
        let mut without = board.occupied();
        without.discard(front);
        let behind = (attacks::attacks(from, piece, without) & !seen & enemies)
            .into_iter()
            .find(|&sq| attacks::aligned(from, front, sq))?;
        let (front_role, back_role) = (board.role_at(front)?, board.role_at(behind)?);
        let worth = |r: Role| {
            if r == Role::King {
                100
            } else {
                material::value(r)
            }
        };
        if front_role == Role::Pawn || worth(back_role) < 3 {
            None
        } else if worth(back_role) > worth(front_role) && worth(back_role) >= 9 {
            Some(format!(
                "pins the {} on {front} to the {}",
                name(front_role),
                name(back_role)
            ))
        } else if worth(front_role) > worth(back_role) && worth(front_role) >= 5 {
            Some(format!(
                "skewers the {} and the {} behind it",
                name(front_role),
                name(back_role)
            ))
        } else {
            None
        }
    })
}

/// A move that opens a line for the piece behind it.
fn discovered(before: &Chess, after: &Chess, mv: Move) -> Option<String> {
    let us = before.turn();
    let targets = after.board().by_color(!us);
    let attackers = |pos: &Chess, sq| {
        let mut found = pos.board().attacks_to(sq, us, pos.board().occupied());
        found.discard(mv.to());
        if let Some(from) = mv.from() {
            found.discard(from);
        }
        found
    };
    targets
        .into_iter()
        .filter(|&sq| !(attackers(after, sq) & !attackers(before, sq)).is_empty())
        .filter_map(|sq| after.board().role_at(sq))
        .find(|&role| role == Role::King || material::value(role) >= 5)
        .map(|role| format!("uncovers an attack on the {}", name(role)))
}

/// Material for `us` at the last quiet point of an engine line.
fn line_balance(start: &Chess, pv: &[String], us: Color) -> i32 {
    let mut pos = start.clone();
    let mut settled = material::balance(&pos, us);
    for (i, text) in pv.iter().take(10).enumerate() {
        let Some(m) = parse(&pos, text) else { break };
        pos.play_unchecked(m);
        let more_to_come = pv
            .get(i + 1)
            .and_then(|t| parse(&pos, t))
            .is_some_and(|m| m.is_capture());
        // The opponent moves first in this line, so stop only after our answer.
        if !more_to_come && i % 2 == 1 {
            settled = material::balance(&pos, us);
        }
    }
    settled
}

/// Two targets hit at once by the piece that just moved: the king, a more
/// valuable piece, or an undefended one.
fn fork(pos: &Chess, mv: Move) -> Option<(Role, Role)> {
    let board = pos.board();
    let from = mv.to();
    let piece = board.piece_at(from)?;
    let mut targets: Vec<Role> = (attacks::attacks(from, piece, board.occupied())
        & board.by_color(!piece.color))
    .into_iter()
    .filter_map(|sq| {
        let role = board.role_at(sq)?;
        let loose = (board.attacks_to(sq, !piece.color, board.occupied())
            & !shakmaty::Bitboard::from_square(sq))
        .is_empty();
        let worth_it = role == Role::King
            || material::value(role) > material::value(piece.role)
            || (loose && role != Role::Pawn);
        worth_it.then_some(role)
    })
    .collect();
    targets.sort_by_key(|&r| {
        if r == Role::King {
            -100
        } else {
            -material::value(r)
        }
    });
    match targets[..] {
        [a, b, ..] => Some((a, b)),
        _ => None,
    }
}

fn with_best(text: &str, c: &Context) -> String {
    match c.best_san {
        Some(san) => format!("{text} {san} was best."),
        None => text.into(),
    }
}

fn name(role: Role) -> &'static str {
    role.name()
}

fn standing(score: Score, mover: Color) -> String {
    let (side, verdict) = match score {
        Score::Mate(n) if n > 0 => (mover, "has a forced mate"),
        Score::Mate(_) => (!mover, "has a forced mate"),
        Score::Cp(cp) => {
            let side = if cp > 0 { mover } else { !mover };
            match cp.abs() {
                0..70 => return "the game is about equal".into(),
                70..200 => (side, "is slightly better"),
                200..500 => (side, "is much better"),
                _ => (side, "is winning"),
            }
        }
    };
    format!("{} {verdict}", capitalize(&side.to_string()))
}

fn capitalize(text: &str) -> String {
    let mut chars = text.chars();
    chars
        .next()
        .map_or_else(String::new, |c| c.to_uppercase().chain(chars).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use shakmaty::{CastlingMode, fen::Fen};

    fn position(fen: &str) -> Chess {
        let fen: Fen = fen.parse().unwrap();
        fen.into_position(CastlingMode::Standard).unwrap()
    }

    fn line(moves: &str) -> Vec<String> {
        moves.split_whitespace().map(str::to_owned).collect()
    }

    /// What the first move of `moves` achieves.
    fn does(fen: &str, moves: &str) -> Option<String> {
        let pos = position(fen);
        // A line that stops being legal would silently test less than it says.
        let mut check = pos.clone();
        for uci in line(moves) {
            let m = parse(&check, &uci).unwrap_or_else(|| panic!("{uci} is not legal"));
            check.play_unchecked(m);
        }
        tactic(&pos, &line(moves), material::balance(&pos, pos.turn()))
    }

    #[test]
    fn names_tactics() {
        let cases = [
            (
                "r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1",
                "b5c7 e8d7 c7a8 d7c6",
                "forks the king and the rook",
            ),
            (
                "4k3/8/2n5/8/8/8/4B3/4K3 w - - 0 1",
                "e2b5 e8d7 b5c6 d7e6",
                "pins the knight on c6 to the king",
            ),
            (
                "4k3/8/8/3r4/8/8/8/3QK3 w - - 0 1",
                "d1d5 e8e7",
                "wins the rook on d5",
            ),
            (
                "7k/P7/8/8/8/8/8/K7 w - - 0 1",
                "a7a8q h8h7",
                "turns a pawn into a queen",
            ),
            (
                "7r/6k1/8/8/8/8/3B4/6K1 w - - 0 1",
                "d2c3 g7g6 c3h8 g6h7",
                "skewers the king and the rook behind it",
            ),
            (
                "3qk3/8/8/8/3N4/8/8/3RK3 w - - 0 1",
                "d4c6 d8d1 e1d1 e8d7",
                "uncovers an attack on the queen",
            ),
            (
                "q3k3/8/8/8/4N3/8/6B1/4K3 w - - 0 1",
                "e4c5 e8e7 g2a8 e7d6",
                "uncovers an attack on the queen",
            ),
        ];
        for (fen, moves, expected) in cases {
            assert_eq!(
                does(fen, moves).unwrap_or_default(),
                expected,
                "{fen} {moves}"
            );
        }
    }

    fn explain(
        label: Label,
        fen: &str,
        played: &str,
        scores: (Score, Score),
        reply: &str,
    ) -> String {
        let before = position(fen);
        let mv = parse(&before, played).unwrap();
        let mut after = before.clone();
        after.play_unchecked(mv);
        comment(&Context {
            label,
            before: &before,
            after: &after,
            mv,
            best: scores.0,
            result: scores.1,
            best_san: None,
            line: &[],
            reply: &line(reply),
            recapture: false,
            sacrificed: None,
            opening: None,
        })
    }

    #[test]
    fn explains_blunders() {
        let fen = "4k3/8/8/r7/8/8/8/3QK3 b - - 0 1";
        let bad = |scores, reply| explain(Label::Blunder, fen, "a5d5", scores, reply);
        assert_eq!(
            bad((Score::Cp(-300), Score::Cp(-900)), "d1d5 e8e7"),
            "Allows Qxd5, which wins the rook on d5. Now White is winning."
        );
        assert_eq!(
            bad((Score::Cp(0), Score::Mate(-3)), ""),
            "Allows a forced mate in 3."
        );
        assert_eq!(
            bad((Score::Mate(2), Score::Cp(0)), ""),
            "There was a forced mate in 2."
        );
        assert_eq!(
            bad((Score::Cp(0), Score::Cp(-300)), ""),
            "The game was about equal before this move. Now White is much better."
        );
    }

    #[test]
    fn taking_back_is_not_winning_material() {
        // White has just taken on d5; the recapture only restores the balance.
        let fen = "3rk3/8/8/3R4/8/8/8/4K3 b - - 0 1";
        let text = explain(
            Label::Best,
            fen,
            "d8d5",
            (Score::Cp(900), Score::Cp(900)),
            "",
        );
        assert_eq!(text, "The best move. Black is winning.");
    }
}
