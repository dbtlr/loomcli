use std::collections::HashMap;

use proc_macro2::Span;
use syn::ext::IdentExt;
use syn::visit::{self, Visit};
use syn::{Expr, Pat, Type};

use crate::Check;
use crate::format::{self, Format};
use crate::gather;

use super::Reader;

#[derive(Clone, Copy, PartialEq)]
pub(super) enum Binding {
    Text,
    Number,
    OptionalNumber,
    Callable,
    Escape,
    Unknown,
}

fn numeric(ty: &Type) -> bool {
    let Type::Path(ty) = ty else { return false };
    ty.path.get_ident().is_some_and(|name| {
        matches!(
            name.to_string().as_str(),
            "u8" | "u16"
                | "u32"
                | "u64"
                | "u128"
                | "usize"
                | "i8"
                | "i16"
                | "i32"
                | "i64"
                | "i128"
                | "isize"
                | "f32"
                | "f64"
        )
    })
}

fn optional_number(ty: &Type) -> bool {
    let Type::Path(ty) = ty else { return false };
    let Some(part) = ty.path.segments.last() else {
        return false;
    };
    let syn::PathArguments::AngleBracketed(args) = &part.arguments else {
        return false;
    };
    part.ident == "Option"
        && args
            .args
            .first()
            .is_some_and(|arg| matches!(arg, syn::GenericArgument::Type(ty) if numeric(ty)))
}

pub(super) fn bind(
    scope: &mut HashMap<String, Binding>,
    pat: &Pat,
    ty: Option<&Type>,
    fallback: Binding,
) {
    match (pat, ty) {
        (Pat::Ident(ident), _) => {
            let value = if ident.mutability.is_some() || ident.by_ref.is_some() {
                Binding::Unknown
            } else if ty.is_some_and(numeric) {
                Binding::Number
            } else if ty.is_some_and(optional_number) {
                Binding::OptionalNumber
            } else {
                fallback
            };
            scope.insert(ident.ident.unraw().to_string(), value);
            if let Some((_, pat)) = &ident.subpat {
                bind(scope, pat, None, Binding::Unknown);
            }
        }
        (Pat::Type(pat), _) => bind(scope, &pat.pat, Some(&pat.ty), Binding::Unknown),
        (Pat::Tuple(pat), Some(Type::Tuple(ty))) if pat.elems.len() == ty.elems.len() => {
            for (pat, ty) in pat.elems.iter().zip(&ty.elems) {
                bind(scope, pat, Some(ty), Binding::Unknown);
            }
        }
        (Pat::Paren(pat), _) => bind(scope, &pat.pat, ty, fallback),
        // A match arm's guard wraps its pattern. The reader binds the arm's own pattern alone
        // and does not track the names a `let` guard binds.
        (Pat::Guard(pat), _) => bind(scope, &pat.pat, ty, fallback),
        (Pat::TupleStruct(pat), _)
            if fallback == Binding::OptionalNumber
                && pat
                    .path
                    .segments
                    .last()
                    .is_some_and(|name| name.ident == "Some") =>
        {
            for member in &pat.elems {
                bind(scope, member, None, Binding::Number);
            }
        }
        _ => {
            struct Bindings<'a>(&'a mut HashMap<String, Binding>);
            impl<'ast> Visit<'ast> for Bindings<'_> {
                fn visit_pat_ident(&mut self, pat: &'ast syn::PatIdent) {
                    self.0
                        .insert(pat.ident.unraw().to_string(), Binding::Unknown);
                    visit::visit_pat_ident(self, pat);
                }
            }
            Bindings(scope).visit_pat(pat);
        }
    }
}

impl Reader<'_, '_> {
    pub(super) fn escape_path(&self, expr: &Expr) -> bool {
        let Expr::Path(path) = expr else { return false };
        if let Some(ident) = path.path.get_ident()
            && let Some(binding) = self.bound(&ident.unraw().to_string())
        {
            return binding == Binding::Escape;
        }
        self.resolve(&path.path).iter().any(|path| {
            let Some(last) = path.last().map(String::as_str) else {
                return false;
            };
            matches!(last, "quoted" | "escape_control_characters")
                && (path.len() == 1
                    || matches!(
                        path[0].as_str(),
                        "loomcli_core" | "loomcli_style" | "style" | "support" | "failures"
                    )
                    || self.wording.function(path))
        })
    }

