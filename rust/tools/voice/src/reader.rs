mod escaping;
mod macros;

use std::collections::{HashMap, HashSet};

use proc_macro2::Span;
use syn::ext::IdentExt;
use syn::spanned::Spanned;
use syn::visit::{self, Visit};
use syn::{Expr, FnArg, Item, LitStr, Stmt};

use crate::format;
use crate::gather::{self, VoiceSinks};
use crate::names::{self, Module, Names, Wording};
use crate::{Check, Site};
use escaping::{Binding, bind};

pub(crate) struct Source<'a> {
    pub(crate) path: &'a str,
    source: &'a str,
    pub(crate) ast: syn::File,
}

impl<'a> Source<'a> {
    pub(crate) fn parse(path: &'a str, source: &'a str) -> Result<Self, String> {
        let source = source.strip_prefix('\u{feff}').unwrap_or(source);
        let ast = syn::parse_file(source).map_err(|error| format!("{path}: {error}"))?;
        // syn strips a shebang before parsing. Keep span byte offsets relative to that input.
        let source = ast
            .shebang
            .as_ref()
            .map_or(source, |line| &source[line.len()..]);
        Ok(Self { path, source, ast })
    }

    pub(crate) fn is_message(&self) -> bool {
        self.path.rsplit('/').next() == Some("messages.rs")
    }

    pub(crate) fn is_wording(&self) -> bool {
        self.is_message() || self.path.rsplit('/').next() == Some("wording.rs")
    }

    pub(crate) fn site(&self, check: Check, span: Span, text: impl Into<String>) -> Site {
        Site {
            check,
            file: self.path.to_owned(),
            text: text.into(),
            line: span.start().line,
        }
    }

    pub(crate) fn text(&self, span: Span) -> &str {
        self.source.get(span.byte_range()).unwrap_or_default()
    }

    pub(crate) fn error(&self, error: syn::Error) -> String {
        format!("{}:{}: {error}", self.path, error.span().start().line)
    }
}

