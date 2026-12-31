//! Prints `speed,elo,accuracy` per player for evaluated games in a Lichess
//! database dump. The fit in `rating.rs` comes from this output.
//!
//!   zstd -dc lichess_db_standard_rated_YYYY-MM.pgn.zst | cargo run --release --example calibrate

use std::io::{BufRead, stdin};

use open_chess_analysis_core::score::{Score, game_accuracy};

fn main() {
    let (mut white, mut black, mut seconds) = (None, None, None);
    for line in stdin().lock().lines().map_while(Result::ok) {
        let tag = |name: &str| {
            line.strip_prefix(&format!("[{name} \""))?
                .strip_suffix("\"]")
                .map(str::to_owned)
        };
        if line.starts_with("[Event ") {
            (white, black, seconds) = (None, None, None);
        } else if let Some(v) = tag("WhiteElo") {
            white = v.parse::<u32>().ok();
        } else if let Some(v) = tag("BlackElo") {
            black = v.parse::<u32>().ok();
        } else if let Some(v) = tag("TimeControl") {
            seconds = v
                .split_once('+')
                .and_then(|(b, i)| Some(b.parse::<f64>().ok()? + 40.0 * i.parse::<f64>().ok()?));
        } else if line.starts_with("1. ") && line.contains("[%eval ") {
            let (Some(w), Some(b), Some(s)) = (white, black, seconds) else {
                continue;
            };
            let mut wins = vec![Score::Cp(15).win()];
            wins.extend(line.split("[%eval ").skip(1).filter_map(|rest| {
                let text = rest.split_once(']')?.0;
                Some(match text.strip_prefix('#') {
                    Some(mate) => Score::Mate(mate.parse().ok()?).win(),
                    None => Score::Cp((text.parse::<f64>().ok()? * 100.0) as i32).win(),
                })
            }));
            if wins.len() < 21 {
                continue;
            }
            let (wa, ba) = game_accuracy(&wins, true);
            println!("{s},{w},{:.2}", wa.unwrap());
            println!("{s},{b},{:.2}", ba.unwrap());
        }
    }
}
