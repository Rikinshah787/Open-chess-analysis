//! Turning engine scores into winning chances, and winning chances into accuracy.
//! The formulas are the ones Lichess publishes: <https://lichess.org/page/accuracy>.

use serde::{Deserialize, Serialize};

/// An engine score from the side to move's point of view.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Score {
    Cp(i32),
    /// Moves until mate. Zero or negative: the side to move gets mated.
    Mate(i32),
}

impl Score {
    pub fn flip(self) -> Score {
        match self {
            Score::Cp(cp) => Score::Cp(-cp),
            // "Mated in 0" becomes "delivered mate", which has no sign of its own.
            Score::Mate(0) => Score::Mate(1),
            Score::Mate(n) => Score::Mate(-n),
        }
    }

    /// Centipawns with mates and huge scores capped at ±1000.
    pub fn capped_cp(self) -> i32 {
        match self {
            Score::Cp(cp) => cp.clamp(-1000, 1000),
            Score::Mate(n) if n > 0 => 1000,
            Score::Mate(_) => -1000,
        }
    }

    /// Winning chances between 0 and 1.
    pub fn win(self) -> f64 {
        1.0 / (1.0 + (-0.003_682_08 * f64::from(self.capped_cp())).exp())
    }
}

/// Accuracy (0-100) of one move, from the mover's winning chances (0-1).
pub fn move_accuracy(before: f64, after: f64) -> f64 {
    if after >= before {
        return 100.0;
    }
    let drop = (before - after) * 100.0;
    let raw =
        103.166_810_071_164_9 * (-0.043_544_153_867_539_51 * drop).exp() - 3.166_924_740_191_411;
    (raw + 1.0).clamp(0.0, 100.0)
}

/// Accuracy and weight of every move. Moves in volatile stretches weigh more.
///
/// `wins` are White's winning chances (0-1) for every position, the start
/// position included.
pub fn weighted_moves(wins: &[f64], white_starts: bool) -> Vec<(f64, f64)> {
    let moves = wins.len().saturating_sub(1);
    if moves == 0 {
        return Vec::new();
    }
    let percents: Vec<f64> = wins.iter().map(|w| w * 100.0).collect();
    let size = (moves / 10).clamp(2, 8).min(percents.len());

    let mut windows: Vec<&[f64]> = vec![&percents[..size]; size - 2];
    windows.extend(percents.windows(size));
    windows
        .iter()
        .take(moves)
        .enumerate()
        .map(|(i, window)| {
            let white = (i % 2 == 0) == white_starts;
            let (before, after) = if white {
                (wins[i], wins[i + 1])
            } else {
                (1.0 - wins[i], 1.0 - wins[i + 1])
            };
            (
                move_accuracy(before, after),
                std_dev(window).clamp(0.5, 12.0),
            )
        })
        .collect()
}

/// Accuracy of a set of moves: the mean of their weighted and harmonic means.
pub fn accuracy(moves: impl IntoIterator<Item = (f64, f64)>) -> Option<f64> {
    let moves: Vec<(f64, f64)> = moves.into_iter().collect();
    if moves.is_empty() {
        return None;
    }
    let weights: f64 = moves.iter().map(|(_, w)| w).sum();
    let weighted = moves.iter().map(|(a, w)| a * w).sum::<f64>() / weights;
    let harmonic = moves.len() as f64 / moves.iter().map(|(a, _)| 1.0 / a.max(1.0)).sum::<f64>();
    Some((weighted + harmonic) / 2.0)
}

/// Accuracy of a whole game for (white, black).
pub fn game_accuracy(wins: &[f64], white_starts: bool) -> (Option<f64>, Option<f64>) {
    let moves = weighted_moves(wins, white_starts);
    let first = moves.iter().copied().step_by(2);
    let second = moves.iter().copied().skip(1).step_by(2);
    if white_starts {
        (accuracy(first), accuracy(second))
    } else {
        (accuracy(second), accuracy(first))
    }
}

fn std_dev(xs: &[f64]) -> f64 {
    let mean = xs.iter().sum::<f64>() / xs.len() as f64;
    (xs.iter().map(|x| (x - mean).powi(2)).sum::<f64>() / xs.len() as f64).sqrt()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn winning_chances_are_symmetric() {
        assert!((Score::Cp(0).win() - 0.5).abs() < 1e-9);
        assert!((Score::Cp(250).win() + Score::Cp(-250).win() - 1.0).abs() < 1e-9);
        assert_eq!(Score::Mate(3).win(), Score::Cp(4000).win());
        assert_eq!(Score::Mate(0).win(), Score::Mate(-2).win());
        assert_eq!(Score::Mate(0).flip().win(), Score::Mate(1).win());
    }

    #[test]
    fn perfect_moves_score_100() {
        assert_eq!(move_accuracy(0.5, 0.5), 100.0);
        assert_eq!(move_accuracy(0.5, 0.7), 100.0);
        assert!(move_accuracy(0.9, 0.1) < 5.0);
    }

    #[test]
    fn short_games_do_not_panic() {
        assert_eq!(game_accuracy(&[0.5], true), (None, None));
        let (white, black) = game_accuracy(&[0.5, 0.5], true);
        assert_eq!((white, black), (Some(100.0), None));
        assert!(game_accuracy(&[0.5, 0.5, 0.4], false).1.is_some());
    }

    /// Lichess reports 90 / 90 for https://lichess.org/q7ZvsdUF with these evals.
    #[test]
    fn matches_lichess_accuracy() {
        let evals = include_str!("../tests/fixtures/q7ZvsdUF.evals.txt");
        let mut wins = vec![Score::Cp(15).win()];
        for pawns in evals.split_whitespace() {
            let pawns: f64 = pawns.parse().unwrap();
            wins.push(Score::Cp((pawns * 100.0).round() as i32).win());
        }
        assert_eq!(wins.len(), 126);
        let (white, black) = game_accuracy(&wins, true);
        assert_eq!(white.unwrap().round(), 90.0);
        assert_eq!(black.unwrap().round(), 90.0);

        // Lichess splits this game at plies 22 and 53, and reports each phase.
        let moves = weighted_moves(&wins, true);
        let phase = |plies: std::ops::Range<usize>, side: usize| {
            accuracy(plies.filter(|i| i % 2 == side).map(|i| moves[i]))
                .unwrap()
                .round()
        };
        let ours = [
            phase(0..22, 0),
            phase(0..22, 1),
            phase(22..53, 0),
            phase(22..53, 1),
            phase(53..125, 0),
            phase(53..125, 1),
        ];
        for (ours, lichess) in ours.into_iter().zip([98.0, 88.0, 81.0, 80.0, 91.0, 94.0]) {
            assert!((ours - lichess).abs() <= 5.0, "{ours} vs {lichess}");
        }
    }
}
