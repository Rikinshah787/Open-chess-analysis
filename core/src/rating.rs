//! A rough rating estimate from one game's accuracy.
//!
//! Linear fits of rating on accuracy over 35,882 player-games from the November
//! 2026 Lichess database (`examples/calibrate.rs` reproduces the data). One game
//! says little about strength: accuracy explains only 3% (bullet) to 12% (rapid)
//! of the variation, so the typical error is large and shown next to the number.

use serde::Serialize;

/// Shorter games are mostly opening theory.
pub const MIN_PLIES: usize = 20;

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Estimate {
    pub rating: u32,
    /// Mean absolute error of the fit.
    pub margin: u32,
}

struct Fit {
    accuracy: f64,
    rating: f64,
    slope: f64,
    margin: u32,
}

/// `seconds` is base time plus 40 increments, as Lichess defines game speed.
pub fn estimate(accuracy: f64, seconds: Option<f64>) -> Estimate {
    let fit = match seconds {
        Some(s) if s < 180.0 => Fit {
            accuracy: 71.4,
            rating: 1645.0,
            slope: 4.8,
            margin: 350,
        },
        Some(s) if s < 480.0 => Fit {
            accuracy: 74.0,
            rating: 1621.0,
            slope: 8.7,
            margin: 350,
        },
        _ => Fit {
            accuracy: 72.3,
            rating: 1468.0,
            slope: 8.1,
            margin: 300,
        },
    };
    let rating = fit.rating + fit.slope * (accuracy - fit.accuracy);
    Estimate {
        rating: (rating / 50.0).round() as u32 * 50,
        margin: fit.margin,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn better_play_means_a_higher_estimate() {
        for seconds in [Some(60.0), Some(300.0), Some(900.0), None] {
            let (low, high) = (estimate(40.0, seconds), estimate(95.0, seconds));
            assert!(low.rating < high.rating);
            assert!(low.rating >= 1000 && high.rating <= 1900);
        }
    }
}