    /// Whether a function escapes control characters alone: the escape itself, a name bound to it,
    /// or a function of a message module whose text is plain.
    pub(super) fn control_only(&self, expr: &Expr) -> bool {
        let Expr::Path(path) = expr else { return false };
        if let Some(ident) = path.path.get_ident()
            && let Some(binding) = self.bound(&ident.unraw().to_string())
        {
            return binding == Binding::Escape;
        }
        self.resolve(&path.path).iter().any(|path| {
            path.last()
                .is_some_and(|name| name == "escape_control_characters")
                || self.wording.plain(path)
        })
    }

    /// Reports a value that enters marked text with its style delimiters live, and notes the plain
    /// text that repeats one as it should.
    pub(super) fn report_control_only(&mut self, span: Span) {
        if self.escaped_whole {
            return;
        }
        let plain = self
            .sinks
            .plain
            .iter()
            .any(|text| text.covers(self.file.path, self.function.as_deref()));
        if self.in_lane || (self.file.is_wording() && !plain) {
            self.report(Check::Escaping, span);
        } else if plain {
            self.plain_used.extend(self.function.clone());
        }
    }

    /// Reports each function listed as plain text that repeats no value or whose list gives no
    /// reason. A listing of a whole file is not checked.
    pub(super) fn report_stale_plain(&mut self) {
        for text in self.sinks.plain {
            if text.file != self.file.path {
                continue;
            }
            let stale = text
                .functions
                .iter()
                .filter(|name| !self.plain_used.contains(**name) || text.reason.trim().is_empty());
            for name in stale {
                self.sites.push(self.file.site(
                    Check::Escaping,
                    Span::call_site(),
                    format!("{name} (plain text for no value)"),
                ));
            }
        }
    }

    fn wording_call(&self, expr: &Expr) -> bool {
        let Expr::Path(path) = expr else { return false };
        if let Some(ident) = path.path.get_ident() {
            let name = ident.unraw().to_string();
            if let Some(bound) = self.bound(&name) {
                return matches!(bound, Binding::Escape | Binding::Callable);
            }
            if self
                .names
                .iter()
                .rev()
                .any(|(_, scope)| scope.functions.contains_key(&name))
            {
                return true;
            }
        }
        self.resolve(&path.path).iter().any(|path| {
            self.wording.function(path) || self.sinks.wording.contains(&path.join("::").as_str())
        })
    }

    fn safe_capture(&self, name: &str) -> bool {
        self.bound(name).map_or_else(
            || self.const_text(name).is_some(),
            |binding| matches!(binding, Binding::Text | Binding::Number),
        )
    }

    pub(super) fn callable(&self, expr: &Expr) -> bool {
        self.callable_in(expr, &HashMap::new())
    }

    fn callable_in(&self, expr: &Expr, shadowed: &HashMap<String, Binding>) -> bool {
        match expr {
            Expr::Closure(closure) => {
                let mut scope = shadowed.clone();
                for param in &closure.inputs {
                    bind(&mut scope, param, None, Binding::Unknown);
                }
                // Refuse capture lookups for names the closure declares itself.
                // Escaping calls can still consume any such name.
                self.safe_in(&closure.body, &scope)
            }
            Expr::Path(path) => {
                if let Some(binding) = format::variable(expr).and_then(|name| shadowed.get(&name)) {
                    return matches!(binding, Binding::Escape | Binding::Callable);
                }
                self.escape_path(expr)
                    || self.wording_call(expr)
                    || gather::path_name(&path.path) == "String::new"
            }
            _ => false,
        }
    }

    pub(super) fn safe(&self, expr: &Expr) -> bool {
        self.safe_in(expr, &HashMap::new())
    }

