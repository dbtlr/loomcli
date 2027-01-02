//! Runs each scenario of the prompts' tests through the Rust crate on a mock terminal and prints what
//! it wrote to stderr, as a Blood function from a scenario's name to its bytes.

use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use loomcli_core::*;
use loomcli_prompts::views::*;
use loomcli_prompts::*;
use loomcli_testing::{KeyEntry, MockFields, MockTerminal, ProgramAnswer, ProgramCall, StreamName, mock_process};

type Act = Pin<Box<dyn Future<Output = Result<(), Error>> + Send>>;
type Scene = Arc<dyn Fn(Context) -> Act + Send + Sync>;

fn act<F, Fut>(f: F) -> Scene
where
    F: Fn(Context) -> Fut + Send + Sync + 'static,
    Fut: Future<Output = Result<(), Error>> + Send + 'static,
{
    Arc::new(move |ctx| Box::pin(f(ctx)))
}

#[derive(Clone, Copy)]
struct Port;
impl Validator for Port {
    type Output = u16;
    fn validate(&self, input: &str, _: &ValidationContext) -> Result<u16, Vec<Issue>> {
        input.parse().map_err(|_| vec![Issue::new("Expected a port number.")])
    }
}

fn theme() -> Plugin {
    Plugin::new("@fixture/theme").theme(
        ThemeMapping::new()
            .entry("dim", style().faint())
            .entry("highlight", style().underline())
            .entry("error", style().red())
            .entry("info", style().cyan())
            .entry("success", style().green())
            .entry("warning", style().yellow()),
    )
}

/// A terminal scenario: its width, rows, color, environment, argv and keys.
struct Place {
    columns: u16,
    rows: u16,
    color: bool,
    env: Vec<(&'static str, &'static str)>,
    argv: Vec<&'static str>,
    keys: Vec<Vec<&'static str>>,
}

