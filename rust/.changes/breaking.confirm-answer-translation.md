- Change the answered line of a confirm question to translate only the answer the question gave. Under a phrasebook, `answered_line()` printed the translation for any `AnsweredLine` whose kind is `Confirm` and whose answer is `yes` or `no`. It now prints that word as written for an `AnsweredLine` an application builds with `AnsweredLine::new`. A clone of a question's own line keeps its translation. See [Localization](docs/design/core-api.md#14-localization).

### Migration

**Affected surface.** No compile error: the text changes at run time. The surface is an application whose phrasebook for `loomcli-prompts` answers `yes_answer` or `no_answer`, and that renders an `AnsweredLine` it built with `AnsweredLine::new`, the kind `Confirm`, and the answer `yes` or `no` through `answered_line()`, whether it draws the line or renders it inside a replacement view. English output is unchanged.

**Why.** The translation now comes from the phrase the question's own line carries, which `localized_text` reads, and no longer from matching the words `yes` and `no`. A line built with `AnsweredLine::new` carries no phrase.

**Before and after.**

Before, a replacement built a new line, and Loom's view translated its answer:

```rust
View::new(|data: &AnsweredLine, context: &ViewContext| {
    let mut line = AnsweredLine::new(format!("[setup] {}", data.message), data.answer.clone());
    line.kind = data.kind;
    line.lines = data.lines;
    answered_line().render(&line, context)
})
```

After, it changes a clone, which keeps the phrase:

```rust
View::new(|data: &AnsweredLine, context: &ViewContext| {
    let mut line = data.clone();
    line.message = format!("[setup] {}", data.message);
    answered_line().render(&line, context)
})
```

Before, an application drew a line of its own:

```rust
let sure = AnsweredLine::new("Sure?", Some("yes".to_owned())).kind(QuestionKind::Confirm);
context.out.draw(&sure, &answered_line()).await?;
```

After, a view of its own gives the line the word to show, where `messages::YES` is a phrase of the application's own message module:

```rust
let sure = AnsweredLine::new("Sure?", Some("yes".to_owned())).kind(QuestionKind::Confirm);
let translated = View::new(|data: &AnsweredLine, context: &ViewContext| {
    let mut line = data.clone();
    line.answer = Some(context.localize(&messages::YES));
    answered_line().render(&line, context)
});
context.out.draw(&sure, &translated).await?;
```

**Steps.**

1. Find each `AnsweredLine::new` whose line has the kind `Confirm`.
2. In a replacement of `answered_line()`, clone the line the view received and change the clone's fields.
3. For a line of the application's own, give the answer the word to show, through a phrase and phrasebook entry of its own when it must follow the run's language.

**Validation.** Run the application with `MockFields::new().locale("de-DE")`, or the language of your phrasebook, with the phrasebook installed. Answer a confirm question, and check that each answered line prints the translated word.
