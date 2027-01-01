use serde::Serialize;

#[derive(Serialize)]
pub struct Train {
    time: &'static str,
    train: &'static str,
    from: &'static str,
    track: &'static str,
}

pub fn arrivals(limit: usize) -> impl Iterator<Item = Train> {
    [
        Train {
            time: "09:05",
            train: "IR 13",
            from: "Chur",
            track: "7",
        },
        Train {
            time: "09:11",
            train: "IC 1",
            from: "Geneva",
            track: "12",
        },
    ]
    .into_iter()
    .take(limit)
}

pub fn table(rows: &[Train]) -> String {
    let mut text = String::from("TIME   TRAIN  FROM    TRACK\n");
    for row in rows {
        text.push_str(&format!(
            "{}  {:7}{:8}{}\n",
            row.time, row.train, row.from, row.track
        ));
    }
    text
}