pub(crate) fn find(
    files: &[Source<'_>],
    banned: &[&str],
    sinks: &VoiceSinks<'_>,
    sites: &mut Vec<Site>,
) {
    let wording = Wording::read(files, sinks.plain);
    let test_files = test_files(files);
    for file in files {
        if is_test(&file.ast.attrs) || test_files.contains(&names::module_path(file.path)) {
            continue;
        }
        let module = names::module_path(file.path);
        let mut module_functions = HashMap::new();
        names::module_functions(&module, &file.ast.items, &mut module_functions);
        let mut reader = Reader {
            file,
            module: module.clone(),
            names: vec![(module, Names::read(&file.ast.items))],
            module_functions: &module_functions,
            scopes: Vec::new(),
            wording: &wording,
            sinks,
            banned,
            sites,
            skip_escaping: false,
            escaped_whole: false,
            in_lane: false,
            function: None,
            plain_used: HashSet::new(),
            returns_text: Returns::None,
            impl_type: None,
            named_hints: HashSet::new(),
        };
        for item in &file.ast.items {
            reader.visit_item(item);
        }
        reader.report_stale_plain();
        for literal in gather::named_hint_sentences(&file.ast, &reader.named_hints) {
            reader.report(Check::Gathering, literal.span());
        }
    }
}

pub(crate) fn is_test(attributes: &[syn::Attribute]) -> bool {
    fn requires_test(meta: &syn::Meta) -> bool {
        if meta.path().is_ident("test") {
            return true;
        }
        let syn::Meta::List(list) = meta else {
            return false;
        };
        if !list.path.is_ident("all") {
            return false;
        }
        use syn::{Token, punctuated::Punctuated};
        list.parse_args_with(Punctuated::<syn::Meta, Token![,]>::parse_terminated)
            .is_ok_and(|items| items.iter().any(requires_test))
    }
    attributes.iter().any(|attr| {
        attr.path().is_ident("cfg")
            && attr
                .parse_args::<syn::Meta>()
                .is_ok_and(|meta| requires_test(&meta))
    })
}

fn test_files(files: &[Source<'_>]) -> Vec<Module> {
    files
        .iter()
        .flat_map(|file| {
            file.ast.items.iter().filter_map(|item| {
                let Item::Mod(module) = item else { return None };
                if module.content.is_some() || !is_test(&module.attrs) {
                    return None;
                }
                if let Some(path) = module.attrs.iter().find_map(|attr| match &attr.meta {
                    syn::Meta::NameValue(value) if value.path.is_ident("path") => {
                        format::string(&value.value).map(LitStr::value)
                    }
                    _ => None,
                }) {
                    let parent = file.path.rsplit_once('/').map_or("", |(parent, _)| parent);
                    return Some(names::module_path(
                        &[parent, &path]
                            .into_iter()
                            .filter(|part| !part.is_empty())
                            .collect::<Vec<_>>()
                            .join("/"),
                    ));
                }
                let mut path = names::module_path(file.path);
                path.push(module.ident.unraw().to_string());
                Some(path)
            })
        })
        .collect()
}

#[derive(Clone, Copy, PartialEq)]
enum Returns {
    None,
    Function,
    Callback,
    Hint,
}

struct Reader<'a, 'src> {
    file: &'a Source<'src>,
    module: Module,
    names: Vec<(Module, Names)>,
    module_functions: &'a HashMap<Module, usize>,
    scopes: Vec<HashMap<String, Binding>>,
    wording: &'a Wording,
    sinks: &'a VoiceSinks<'a>,
    banned: &'a [&'a str],
    sites: &'a mut Vec<Site>,
    skip_escaping: bool,
    /// Whether an `escape(...)` call around the expression escapes its style delimiters.
    escaped_whole: bool,
    /// Whether the expression is an argument of an out call, whose message is marked text.
    in_lane: bool,
    /// The function at the module level that holds the expression.
    function: Option<String>,
    /// The plain-text functions met that escape a value's control characters alone.
    plain_used: HashSet<String>,
    returns_text: Returns,
    impl_type: Option<Module>,
    named_hints: HashSet<usize>,
}

impl Reader<'_, '_> {
    fn report(&mut self, check: Check, span: Span) {
        self.sites
            .push(self.file.site(check, span, self.file.text(span)));
    }

    fn bound(&self, name: &str) -> Option<Binding> {
        self.scopes
            .iter()
            .rev()
            .find_map(|scope| scope.get(name).copied())
    }

    fn const_text(&self, name: &str) -> Option<LitStr> {
        if self.bound(name).is_some() {
            return None;
        }
        self.names
            .iter()
            .rev()
            .find_map(|(_, scope)| scope.consts.get(name).cloned())
    }

    fn resolve(&self, path: &syn::Path) -> Vec<Module> {
        let parts = names::segments(path);
        let Some(first) = parts.first() else {
            return Vec::new();
        };
        if first == "Self"
            && let Some(ty) = &self.impl_type
        {
            let mut target = ty.clone();
            target.extend_from_slice(&parts[1..]);
            return vec![target];
        }
        for (module, scope) in self.names.iter().rev() {
            if let Some(import) = scope.imports.get(first) {
                let mut target = import.clone();
                target.extend_from_slice(&parts[1..]);
                return vec![names::resolve(module, &target), target];
            }
        }
        vec![names::resolve(&self.module, &parts), parts]
    }

    fn gather(&mut self, expr: &Expr, use_const: bool, hint: bool) {
        if self.file.is_wording() {
            return;
        }
        let mut literals = Vec::new();
        gather::sentences(
            expr,
            &|name| use_const.then(|| self.const_text(name)).flatten(),
            &mut literals,
            hint,
        );
        gather::by_source(&mut literals);
        for literal in literals {
            self.report(Check::Gathering, literal.span());
        }
    }

    fn gathers_return(&mut self, expr: &Expr, scope: Returns) {
        match expr {
            Expr::Closure(closure) => {
                let previous = std::mem::replace(&mut self.returns_text, scope);
                self.closure(closure);
                self.returns_text = previous;
            }
            Expr::Path(path) if scope == Returns::Hint && !self.file.is_wording() => {
                if let Some(definition) = self.hint_function(&path.path) {
                    self.named_hints.insert(definition);
                }
            }
            _ => self.visit_expr(expr),
        }
    }

    fn hint_function(&self, path: &syn::Path) -> Option<usize> {
        if let Some(name) = path.get_ident() {
            let name = name.unraw().to_string();
            if self.bound(&name).is_some() {
                return None;
            }
            for (_, scope) in self
                .names
                .iter()
                .rev()
                .filter(|(module, _)| *module == self.module)
            {
                if let Some(&definition) = scope.functions.get(&name) {
                    return Some(definition);
                }
                if scope.imports.contains_key(&name) {
                    break;
                }
            }
        }
        self.resolve(path)
            .iter()
            .find_map(|path| self.module_functions.get(path).copied())
    }

    fn closure(&mut self, closure: &syn::ExprClosure) {
        let mut scope = HashMap::new();
        for input in &closure.inputs {
            self.visit_pat(input);
            bind(&mut scope, input, None, Binding::Unknown);
        }
        self.scopes.push(scope);
        self.gather_return(&closure.body);
        self.visit_expr(&closure.body);
        self.scopes.pop();
    }

    fn gather_return(&mut self, body: &Expr) {
        if self.returns_text != Returns::None {
            self.gather(body, false, self.returns_text == Returns::Hint);
        }
    }

    fn function(&mut self, signature: &syn::Signature, block: &syn::Block) {
        let outermost = self.function.is_none();
        if outermost {
            self.function = Some(signature.ident.unraw().to_string());
        }
        let mut scope = HashMap::new();
        for input in &signature.inputs {
            if let FnArg::Typed(param) = input {
                self.visit_pat(&param.pat);
                bind(&mut scope, &param.pat, Some(&param.ty), Binding::Unknown);
            }
        }
        let returns = if self
            .sinks
            .functions
            .contains(&signature.ident.to_string().as_str())
        {
            Returns::Function
        } else {
            Returns::None
        };
        let previous = std::mem::replace(&mut self.returns_text, returns);
        let outer = std::mem::replace(&mut self.scopes, vec![scope]);
        if let Some(tail) = gather::block_tail(block) {
            self.gather_return(tail);
        }
        self.visit_block(block);
        self.scopes = outer;
        self.returns_text = previous;
        if outermost {
            self.function = None;
        }
    }
}

fn reads_outside_text(member: &str) -> bool {
    matches!(member, "message" | "source" | "cause")
}

fn visit_condition(reader: &mut Reader<'_, '_>, condition: &Expr) {
    match condition {
        Expr::Let(binding) => {
            reader.visit_expr(&binding.expr);
            reader.visit_pat(&binding.pat);
            let matched = format::variable(&binding.expr)
                .and_then(|name| reader.bound(&name))
                .unwrap_or(Binding::Unknown);
            if let Some(scope) = reader.scopes.last_mut() {
                bind(scope, &binding.pat, None, matched);
            }
        }
        Expr::Binary(binary) if matches!(binary.op, syn::BinOp::And(_)) => {
            visit_condition(reader, &binary.left);
            visit_condition(reader, &binary.right);
        }
        _ => reader.visit_expr(condition),
    }
}

impl<'ast> Visit<'ast> for Reader<'_, '_> {
    fn visit_item(&mut self, item: &'ast Item) {
        let attrs = match item {
            Item::Fn(item) => &item.attrs,
            Item::Mod(item) => &item.attrs,
            Item::Impl(item) => &item.attrs,
            Item::Const(item) => &item.attrs,
            Item::Static(item) => &item.attrs,
            Item::Macro(item) => &item.attrs,
            _ => return visit::visit_item(self, item),
        };
        if !is_test(attrs) {
            visit::visit_item(self, item);
        }
    }

    fn visit_item_mod(&mut self, module: &'ast syn::ItemMod) {
        if let Some((_, items)) = &module.content {
            self.module.push(module.ident.unraw().to_string());
            self.names.push((self.module.clone(), Names::read(items)));
            for item in items {
                self.visit_item(item);
            }
            self.names.pop();
            self.module.pop();
        }
    }

    fn visit_item_fn(&mut self, item: &'ast syn::ItemFn) {
        self.function(&item.sig, &item.block);
    }

    fn visit_item_impl(&mut self, item: &'ast syn::ItemImpl) {
        let ty = match item.self_ty.as_ref() {
            syn::Type::Path(ty) => self.resolve(&ty.path).into_iter().next(),
            _ => None,
        };
        let previous = std::mem::replace(&mut self.impl_type, ty);
        visit::visit_item_impl(self, item);
        self.impl_type = previous;
    }

    fn visit_impl_item_fn(&mut self, item: &'ast syn::ImplItemFn) {
        if !is_test(&item.attrs) {
            self.function(&item.sig, &item.block);
        }
    }

    fn visit_trait_item_fn(&mut self, item: &'ast syn::TraitItemFn) {
        if let Some(block) = &item.default {
            self.function(&item.sig, block);
        }
    }

    fn visit_item_const(&mut self, item: &'ast syn::ItemConst) {
        if self
            .sinks
            .functions
            .contains(&item.ident.to_string().as_str())
        {
            self.gathers_return(&item.expr, Returns::Function);
        } else {
            self.visit_expr(&item.expr);
        }
    }

    fn visit_block(&mut self, block: &'ast syn::Block) {
        self.scopes.push(HashMap::new());
        self.names.push((
            self.module.clone(),
            Names::read(block.stmts.iter().filter_map(|stmt| match stmt {
                Stmt::Item(item) => Some(item),
                _ => None,
            })),
        ));
        visit::visit_block(self, block);
        self.names.pop();
        self.scopes.pop();
    }

    fn visit_local(&mut self, local: &'ast syn::Local) {
        self.visit_pat(&local.pat);
        let mut binding = Binding::Unknown;
        if let Some(init) = &local.init {
            if gather::binding_name(&local.pat)
                .is_some_and(|name| self.sinks.functions.contains(&name.to_string().as_str()))
            {
                self.gathers_return(&init.expr, Returns::Function);
            } else {
                self.visit_expr(&init.expr);
            }
            if let Some((_, diverge)) = &init.diverge {
                self.visit_expr(diverge);
            }
            if self.file.is_wording() {
                if self.escape_path(&init.expr) {
                    binding = Binding::Escape;
                } else if matches!(&*init.expr, Expr::Closure(_)) && self.callable(&init.expr) {
                    binding = Binding::Callable;
                } else if !matches!(&*init.expr, Expr::Lit(lit) if matches!(lit.lit, syn::Lit::Int(_) | syn::Lit::Float(_)))
                    && self.safe(&init.expr)
                {
                    binding = Binding::Text;
                }
            }
        }
        if let Some(scope) = self.scopes.last_mut() {
            bind(scope, &local.pat, None, binding);
        }
    }

    fn visit_expr_match(&mut self, expr: &'ast syn::ExprMatch) {
        self.visit_expr(&expr.expr);
        let matched = format::variable(&expr.expr)
            .and_then(|name| self.bound(&name))
            .unwrap_or(Binding::Unknown);
        for arm in &expr.arms {
            let mut scope = HashMap::new();
            bind(&mut scope, &arm.pat, None, matched);
            self.scopes.push(scope);
            visit::visit_arm(self, arm);
            self.scopes.pop();
        }
    }

    fn visit_expr_if(&mut self, expr: &'ast syn::ExprIf) {
        self.scopes.push(HashMap::new());
        visit_condition(self, &expr.cond);
        self.visit_block(&expr.then_branch);
        self.scopes.pop();
        if let Some((_, otherwise)) = &expr.else_branch {
            self.visit_expr(otherwise);
        }
    }

    fn visit_expr_while(&mut self, expr: &'ast syn::ExprWhile) {
        self.scopes.push(HashMap::new());
        visit_condition(self, &expr.cond);
        self.visit_block(&expr.body);
        self.scopes.pop();
    }

    fn visit_expr_for_loop(&mut self, loop_: &'ast syn::ExprForLoop) {
        self.visit_expr(&loop_.expr);
        self.visit_pat(&loop_.pat);
        let mut scope = HashMap::new();
        bind(&mut scope, &loop_.pat, None, Binding::Unknown);
        self.scopes.push(scope);
        self.visit_block(&loop_.body);
        self.scopes.pop();
    }

    fn visit_expr_closure(&mut self, closure: &'ast syn::ExprClosure) {
        let previous = self.returns_text;
        if matches!(previous, Returns::Callback | Returns::Hint) {
            self.returns_text = Returns::None;
        }
        self.closure(closure);
        self.returns_text = previous;
    }

    fn visit_expr_return(&mut self, returned: &'ast syn::ExprReturn) {
        if let Some(expr) = &returned.expr {
            self.gather_return(expr);
            self.visit_expr(expr);
        }
    }

    fn visit_expr_call(&mut self, call: &'ast syn::ExprCall) {
        if let Expr::Path(path) = &*call.func {
            let resolved = self.resolve(&path.path);
            if resolved.iter().any(|parts| {
                matches!(
                    parts.as_slice(),
                    [.., ty, member]
                        if matches!(ty.as_str(), "Failure" | "FailureFacts" | "Error")
                            && reads_outside_text(member)
                )
            }) {
                self.report(Check::OutsideText, call.span());
            }
            if let Some(log) = resolved
                .iter()
                .find_map(|path| gather::associated_lane(path))
                && let Some(text) = call.args.iter().nth(1)
            {
                self.gather(text, log, false);
            }
            let compiler_diagnostic = resolved.iter().any(|path| {
                path.first().is_some_and(|part| part == "syn")
                    && path.get(1).is_some_and(|part| part == "Error")
            });
            let failure_constructor = resolved.iter().any(|path| {
                matches!(path.as_slice(), [.., ty, _] if gather::failure_class(ty, self.sinks))
            });
            let explicit_sink = self
                .sinks
                .calls
                .contains(&gather::path_name(&path.path).as_str());
            if !compiler_diagnostic && (failure_constructor || explicit_sink) {
                for arg in &call.args {
                    self.gather(arg, false, false);
                }
            }
            if self
                .sinks
                .returns
                .contains(&gather::path_name(&path.path).as_str())
            {
                for arg in &call.args {
                    self.gathers_return(arg, Returns::Callback);
                }
                return;
            }
        }
        let control_only = self.control_only(&call.func);
        if control_only {
            self.report_control_only(call.span());
        } else {
            self.visit_expr(&call.func);
        }
        let previous = (self.skip_escaping, self.escaped_whole);
        self.skip_escaping |= self.file.is_wording() && self.escape_path(&call.func);
        // A value among the arguments of a call already reported is the same site.
        self.escaped_whole |= control_only
            || matches!(&*call.func, Expr::Path(path)
                if path.path.segments.last().is_some_and(|name| name.ident == "escape"));
        for arg in &call.args {
            self.visit_expr(arg);
        }
        (self.skip_escaping, self.escaped_whole) = previous;
    }

    fn visit_expr_method_call(&mut self, call: &'ast syn::ExprMethodCall) {
        if reads_outside_text(&call.method.unraw().to_string()) {
            self.report(Check::OutsideText, call.span());
        }
        if gather::method_sink(call, self.sinks) {
            let is_log = gather::is_log(call);
            for arg in call.args.iter().take(if is_log { 1 } else { usize::MAX }) {
                self.gather(arg, is_log, false);
            }
        }
        let route = gather::method_route(call);
        if call.method == "on_failure" || self.sinks.returns.contains(&route.as_str()) {
            let scope = if call.method == "on_failure" {
                Returns::Hint
            } else {
                Returns::Callback
            };
            self.visit_expr(&call.receiver);
            for arg in &call.args {
                self.gathers_return(arg, scope);
            }
        } else {
            self.visit_expr(&call.receiver);
            let previous = (self.in_lane, self.escaped_whole);
            self.in_lane |= gather::is_lane(call);
            self.escaped_whole |= call.method == "escape";
            for arg in &call.args {
                self.visit_expr(arg);
            }
            (self.in_lane, self.escaped_whole) = previous;
        }
    }

    // A call reads its function itself, so this path is a value, such as the callback of a `map`.
    fn visit_expr_path(&mut self, path: &'ast syn::ExprPath) {
        if self.control_only(&Expr::Path(path.clone())) {
            self.report_control_only(path.span());
        }
    }

    fn visit_expr_field(&mut self, field: &'ast syn::ExprField) {
        if gather::member_name(&field.member).is_some_and(|name| name.unraw() == "message") {
            self.report(Check::OutsideText, field.span());
        }
        visit::visit_expr_field(self, field);
    }

    fn visit_pat_struct(&mut self, pattern: &'ast syn::PatStruct) {
        if self.resolve(&pattern.path).iter().any(|path| {
            path.last().is_some_and(|ty| {
                gather::failure_class(ty, self.sinks)
                    || matches!(ty.as_str(), "Failure" | "FailureFacts" | "FailureForm")
            })
        }) {
            for field in &pattern.fields {
                if gather::member_name(&field.member).is_some_and(|name| name.unraw() == "message")
                    && !matches!(field.pat.as_ref(), syn::Pat::Wild(_))
                {
                    self.report(Check::OutsideText, field.span());
                }
            }
        }
        visit::visit_pat_struct(self, pattern);
    }

    fn visit_expr_assign(&mut self, assign: &'ast syn::ExprAssign) {
        if gather::assignment_sink(&assign.left, self.sinks) {
            self.gather(&assign.right, false, false);
        }
        // The outer field is written. Evaluating its receiver can still read another field.
        if let Expr::Field(field) = &*assign.left {
            self.visit_expr(&field.base);
        } else {
            self.visit_expr(&assign.left);
        }
        self.visit_expr(&assign.right);
    }

    fn visit_field_value(&mut self, field: &'ast syn::FieldValue) {
        if gather::member_name(&field.member)
            .is_some_and(|name| self.sinks.properties.contains(&name.to_string().as_str()))
        {
            self.gather(&field.expr, false, false);
            self.gathers_return(&field.expr, Returns::Callback);
        } else {
            self.visit_expr(&field.expr);
        }
    }

    fn visit_macro(&mut self, mac: &'ast syn::Macro) {
        self.read_macro(mac);
    }

    fn visit_lit_str(&mut self, lit: &'ast LitStr) {
        if self.file.is_wording() {
            let value = lit.value().to_lowercase();
            if value
                .char_indices()
                .filter(|(index, _)| {
                    *index == 0
                        || value[..*index]
                            .chars()
                            .next_back()
                            .is_some_and(|ch| !(ch.is_alphanumeric() || ch == '_'))
                })
                .any(|(index, _)| {
                    self.banned
                        .iter()
                        .any(|word| value[index..].starts_with(word))
                })
            {
                self.report(Check::BannedWords, lit.span());
            }
        }
    }

    // syn stores comments as doc attributes. Attribute strings are not spoken.
    fn visit_attribute(&mut self, _attribute: &'ast syn::Attribute) {}
}
