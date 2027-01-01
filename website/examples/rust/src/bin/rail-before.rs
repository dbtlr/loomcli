use cookbook::trains::{arrivals, table};
use std::{env, process::ExitCode};

fn main() -> ExitCode {
    let mut args = env::args_os().skip(1);
    match args.next().as_deref().and_then(|word| word.to_str()) {
        Some("arrivals") => {
            let mut limit = 2;
            while let Some(option) = args.next() {
                let value = args
                    .next()
                    .and_then(|word| word.to_str()?.parse::<usize>().ok());
                match value {
                    Some(n @ 1..=2) if option == "--limit" => limit = n,
                    _ => {
                        eprintln!("rail: expected --limit 1 or 2");
                        return ExitCode::from(2);
                    }
                }
            }
            print!("{}", table(&arrivals(limit).collect::<Vec<_>>()));
            ExitCode::SUCCESS
        }
        Some("stations") => {
            println!("Zurich\nGeneva");
            ExitCode::SUCCESS
        }
        _ => {
            eprintln!("rail: unknown command");
            ExitCode::from(2)
        }
    }
}
