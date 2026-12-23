use std::collections::HashSet;

use syn::spanned::Spanned;
use syn::visit::{self, Visit};
use syn::{Expr, ExprMethodCall, Member, Pat, Stmt};

use crate::format::{self, Format};

/// Additional routes through which a crate hands its own sentences to an operator.
#[derive(Default)]
pub struct VoiceSinks<'a> {
    /// Function or method paths whose direct arguments are sentences.
    pub calls: &'a [&'a str],
    /// Calls whose immediate closure arguments return sentences.
    pub returns: &'a [&'a str],
    /// Functions and named closures whose results hold sentences.
    pub functions: &'a [&'a str],
    /// Variables or members whose assignments are sentences.
    pub assignments: &'a [&'a str],
    /// Struct fields that hold sentences.
    pub properties: &'a [&'a str],
    /// Extra types whose associated functions take sentences.
    pub classes: &'a [&'a str],
    /// Additional functions that format only safe, declared values, identified by their paths.
    pub wording: &'a [&'a str],
    /// The sentences that are plain text. Every other sentence is marked text.
    pub plain: &'a [Plain<'a>],
}

/// Functions of one message module whose text is plain: a view or core's failure text escapes it
/// whole afterwards, or it never enters marked text, as a JSON note or an MCP reply does not. A
/// value in one passes the control-character escape alone, because style delimiters are escaped
/// once, later or never.
#[derive(Clone, Copy)]
pub struct Plain<'a> {
    pub(crate) file: &'a str,
    /// The functions, or none when the reason covers the whole file.
    pub(crate) functions: &'a [&'a str],
    pub(crate) reason: &'a str,
}