    fn safe_in(&self, expr: &Expr, shadowed: &HashMap<String, Binding>) -> bool {
        match expr {
            Expr::Path(path) => {
                if let Some(name) = format::variable(expr) {
                    if let Some(binding) = shadowed.get(&name) {
                        return matches!(binding, Binding::Text | Binding::Number);
                    }
                    if self.bound(&name).is_some() {
                        return self.safe_capture(&name);
                    }
                }
                self.resolve(&path.path)
                    .iter()
                    .any(|path| self.wording.text(path))
                    || format::variable(expr).is_some_and(|name| self.safe_capture(&name))
            }
            Expr::Call(call) => {
                let callable_shadowed =
                    format::variable(&call.func).is_some_and(|name| shadowed.contains_key(&name));
                if !callable_shadowed
                    && (self.escape_path(&call.func) || self.wording_call(&call.func))
                {
                    return true;
                }
                if let Expr::Path(path) = &*call.func {
                    return match gather::path_name(&path.path).as_str() {
                        "String::new" => true,
                        "String::from" | "escape" | "nowrap" => {
                            call.args.iter().all(|arg| self.safe_in(arg, shadowed))
                        }
                        _ => false,
                    };
                }
                false
            }
            Expr::MethodCall(call) => {
                let method = call.method.to_string();
                match method.as_str() {
                    "escape" | "apply" => call.args.iter().all(|arg| self.safe_in(arg, shadowed)),
                    "map_or_else" => call.args.iter().all(|arg| self.callable_in(arg, shadowed)),
                    "to_owned" | "to_string" | "as_str" | "as_ref" | "clone" | "text"
                    | "unwrap_or_default" => self.safe_in(&call.receiver, shadowed),
                    _ => false,
                }
            }
            Expr::Lit(_) => true,
            Expr::Reference(reference) => self.safe_in(&reference.expr, shadowed),
            Expr::Paren(paren) => self.safe_in(&paren.expr, shadowed),
            Expr::Group(group) => self.safe_in(&group.expr, shadowed),
            Expr::Block(block) => self.safe_block(&block.block, shadowed.clone()),
            Expr::If(choice) => {
                let mut then_scope = shadowed.clone();
                self.bind_condition(&choice.cond, &mut then_scope);
                self.safe_block(&choice.then_branch, then_scope)
                    && choice
                        .else_branch
                        .as_ref()
                        .is_some_and(|(_, expr)| self.safe_in(expr, shadowed))
            }
            Expr::Match(choice) => {
                let matched = self.binding_of(&choice.expr, shadowed);
                choice.arms.iter().all(|arm| {
                    let mut scope = shadowed.clone();
                    bind(&mut scope, &arm.pat, None, matched);
                    self.safe_in(&arm.body, &scope)
                })
            }
            Expr::Macro(mac) => format::arguments(&mac.mac).is_ok_and(|args| {
                Format::read(&mac.mac, &args).is_some_and(|format| {
                    format::fields(&format.template.value(), format.args)
                        .all(|(_, value)| self.safe_field(value, shadowed))
                })
            }),
            _ => false,
        }
    }

    fn binding_of(&self, expr: &Expr, shadowed: &HashMap<String, Binding>) -> Binding {
        format::variable(expr)
            .and_then(|name| shadowed.get(&name).copied().or_else(|| self.bound(&name)))
            .unwrap_or(Binding::Unknown)
    }

    fn bind_condition(&self, condition: &Expr, scope: &mut HashMap<String, Binding>) {
        match condition {
            Expr::Let(binding) => {
                let value = self.binding_of(&binding.expr, scope);
                bind(scope, &binding.pat, None, value);
            }
            Expr::Binary(binary) if matches!(binary.op, syn::BinOp::And(_)) => {
                self.bind_condition(&binary.left, scope);
                self.bind_condition(&binary.right, scope);
            }
            _ => {}
        }
    }

    fn safe_block(&self, block: &syn::Block, mut scope: HashMap<String, Binding>) -> bool {
        for stmt in &block.stmts {
            if let syn::Stmt::Local(local) = stmt {
                let binding = local
                    .init
                    .as_ref()
                    .filter(|init| self.safe_in(&init.expr, &scope))
                    .map_or(Binding::Unknown, |_| Binding::Text);
                bind(&mut scope, &local.pat, None, binding);
            }
        }
        gather::block_tail(block).is_some_and(|tail| self.safe_in(tail, &scope))
    }

    pub(super) fn safe_value(&self, value: Option<format::Value<'_>>) -> bool {
        self.safe_field(value, &HashMap::new())
    }

    fn safe_field(
        &self,
        value: Option<format::Value<'_>>,
        shadowed: &HashMap<String, Binding>,
    ) -> bool {
        match value {
            Some(format::Value::Expr(expr)) => self.safe_in(expr, shadowed),
            Some(format::Value::Capture(name)) => shadowed.get(name).map_or_else(
                || self.safe_capture(name),
                |binding| matches!(binding, Binding::Number | Binding::Text),
            ),
            None => false,
        }
    }
}
