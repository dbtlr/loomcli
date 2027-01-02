// The router reads args_os and returns the selected branch's exit status from main.
use std::process::{Command, Output};
const OLD: &str = env!("CARGO_BIN_EXE_rail-before");
const NEW: &str = env!("CARGO_BIN_EXE_rail");

fn call(bin: &str, args: &[&str]) -> Output {
    Command::new(bin).args(args).env_clear().output().unwrap()
}

#[test]
fn the_old_router_keeps_stations_and_the_migrated_command_keeps_its_table() {
    for args in [
        &["stations"][..],
        &["arrivals"],
        &["arrivals", "--limit", "1"],
        &["arrivals", "--limit", "1", "--limit", "2"],
        &["unknown"],
    ] {
        let old = call(OLD, args);
        let new = call(NEW, args);
        assert_eq!(old, new, "{args:?}");
    }
    let trains = call(NEW, &["arrivals", "--limit", "2"]);
    assert!(trains.status.success());
    assert!(trains.stderr.is_empty());
    assert_eq!(
        trains.stdout,
        b"TIME   TRAIN  FROM    TRACK\n09:05  IR 13  Chur    7\n09:11  IC 1   Geneva  12\n"
    );
    let stations = call(NEW, &["stations"]);
    assert_eq!(stations.stdout, b"Zurich\nGeneva\n");
}

#[test]
fn the_new_format_is_explicit_and_an_invalid_limit_still_fails() {
    let json = call(
        NEW,
        &[
            "arrivals",
            "--limit",
            "1",
            "--format",
            "jsonl",
            "--fields",
            "time,track",
        ],
    );
    assert!(json.status.success());
    assert_eq!(json.stdout, b"{\"time\":\"09:05\",\"track\":\"7\"}\n");
    assert!(json.stderr.is_empty());
    let args = ["arrivals", "--limit", "3"];
    let old = call(OLD, &args);
    let new = call(NEW, &args);
    for result in [&old, &new] {
        assert_eq!(result.status.code(), Some(2));
        assert!(result.stdout.is_empty());
        assert!(String::from_utf8_lossy(&result.stderr).contains("--limit"));
    }
    assert_ne!(old.stderr, new.stderr);
}
