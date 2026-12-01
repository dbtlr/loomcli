use syn::ext::IdentExt;
use syn::parse::Parser;
use syn::punctuated::Punctuated;
use syn::{Expr, ExprLit, Lit, LitStr, Macro, Token};

pub(crate) fn arguments(mac: &Macro) -> syn::Result<Vec<Expr>> {
    Punctuated::<Expr, Token![,]>::parse_terminated
        .parse2(mac.tokens.clone())
        .map(|args| args.into_iter().collect())
}

pub(crate) fn string(expr: &Expr) -> Option<&LitStr> {
    match expr {
        Expr::Lit(ExprLit {
            lit: Lit::Str(value),
            ..
        }) => Some(value),
        _ => None,
    }
}

/// The arguments written to a format-family macro. `write!` also takes its destination first.
pub(crate) struct Format<'a> {
    pub(crate) template: &'a LitStr,
    pub(crate) args: &'a [Expr],
}

impl<'a> Format<'a> {
    pub(crate) fn read(mac: &Macro, args: &'a [Expr]) -> Option<Self> {
        let name = mac.path.segments.last()?.ident.to_string();
        let index = match name.as_str() {
            "format" | "format_args" | "format_args_nl" | "print" | "println" | "eprint"
            | "eprintln" | "panic" => 0,
            "write" | "writeln" => 1,
            _ => return None,
        };
        Some(Self {
            template: string(args.get(index)?)?,
            args: &args[index + 1..],
        })
    }
}

pub(crate) fn variable(expr: &Expr) -> Option<String> {
    let Expr::Path(path) = expr else { return None };
    Some(path.path.get_ident()?.unraw().to_string())
}

enum Argument<'a> {
    Positional(&'a Expr),
    Named(String, &'a Expr),
}

impl<'a> Argument<'a> {
    fn from(expr: &'a Expr) -> Self {
        if let Expr::Assign(assign) = expr {
            if let Some(name) = variable(&assign.left) {
                return Self::Named(name, &assign.right);
            }
        }
        Self::Positional(expr)
    }
}

#[derive(Clone, Copy)]
pub(crate) enum Value<'a> {
    Expr(&'a Expr),
    Capture(&'a str),
}

/// Read Rust's format fields. A numbered or named field leaves the implicit index alone,
/// except that `.*` always consumes the next implicit argument as a precision.
pub(crate) fn fields<'a>(
    template: &'a str,
    args: &'a [Expr],
) -> impl Iterator<Item = (&'a str, Option<Value<'a>>)> {
    let args: Vec<_> = args.iter().map(Argument::from).collect();
    let mut remaining = template;
    let mut implicit = 0;
    std::iter::from_fn(move || {
        while let Some(index) = remaining.find(['{', '}']) {
            remaining = &remaining[index..];
            if remaining.starts_with("{{") || remaining.starts_with("}}") {
                remaining = &remaining[2..];
                continue;
            }
            if remaining.starts_with('}') {
                remaining = &remaining[1..];
                continue;
            }
            let end = remaining.find('}')?;
            let field = &remaining[..=end];
            let contents = &remaining[1..end];
            remaining = &remaining[end + 1..];

            let (key, spec) = contents.split_once(':').unwrap_or((contents, ""));
            if spec.contains(".*") {
                implicit += 1;
            }
            let key = key.trim();
            let position = if key.is_empty() {
                let index = implicit;
                implicit += 1;
                Some(index)
            } else {
                key.parse::<usize>().ok()
            };
            let value = match position {
                Some(index) => match args.get(index) {
                    Some(Argument::Positional(expr)) => Some(Value::Expr(expr)),
                    _ => None,
                },
                None => Some(
                    args.iter()
                        .find_map(|arg| match arg {
                            Argument::Named(name, expr) if name == key => Some(Value::Expr(expr)),
                            _ => None,
                        })
                        .unwrap_or(Value::Capture(key)),
                ),
            };
            return Some((field, value));
        }
        None
    })
}