impl<'a> Plain<'a> {
    /// Names functions of a file relative to `src`, and why their text is plain.
    #[must_use]
    pub const fn new(file: &'a str, functions: &'a [&'a str], reason: &'a str) -> Self {
        Self {
            file,
            functions,
            reason,
        }
    }

    /// Covers every function of a file relative to `src`.
    #[must_use]
    pub const fn file(file: &'a str, reason: &'a str) -> Self {
        Self::new(file, &[], reason)
    }

    pub(crate) fn covers(&self, file: &str, function: Option<&str>) -> bool {
        self.file == file
            && (self.functions.is_empty()
                || function.is_some_and(|function| self.functions.contains(&function)))
    }
}

pub(crate) fn block_tail(block: &syn::Block) -> Option<&Expr> {
    match block.stmts.last() {
        Some(Stmt::Expr(expr, None)) => Some(expr),
        _ => None,
    }
}

pub(crate) fn binding_name(pat: &Pat) -> Option<&syn::Ident> {
    match pat {
        Pat::Ident(binding) => Some(&binding.ident),
        Pat::Type(typed) => binding_name(&typed.pat),
        _ => None,
    }
}

pub(crate) fn member_name(member: &Member) -> Option<&syn::Ident> {
    match member {
        Member::Named(name) => Some(name),
        Member::Unnamed(_) => None,
    }
}

pub(crate) fn path_name(path: &syn::Path) -> String {
    path.segments
        .iter()
        .map(|part| part.ident.to_string())
        .collect::<Vec<_>>()
        .join("::")
}

pub(crate) fn method_route(call: &ExprMethodCall) -> String {
    let mut route = receiver_route(&call.receiver);
    route.push('.');
    route.push_str(&call.method.to_string());
    route
}

fn receiver_route(expr: &Expr) -> String {
    match expr {
        Expr::Field(field) => {
            let mut route = receiver_route(&field.base);
            if let Some(name) = member_name(&field.member) {
                route.push('.');
                route.push_str(&name.to_string());
            }
            route
        }
        Expr::Path(path) => path_name(&path.path),
        Expr::MethodCall(call) => method_route(call),
        Expr::Call(call) => receiver_route(&call.func),
        Expr::Reference(reference) => receiver_route(&reference.expr),
        Expr::Paren(paren) => receiver_route(&paren.expr),
        _ => String::new(),
    }
}

fn is_style(expr: &Expr) -> bool {
    let route = receiver_route(expr);
    route
        .split(['.', ':'])
        .any(|name| name == "style" || name.ends_with("_style") || name == "Style")
}

pub(crate) fn is_log(call: &ExprMethodCall) -> bool {
    // Log takes a template and a fields argument. The similarly named Out lanes take one argument.
    call.args.len() == 2 && LOG_LEVELS.contains(&call.method.to_string().as_str())
}

const OUT_LEVELS: &[&str] = &["print", "info", "success", "warn", "error", "fatal"];
const LOG_LEVELS: &[&str] = &["trace", "debug", "info", "warn", "error", "fatal"];

pub(crate) fn method_sink(call: &ExprMethodCall, sinks: &VoiceSinks<'_>) -> bool {
    if sinks.calls.contains(&method_route(call).as_str()) {
        return true;
    }
    let method = call.method.to_string();
    is_log(call) || (!is_style(&call.receiver) && OUT_LEVELS.contains(&method.as_str()))
}

/// Whether a call writes a message through an out lane, whose message is marked text.
pub(crate) fn is_lane(call: &ExprMethodCall) -> bool {
    !is_log(call)
        && !is_style(&call.receiver)
        && OUT_LEVELS.contains(&call.method.to_string().as_str())
}

pub(crate) fn associated_lane(path: &[String]) -> Option<bool> {
    let [.., ty, method] = path else { return None };
    match ty.as_str() {
        "Log" if LOG_LEVELS.contains(&method.as_str()) => Some(true),
        "Out" if OUT_LEVELS.contains(&method.as_str()) => Some(false),
        _ => None,
    }
}

pub(crate) fn failure_class(ty: &str, sinks: &VoiceSinks<'_>) -> bool {
    ty.ends_with("Error") || sinks.classes.contains(&ty)
}

pub(crate) fn assignment_sink(expr: &Expr, sinks: &VoiceSinks<'_>) -> bool {
    match expr {
        Expr::Field(field) => member_name(&field.member).is_some_and(|name| {
            name == "message"
                || sinks.assignments.contains(&name.to_string().as_str())
                || sinks.assignments.contains(&receiver_route(expr).as_str())
        }),
        Expr::Path(path) => sinks.assignments.contains(&path_name(&path.path).as_str()),
        _ => false,
    }
}

fn text_conversion(call: &ExprMethodCall) -> bool {
    call.args.is_empty()
        && matches!(
            call.method.to_string().as_str(),
            "into" | "to_owned" | "to_string"
        )
}

fn converted_string(expr: &Expr) -> Option<&syn::LitStr> {
    match expr {
        Expr::Reference(reference) => converted_string(&reference.expr),
        Expr::Paren(paren) => converted_string(&paren.expr),
        Expr::Group(group) => converted_string(&group.expr),
        Expr::MethodCall(call) if text_conversion(call) => converted_string(&call.receiver),
        Expr::Call(call) if call.args.len() == 1 => {
            let Expr::Path(path) = &*call.func else {
                return None;
            };
            if path.qself.is_some()
                || !matches!(
                    path_name(&path.path).as_str(),
                    "String::from" | "std::string::String::from" | "alloc::string::String::from"
                )
            {
                return None;
            }
            call.args.first().and_then(converted_string)
        }
        _ => format::string(expr),
    }
}

/// Looks through syntax that produces the argument itself. A nested function or method call
/// owns its own arguments, except for a literal's text conversions. A format macro writes the
/// argument's text.
pub(crate) fn sentences(
    expr: &Expr,
    consts: &impl Fn(&str) -> Option<syn::LitStr>,
    out: &mut Vec<syn::LitStr>,
    hint: bool,
) {
    let literal = if hint {
        format::string(expr)
    } else {
        converted_string(expr)
    };
    if let Some(value) = literal {
        if value.value().contains(' ') {
            out.push(value.clone());
        }
        return;
    }
    match expr {
        Expr::Reference(reference) => sentences(&reference.expr, consts, out, hint),
        Expr::Paren(paren) => sentences(&paren.expr, consts, out, hint),
        Expr::Group(group) => sentences(&group.expr, consts, out, hint),
        Expr::Block(block) => {
            if let Some(tail) = block_tail(&block.block) {
                sentences(tail, consts, out, hint);
            }
        }
        Expr::If(choice) => {
            if let Some(tail) = block_tail(&choice.then_branch) {
                sentences(tail, consts, out, hint);
            }
            if let Some((_, otherwise)) = &choice.else_branch {
                sentences(otherwise, consts, out, hint);
            }
        }
        Expr::Match(choice) => {
            for arm in &choice.arms {
                sentences(&arm.body, consts, out, hint);
            }
        }
        Expr::Call(call) if hint => {
            if let Expr::Path(path) = &*call.func
                && matches!(path_name(&path.path).as_str(), "Ok" | "Some" | "Hints")
            {
                for arg in &call.args {
                    sentences(arg, consts, out, hint);
                }
            }
        }
        Expr::MethodCall(call) if hint && text_conversion(call) => {
            sentences(&call.receiver, consts, out, hint);
        }
        Expr::Macro(mac) => {
            if let Ok(args) = format::arguments(&mac.mac) {
                if hint && mac.mac.path.is_ident("vec") {
                    for arg in &args {
                        sentences(arg, consts, out, hint);
                    }
                } else if let Some(format) = Format::read(&mac.mac, &args) {
                    if format.template.value().contains(' ') {
                        out.push(format.template.clone());
                    } else {
                        for (_, value) in format::fields(&format.template.value(), format.args) {
                            if let Some(format::Value::Expr(expr)) = value {
                                sentences(expr, consts, out, hint);
                            }
                        }
                    }
                }
            }
        }
        Expr::Path(path) => {
            if let Some(ident) = path.path.get_ident()
                && let Some(value) = consts(&ident.to_string())
                && value.value().contains(' ')
            {
                out.push(value);
            }
        }
        _ => {}
    }
}

pub(crate) fn by_source(literals: &mut Vec<syn::LitStr>) {
    literals.sort_by_key(|lit| lit.span().byte_range().start);
    literals.dedup_by_key(|lit| lit.span().byte_range());
}

pub(crate) fn named_hint_sentences(
    file: &syn::File,
    definitions: &HashSet<usize>,
) -> Vec<syn::LitStr> {
    struct Returned<'a>(&'a mut Vec<syn::LitStr>);

