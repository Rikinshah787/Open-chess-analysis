//! Material counting with a small capture search, used to tell a real sacrifice
//! from an ordinary trade.

use shakmaty::{Chess, Color, Move, Position, Role};

pub fn value(role: Role) -> i32 {
    match role {
        Role::Pawn => 1,
        Role::Knight | Role::Bishop => 3,
        Role::Rook => 5,
        Role::Queen => 9,
        Role::King => 0,
    }
}

/// Material balance in pawns from `color`'s point of view.
pub fn balance(pos: &Chess, color: Color) -> i32 {
    Role::ALL
        .iter()
        .map(|&role| {
            let pieces = pos.board().by_role(role);
            let ours = (pieces & pos.board().by_color(color)).count() as i32;
            let theirs = (pieces & pos.board().by_color(!color)).count() as i32;
            (ours - theirs) * value(role)
        })
        .sum()
}

const MAX_DEPTH: u32 = 10;
const MAX_NODES: u32 = 4_000;

/// Material balance for the side to move once all worthwhile captures are done.
pub fn settled(pos: &Chess) -> i32 {
    let mut nodes = 0;
    search(pos, -100, 100, MAX_DEPTH, &mut nodes)
}

fn gain(m: Move) -> i32 {
    m.capture().map_or(0, value) + m.promotion().map_or(0, |r| value(r) - 1)
}

fn search(pos: &Chess, mut alpha: i32, beta: i32, depth: u32, nodes: &mut u32) -> i32 {
    *nodes += 1;
    let standing = balance(pos, pos.turn());
    if depth == 0 || *nodes > MAX_NODES {
        return standing;
    }
    let mut moves = pos.legal_moves();
    // In check there is no "do nothing" option, so every evasion is searched.
    let check = pos.is_check();
    if moves.is_empty() {
        return standing;
    }
    let mut best = -100;
    if !check {
        best = standing;
        if best >= beta {
            return best;
        }
        alpha = alpha.max(best);
        moves.retain(|m| m.is_capture() || m.promotion() == Some(Role::Queen));
    }
    moves.sort_by_key(|&m| (-gain(m), value(m.role())));
    for m in moves {
        let mut next = pos.clone();
        next.play_unchecked(m);
        best = best.max(-search(&next, -beta, -alpha, depth - 1, nodes));
        alpha = alpha.max(best);
        if alpha >= beta {
            break;
        }
    }
    best
}

/// The piece given up by `m`, if the move voluntarily offers at least the value
/// of an exchange and the opponent can really take it.
pub fn sacrifice(pos: &Chess, m: Move) -> Option<Role> {
    let us = pos.turn();
    let before = balance(pos, us);
    let mut after = pos.clone();
    after.play_unchecked(m);

    let kept = -settled(&after);
    if kept > before - 2 {
        return None;
    }
    // Which piece does the opponent win?
    let offered = after
        .capture_moves()
        .into_iter()
        .filter_map(|reply| {
            let role = reply.capture().filter(|&r| r != Role::Pawn)?;
            let mut next = after.clone();
            next.play_unchecked(reply);
            Some((settled(&next), -value(role), role))
        })
        .min_by_key(|&(ours, v, _)| (ours, v))
        .filter(|&(ours, _, _)| ours <= before - 2)
        .map(|(_, _, role)| role)?;

    // Losing the piece anyway is not a sacrifice.
    let avoidable = pos
        .legal_moves()
        .into_iter()
        .filter(|&other| other != m)
        .any(|other| {
            let mut next = pos.clone();
            next.play_unchecked(other);
            -settled(&next) >= kept + 2
        });
    avoidable.then_some(offered)
}

#[cfg(test)]
mod tests {
    use super::*;
    use shakmaty::{CastlingMode, fen::Fen, uci::UciMove};

    fn check(fen: &str, uci: &str) -> Option<Role> {
        let pos: Chess = fen
            .parse::<Fen>()
            .unwrap()
            .into_position(CastlingMode::Standard)
            .unwrap();
        let m = uci.parse::<UciMove>().unwrap().to_move(&pos).unwrap();
        sacrifice(&pos, m)
    }

    #[test]
    fn legals_mate_gives_up_the_queen() {
        let fen = "rn1qkbnr/ppp2p1p/3p2p1/4p3/2B1P1b1/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 0 5";
        assert_eq!(check(fen, "f3e5"), Some(Role::Queen));
    }

    #[test]
    fn greek_gift_gives_up_the_bishop() {
        let fen = "rnbq1rk1/pppn1ppp/4p3/3pP3/1b1P4/2NB1N2/PPP2PPP/R1BQK2R w KQ - 0 7";
        assert_eq!(check(fen, "d3h7"), Some(Role::Bishop));
    }

    #[test]
    fn trades_and_quiet_moves_are_not_sacrifices() {
        let trade = "r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4";
        assert_eq!(check(trade, "b5c6"), None);
        assert_eq!(check(trade, "b5a4"), None);
    }

    #[test]
    fn a_doomed_piece_is_not_a_sacrifice() {
        // The h8 knight is trapped; whatever White plays, it is lost.
        let fen = "6kN/6pp/8/8/8/8/8/K7 w - - 0 1";
        assert_eq!(check(fen, "a1b1"), None);
    }
}