fn place(keys: &[&[&'static str]]) -> Place {
    Place { columns: 40, rows: 24, color: false, env: vec![], argv: vec![], keys: keys.iter().map(|k| k.to_vec()).collect() }
}
impl Place {
    fn size(mut self, columns: u16, rows: u16) -> Self { self.columns = columns; self.rows = rows; self }
    fn color(mut self) -> Self { self.color = true; self }
    fn env(mut self, name: &'static str, value: &'static str) -> Self { self.env.push((name, value)); self }
    fn argv(mut self, words: &[&'static str]) -> Self { self.argv = words.to_vec(); self }
}

struct Recorder { entries: Vec<(String, String)> }

impl Recorder {
    fn add(&mut self, name: &str, text: String) {
        assert!(!self.entries.iter().any(|(own, _)| own == name), "{name} twice");
        self.entries.push((name.to_owned(), text));
    }

    fn scene(&mut self, name: &str, place: Place, scene: Scene) {
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().start_paused(true).build().unwrap();
        let text = runtime.block_on(async {
            let mut fields = MockFields::new().argv(place.argv.iter().copied()).env("TERM", "xterm");
            if place.color { fields = fields.env("FORCE_COLOR", "1"); } else { fields = fields.env("NO_COLOR", "1"); }
            for (name, value) in &place.env { fields = fields.env(name, value); }
            fields = fields.script("/bin/sh", |call: ProgramCall| async move {
                let file = call.args.get(3).cloned().unwrap_or_default();
                std::fs::write(file, "First\nSecond\n").unwrap();
                Ok(ProgramAnswer::new())
            });
            fields = fields.env("TMPDIR", std::env::temp_dir().to_str().unwrap()).tmpdir(std::env::temp_dir());
            let keys: Vec<KeyEntry> = place.keys.iter().map(|reads| KeyEntry::reads(reads.iter().copied())).collect();
            let mock = mock_process(fields.terminal(
                MockTerminal::new(place.columns, place.rows).streams([StreamName::Stderr]).keys(keys),
            ));
            let plugins = if place.color { vec![theme()] } else { vec![] };
            let policy = if place.color { RenderingPolicy::new() } else { RenderingPolicy::new().modifiers(Switch::Never) };
            let app = Application::new("ask")
                .plugins(plugins)
                .rendering(policy)
                .option("pick", Opt::string())
                .option("tag", Opt::string().multiple())
                .action(move |ctx: Context| scene(ctx));
            let code = app.run(RunOptions::new().process(Arc::clone(&mock) as _)).await.get();
            for _ in 0..8 { tokio::task::yield_now().await; }
            format!("{}|{}|{}", code, mock.stdout_text().trim_end(), mock.stderr_text())
        });
        self.add(name, text);
    }
}

fn choices(names: &[&str]) -> Vec<Choice<String>> { names.iter().map(|n| Choice::text(*n)).collect() }

fn backends() -> SelectSettings<String> {
    SelectSettings::new("Backend", choices(&["sqlite"]))
        .separator("Hosted")
        .choice(Choice::new("postgres".to_owned(), "PostgreSQL").hint("needs a server"))
        .choice(Choice::new("neon".to_owned(), "Neon").disabled("needs an account"))
        .separator("")
        .choice(Choice::new("mysql".to_owned(), "mysql").hint("the other one"))
}
fn many() -> MultiselectSettings<String> {
    MultiselectSettings::new("Tags", choices(&["alpha", "beta", "gamma", "delta"]))
        .choice(Choice::text("blocked").disabled(""))
}
fn twelve() -> Vec<Choice<String>> { (1..=12).map(|n| Choice::text(format!("c{n}"))).collect() }
fn still(label: &str) -> ProgressSettings { ProgressSettings::new(label).spinner(Spinner::new(["◐"], 3_600_000)) }
async fn later(ms: u64) { tokio::time::sleep(Duration::from_millis(ms)).await }

fn typed(r: &mut Recorder) {
    let name = || act(|ctx| async move {
        let v = text(&ctx, TextSettings::new("Name").default("localhost"), Verbatim).await?;
        ctx.out.print(&v).await
    });
    let port = || act(|ctx| async move {
        let v = text(&ctx, TextSettings::new("Service port"), Port).await?;
        ctx.out.print(&v.to_string()).await
    });
    let two = || act(|ctx| async move {
        let a = text(&ctx, TextSettings::new("First"), Verbatim).await?;
        let b = text(&ctx, TextSettings::new("Second"), Verbatim).await?;
        ctx.out.print(&format!("{a},{b}")).await
    });
    let hidden = || act(|ctx| async move {
        let v = secret(&ctx, SecretSettings::new("Token"), Port).await?;
        ctx.out.print(&v.to_string()).await
    });
    r.scene("text default", place(&[&["\r"]]), name());
    r.scene("text edited", place(&[&["abcd\u{1b}[D\u{7f}X\r"]]), name());
    r.scene("text tab copies", place(&[&["\t!\r"]]), name());
    r.scene("text one key a read", place(&[&["a", "b", "\u{1b}", "[D", "c", "\r"]]), name());
    r.scene("text color", place(&[&["ab\r"]]).color(), name());
    r.scene("text issue", place(&[&["x\r\u{15}80\r"]]), port());
    r.scene("text issue color", place(&[&["x\r\u{15}80\r"]]).color(), port());
    r.scene("text narrow", place(&[&["postgres://db.local\u{1b}[H\u{1b}[C\r"]]).size(16, 24), name());
    r.scene("text wide characters", place(&[&["日本語e\u{301}👍🏽\u{1b}[D\u{7f}\r"]]).size(20, 24), name());
    r.scene("text escapes", place(&[&["a\u{e000}\u{202e}\r"]]), name());
    r.scene("text ctrl-c", place(&[&["ab", "\u{3}"]]), name());
    r.scene("text ctrl-d", place(&[&["\u{4}"]]), name());
    r.scene("text ctrl-backslash", place(&[&["\u{1c}"]]), name());
    r.scene("text ctrl-z", place(&[&["ab", "\u{1a}"], &["c\r"]]), name());
    r.scene("two texts", place(&[&["a\rb\r"]]), two());
    r.scene("secret", place(&[&["8080\r"]]), hidden());
    r.scene("secret issue", place(&[&["hunter2\r\u{15}80\r"]]), hidden());
    r.scene("secret ctrl-c", place(&[&["hunter2", "\u{3}"]]), hidden());
    for (label, default, keys) in [("none", None, "x\ry\r"), ("yes", Some(true), "\r"), ("no", Some(false), "\r")] {
        r.scene(&format!("confirm {label}"), place(&[&[if label == "none" { "x\r\u{7f}y\r" } else { keys }]]), act(move |ctx| async move {
            let mut s = ConfirmSettings::new("Deploy now?");
            if let Some(d) = default { s = s.default(d); }
            let v = confirm(&ctx, s).await?;
            ctx.out.print(&v.to_string()).await
        }));
    }
    for dumb in [("TERM", "dumb"), ("ACCESSIBLE", "1")] {
        r.scene(&format!("line ctrl-z {}", dumb.0), place(&[&["ab", "\u{1a}"], &["c\r"]]).env(dumb.0, dumb.1), name());
    }
    r.scene("line issue color", place(&[&["x\r80\r"]]).env("ACCESSIBLE", "1").color(), port());
    r.scene("line ctrl-c", place(&[&["ab", "\u{3}"]]).env("ACCESSIBLE", "1"), port());
    r.scene("line wide characters", place(&[&["ab\u{e002}👍🏽\u{7f}\u{7f}\u{1b}[Dc\r"]]).env("ACCESSIBLE", "1"), name());
}

fn lists(r: &mut Recorder) {
    let one = |s: fn() -> SelectSettings<String>| act(move |ctx| async move {
        let v = select(&ctx, s()).await?;
        ctx.out.print(&v).await
    });
    let some = |s: fn() -> MultiselectSettings<String>| act(move |ctx| async move {
        let v = multiselect(&ctx, s()).await?;
        ctx.out.print(&v.join(",")).await
    });


    r.scene("select", place(&[&["\u{1b}[B", "\u{1b}[B", "\u{1b}[B", "\u{1b}[A", "\r"]]).size(80, 24), one(backends));
    r.scene("select color", place(&[&["\u{1b}[B\r"]]).size(80, 24).color(), one(backends));
    r.scene("select default", place(&[&["\r"]]).size(80, 24), one(|| backends().default("mysql".to_owned())));
    r.scene("select search", place(&[&["zz\r\u{15}S", "Q\r"]]).size(80, 24), one(|| backends().search()));
    r.scene("select window", place(&[&["\u{1b}[F", "\u{1b}[A", "\u{1b}[H", "\u{e}\u{e}\u{e}\u{e}\u{e}\u{e}\u{e}", "\r"]]).size(80, 24), one(|| SelectSettings::new("Pick", twelve())));
    r.scene("select escape clears", place(&[&["my", "\u{1b}", "\r"]]).size(80, 24), one(|| backends().search()));
    r.scene("select ctrl-c", place(&[&["\u{3}"]]).size(80, 24), one(backends));
    for (c, rows) in [(80, 1), (80, 2), (80, 3), (80, 4), (80, 5), (30, 1), (30, 2), (30, 3), (20, 6), (12, 2), (5, 1), (3, 2), (1, 1)] {
        r.scene(&format!("select {c}x{rows}"), place(&[&["\u{1b}[B\r"]]).size(c, rows), one(backends));
        r.scene(&format!("multiselect {c}x{rows}"), place(&[&["\r \u{1b}[B \r"]]).size(c, rows), some(|| many().min(2)));
        r.scene(&format!("search {c}x{rows}"), place(&[&["z\r\u{3}"]]).size(c, rows), one(|| backends().search()));
    }
    r.scene("multiselect", place(&[&["\r \u{1b}[B\t\u{1b}[B \u{1b}[B\u{1b}[A\u{1b}[A \r"]]).size(80, 24), some(|| many().min(1).max(2)));
    r.scene("multiselect color", place(&[&[" \u{1b}[B\u{1b}[B\r"]]).size(80, 24).color(), some(|| many().max(1)));
    r.scene("multiselect none", place(&[&["\r"]]).size(80, 24), some(many));
    r.scene("multiselect search", place(&[&["\tbe\t\r"]]).size(80, 24), some(|| many().search()));
    r.scene("multiselect supplied", place(&[&["\r"]]).size(80, 24).argv(&["--tag", "gone", "--tag", "beta", "--tag", "blocked", "--tag", "alpha", "--tag", "beta"]), some(|| many().max(1).option("tag")));
    r.scene("select supplied", place(&[&["\r"]]).size(80, 24).argv(&["--pick", "neon"]), one(|| backends().option("pick")));
    let sourced = || act(|ctx| async move {
        let v = select(&ctx, SelectSettings::from_source("Country", |term: String, _| {
            Box::pin(async move {
                later(20).await;
                Ok(["Chile", "China", "Cuba"].iter().filter(|c| c.to_lowercase().contains(&term)).map(|c| Choice::text(*c).into()).collect())
            })
        }).option("pick")).await?;
        ctx.out.print(&v).await
    });
    r.scene("source", place(&[&["h\r"]]).size(80, 24), sourced());
    r.scene("source supplied", place(&[&["\r"]]).size(80, 24).argv(&["--pick", "Cuba"]), act(|ctx| async move {
        let v = select(&ctx, SelectSettings::from_source("Country", |term: String, _| {
            Box::pin(async move {
                later(20).await;
                Ok(vec![Choice::text(if term.is_empty() { "Chile".to_owned() } else { term }).into()])
            })
        }).option("pick")).await?;
        ctx.out.print(&v).await
    }));
    r.scene("source fails", place(&[&["\r"]]).size(80, 24), act(|ctx| async move {
        select::<_, _, String, _>(&ctx, SelectSettings::from_source("Country", |_, _| Box::pin(async {
            later(20).await;
            Err(FatalError::new("Cannot read the countries.").into())
        }))).await?;
        Ok(())
    }));
}

fn editors(r: &mut Recorder) {
    let notes = || act(|ctx| async move {
        let v = editor(&ctx, EditorSettings::new("Notes").default("seed").extension("md"), Verbatim).await?;
        ctx.out.print(&v.replace('\n', "/")).await
    });
    r.scene("editor", place(&[&["x\r"]]).size(80, 24), notes());
    r.scene("editor color", place(&[&["\r"]]).size(80, 24).color(), notes());
    r.scene("editor ctrl-c", place(&[&["\u{3}"]]).size(80, 24), notes());
    r.scene("editor line", place(&[&["ab\r"]]).size(80, 24).env("ACCESSIBLE", "1"), notes());
    for columns in [1, 2, 3, 5, 6, 12, 14, 24, 80] {
        for answer in ["", "abcdefghijklmnop"] {
            let line = AnsweredLine::new("Notes", Some(answer.to_owned())).kind(QuestionKind::Editor).lines(2);
            r.scene(&format!("editor answer {columns} {answer}"), place(&[]).size(columns, 24).color(), act(move |ctx| {
                let line = line.clone();
                async move { ctx.out.draw(&line, &answered_line()).await.map(|_| ()) }
            }));
        }
        r.scene(&format!("editor frame {columns}"), place(&[]).size(columns, 24), act(move |ctx| async move {
            let frame: QuestionFrame = EditorFrame::new("Notes", true).issue("Write it.").into();
            ctx.out.draw(&frame, &question_frame()).await.map(|_| ())
        }));
    }
}

fn progresses(r: &mut Recorder) {
    let go = |r: &mut Recorder, name: &str, scene: Scene| {
        r.scene(name, place(&[]).size(60, 24), Arc::clone(&scene));
        r.scene(&format!("{name} color"), place(&[]).size(60, 24).color(), Arc::clone(&scene));
        r.scene(&format!("{name} line"), place(&[]).size(60, 24).env("ACCESSIBLE", "1"), Arc::clone(&scene));
        r.scene(&format!("{name} narrow"), place(&[]).size(18, 6), scene);
    };
    go(r, "progress bar", act(|ctx| async move {
        let line = progress(&ctx, still("Fetching records").total(10.0));
        later(1500).await;
        line.update(ProgressUpdate::new().completed(6.0));
        ctx.out.info("lane line").await?;
        line.end_with("Fetched 10 records").await
    }));
    go(r, "progress ends", act(|ctx| async move {
        for label in ["Ended", "Failed", "Skipped", "Warned", "Cleared"] {
            let line = progress(&ctx, still(label));
            match label {
                "Ended" => line.end().await?,
                "Failed" => line.fail_with("It failed").await?,
                "Skipped" => line.skip().await?,
                "Warned" => line.warn().await?,
                _ => line.clear().await?,
            }
            line.update(ProgressUpdate::new().label("Too late"));
            line.end_with("Too late").await?;
        }
        Ok(())
    }));
    go(r, "progress two lines", act(|ctx| async move {
        let above = progress(&ctx, still("Above"));
        let below = progress(&ctx, still("Below").total(4.0));
        above.update(ProgressUpdate::new().completed(1204.0));
        below.update(ProgressUpdate::new().completed(1.5));
        above.end().await?;
        below.end().await
    }));
    go(r, "progress log", act(|ctx| async move {
        let line = progress(&ctx, still("Building").log_rows(2).log_limit(3));
        line.log("one\ntwo\tx\rTWO\nthree");
        line.update(ProgressUpdate::new());
        line.log("four \u{1b}[31mred\u{1b}[0m and a row that is wider than the narrow terminal, and then some");
        line.update(ProgressUpdate::new());
        line.fail().await?;
        let line = progress(&ctx, still("Quiet"));
        line.log("gone");
        line.end().await
    }));
    go(r, "progress tree", act(|ctx| async move {
        let root = progress(&ctx, still("Release"));
        let build = root.task(still("Build"));
        let compile = build.task(still("Compile").total(4.0));
        let publish = root.task(still("Publish").log_rows(3));
        publish.log("uploading\nhashing");
        compile.update(ProgressUpdate::new().completed(3.0).label("Compile the crates"));
        compile.end().await?;
        build.warn_with("Built with warnings").await?;
        publish.clear().await?;
        let last = root.task(still("Tag"));
        last.update(ProgressUpdate::new());
        root.end().await
    }));
    go(r, "progress kept tree", act(|ctx| async move {
        let root = progress(&ctx, still("Release").keep_tasks());
        let build = root.task(still("Build"));
        build.log("a\nb");
        build.fail().await?;
        let _open = root.task(still("Publish"));
        root.skip().await
    }));
    go(r, "progress estimate", act(|ctx| async move {
        let line = progress(&ctx, still("Copying").total(100.0).estimate().unit("files"));
        for n in [0.0, 5.0, 20.0, 21.0] {
            line.update(ProgressUpdate::new().completed(n));
            later(700).await;
        }
        later(61_000).await;
        line.update(ProgressUpdate::new().completed(22.0));
        line.end().await
    }));
    r.scene("progress short terminal", place(&[]).size(40, 5), act(|ctx| async move {
        let a = progress(&ctx, still("One"));
        a.log("1\n2\n3\n4\n5");
        a.update(ProgressUpdate::new());
        let b = progress(&ctx, still("Two"));
        b.log("6\n7\n8\n9");
        b.update(ProgressUpdate::new());
        a.update(ProgressUpdate::new());
        for n in 0..3 { b.task(still(&format!("t{n}"))).end().await?; }
        a.end().await?;
        b.end().await
    }));
    r.scene("progress spins", place(&[]).size(40, 24), act(|ctx| async move {
        let line = progress(&ctx, ProgressSettings::new("Spinning").spinner(Spinner::new(["a", "b", "c"], 100)));
        for _ in 0..4 { later(100).await; for _ in 0..4 { tokio::task::yield_now().await; } }
        line.end().await
    }));
    r.scene("progress under a question", place(&[&["y\r"]]).size(60, 24), act(|ctx| async move {
        let line = progress(&ctx, still("First"));
        let v = text(&ctx, TextSettings::new("Continue"), Verbatim).await?;
        ctx.out.info("said").await?;
        line.end_with(&v).await
    }));
    r.scene("progress cancelled", place(&[]).size(60, 24), act(|ctx| async move {
        let _line = progress(&ctx, still("Waiting"));
        ctx.cancel();
        ctx.signal.throw_if_cancelled()
    }));
    r.scene("progress left open", place(&[]).size(60, 24), act(|ctx| async move {
        let _a = progress(&ctx, still("First"));
        let _b = progress(&ctx, still("Second"));
        Ok(())
    }));
    r.scene("progress left open by a failure", place(&[]).size(60, 24), act(|ctx| async move {
        let _a = progress(&ctx, still("First"));
        let _b = progress(&ctx, still("Second"));
        Err(ctx.out.fatal("It failed."))
    }));
}

/// A Rust string as a Blood literal.
fn blood(text: &str) -> String {
    let mut out = String::from("\"");
    for c in text.chars() {
        match c {
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '$' => out.push_str("$$"),
            c if c < ' ' || ('\u{7f}'..='\u{9f}').contains(&c) || ('\u{e000}'..='\u{f8ff}').contains(&c) || ('\u{200b}'..='\u{202f}').contains(&c) => out.push_str(&format!("\\u{{{:x}}}", u32::from(c))),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn main() {
    let mut r = Recorder { entries: vec![] };
    typed(&mut r);
    lists(&mut r);
    editors(&mut r);
    progresses(&mut r);
    println!("// Generated by scripts/golden/record.sh from the Rust crate. Do not edit.\nnamespace loom.prompts\n");
    println!("/// What the Rust prompts did for a scenario: the exit code, stdout without its last line break, and\n/// stderr, with `|` between them.\npriv fn golden(name: str) -> str {{\n    match name {{");
    for (name, text) in &r.entries { println!("        {} => {}", blood(name), blood(text)); }
    println!("        _ => \"no such scenario\"\n    }}\n}}");
}