    impl<'ast> Visit<'ast> for Returned<'_> {
        fn visit_expr_return(&mut self, returned: &'ast syn::ExprReturn) {
            if let Some(expr) = &returned.expr {
                sentences(expr, &|_| None, self.0, true);
            }
            visit::visit_expr_return(self, returned);
        }

        fn visit_expr_closure(&mut self, _: &'ast syn::ExprClosure) {}
        fn visit_expr_async(&mut self, _: &'ast syn::ExprAsync) {}
        fn visit_item(&mut self, _: &'ast syn::Item) {}
    }

    struct Hints<'a> {
        definitions: &'a HashSet<usize>,
        literals: Vec<syn::LitStr>,
    }

    impl<'ast> Visit<'ast> for Hints<'_> {
        fn visit_item_fn(&mut self, item: &'ast syn::ItemFn) {
            if self
                .definitions
                .contains(&item.sig.ident.span().byte_range().start)
            {
                if let Some(tail) = block_tail(&item.block) {
                    sentences(tail, &|_| None, &mut self.literals, true);
                }
                Returned(&mut self.literals).visit_block(&item.block);
            }
            visit::visit_item_fn(self, item);
        }
    }

    let mut hints = Hints {
        definitions,
        literals: Vec::new(),
    };
    if !definitions.is_empty() {
        hints.visit_file(file);
        by_source(&mut hints.literals);
    }
    hints.literals
}
