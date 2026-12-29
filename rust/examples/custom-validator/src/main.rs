//! Write a custom validator: one token such as `3x4` becomes a grid size before the action runs.

use loomcli_core::{Application, Context, Inputs, Issue, Outcome, ValidationContext};
use loomcli_validators::create_validator;

const LARGEST: u32 = 9;

/// What the action receives in place of the token.
#[derive(Clone)]
struct GridSize {
    rows: u32,
    columns: u32,
}

fn grid_size(token: &str, _: &ValidationContext) -> Result<GridSize, Vec<Issue>> {
    let side = |digits: &str| {
        // `parse` alone would also accept a leading `+`.
        digits
            .bytes()
            .all(|byte| byte.is_ascii_digit())
            .then(|| digits.parse().ok())
            .flatten()
            .filter(|side| (1..=LARGEST).contains(side))
    };
    token
        .split_once('x')
        .and_then(|(rows, columns)| {
            Some(GridSize {
                rows: side(rows)?,
                columns: side(columns)?,
            })
        })
        .ok_or_else(|| {
            // The message says what is expected and never repeats the token, which may be a secret.
            vec![Issue::new(format!(
                "Expected a size as ROWSxCOLUMNS, such as 3x4, with each side from 1 through {LARGEST}."
            ))]
        })
}

/// What the drawing reads.
#[derive(Inputs)]
struct DrawInputs {
    /// The rows and columns, such as 3x4.
    #[argument(validate = create_validator(grid_size))]
    size: GridSize,
}

async fn draw(context: Context<DrawInputs>) -> Outcome {
    let GridSize { rows, columns } = context.inputs.size;
    for _ in 0..rows {
        context.out.print(&"#".repeat(columns as usize)).await?;
    }
    context
        .out
        .print(&format!("Cells: {}", rows * columns))
        .await
}

fn main() -> std::process::ExitCode {
    Application::new("grid")
        .description("Draw a grid.")
        .inputs::<DrawInputs>()
        .action(draw)
        .main()
}
