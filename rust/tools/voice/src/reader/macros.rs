use proc_macro2::{TokenStream, TokenTree};
use syn::spanned::Spanned;
use syn::visit::Visit;
use syn::{Expr, LitStr};

use crate::Check;
use crate::format::{self, Format};

use super::Reader;

impl Reader<'_, '_> {
    fn nested_macro_tokens(&mut self, tokens: TokenStream) {
        // Some macros take their own syntax (for example JSON object keys or select arms).
        // Parse their expression fragments with syn, leaving the macro's punctuation alone.
        let mut fragment = Vec::new();
        let mut joint_colon = false;
        let mut tokens = tokens.into_iter().peekable();
        while let Some(token) = tokens.next() {
            let separator = match &token {
                TokenTree::Punct(punct) => {
                    (punct.as_char() == ',' || punct.as_char() == ';')
                        || (punct.as_char() == ':'
                            && !joint_colon
                            && punct.spacing() == proc_macro2::Spacing::Alone)
                }
                _ => false,
            };
            joint_colon = matches!(&token, TokenTree::Punct(punct)
                if punct.spacing() == proc_macro2::Spacing::Joint && punct.as_char() == ':');
            let arrow = matches!(&token, TokenTree::Punct(punct)
                if punct.spacing() == proc_macro2::Spacing::Joint && punct.as_char() == '=')
                && matches!(tokens.peek(), Some(TokenTree::Punct(punct)) if punct.as_char() == '>');
            if arrow {
                tokens.next();
            }
            if separator || arrow {
                self.macro_fragment(std::mem::take(&mut fragment));
            } else {
                fragment.push(token);
            }
        }
        self.macro_fragment(fragment);
    }

    fn macro_fragment(&mut self, fragment: Vec<TokenTree>) {
        if fragment.is_empty() {
            return;
        }
        let tokens: TokenStream = fragment.iter().cloned().collect();
        if let Ok(expr) = syn::parse2::<Expr>(tokens) {
            self.visit_expr(&expr);
        } else {
            for token in fragment {
                match token {
                    TokenTree::Group(group) => self.nested_macro_tokens(group.stream()),
                    TokenTree::Literal(literal) if self.file.is_wording() => {
                        let tokens = TokenStream::from(TokenTree::Literal(literal));
                        if let Ok(literal) = syn::parse2::<LitStr>(tokens) {
                            self.visit_lit_str(&literal);
                        }
                    }
                    _ => {}
                }
            }
        }
    }
    pub(super) fn read_macro(&mut self, mac: &syn::Macro) {
        let Ok(args) = format::arguments(mac) else {
            self.nested_macro_tokens(mac.tokens.clone());
            return;
        };
        let format = Format::read(mac, &args);
        if self.file.is_wording() && !self.skip_escaping {
            if let Some(format) = &format {
                for (placeholder, value) in format::fields(&format.template.value(), format.args) {
                    if !self.safe_value(value) {
                        let text = match value {
                            Some(format::Value::Expr(expr)) => {
                                format!("{placeholder} => {}", self.file.text(expr.span()))
                            }
                            _ => placeholder.to_owned(),
                        };
                        self.sites.push(self.file.site(
                            Check::Escaping,
                            format.template.span(),
                            text,
                        ));
                    }
                }
            }
        }
        for arg in &args {
            if let Expr::Assign(assign) = arg {
                if format.is_some() && format::variable(&assign.left).is_some() {
                    self.visit_expr(&assign.right);
                    continue;
                }
            }
            self.visit_expr(arg);
        }
    }
}
