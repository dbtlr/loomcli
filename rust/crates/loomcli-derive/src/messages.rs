use proc_macro2::{Span, TokenStream};
use quote::{format_ident, quote};
use syn::ext::IdentExt;
use syn::parse::{Parse, ParseStream};
use syn::punctuated::Punctuated;
use syn::{
    Attribute, FnArg, GenericArgument, Ident, Item, ItemMod, LitStr, Pat, Path, PathArguments,
    ReturnType, Token, Type, Visibility, braced, parse_quote,
};

struct ModuleKey(LitStr);

impl Parse for ModuleKey {
    fn parse(input: ParseStream<'_>) -> syn::Result<Self> {
        let key: Ident = input.parse()?;
        if key != "module" {
            return Err(syn::Error::new(key.span(), "expected module = \"key\""));
        }
        input.parse::<Token![=]>()?;
        Ok(Self(input.parse()?))
    }
}

fn trait_name(key: &Ident) -> syn::Result<Ident> {
    let name: String = key
        .unraw()
        .to_string()
        .split('_')
        .flat_map(|part| {
            let mut chars = part.chars();
            chars
                .next()
                .into_iter()
                .flat_map(char::to_uppercase)
                .chain(chars)
        })
        .collect();
    syn::parse_str(&name).map_err(|_| {
        syn::Error::new(
            key.span(),
            "this module key does not form a phrasebook trait name",
        )
    })
}

fn method_attributes(attrs: &[Attribute]) -> impl Iterator<Item = &Attribute> {
    attrs.iter().filter(|attr| {
        let path = attr.path();
        path.is_ident("doc") || path.is_ident("cfg") || path.is_ident("cfg_attr")
    })
}

pub(crate) fn expand(attr: TokenStream, mut module: ItemMod) -> syn::Result<TokenStream> {
    let ModuleKey(key) = syn::parse2(attr)?;
    let module_key = key.parse::<Ident>()?;
    let book = trait_name(&module_key)?;
    let english = module.ident.clone();
    if !matches!(module.vis, Visibility::Inherited) {
        return Err(syn::Error::new_spanned(
            &module.vis,
            "the English sentence module must be private",
        ));
    }
    let Some((_, items)) = &mut module.content else {
        return Err(syn::Error::new_spanned(
            module,
            "the sentence module must be inline",
        ));
    };

    let mut constructors = Vec::new();
    let mut methods = Vec::new();
    for item in items.iter_mut() {
        match item {
            Item::Const(item) if !matches!(item.vis, Visibility::Inherited) => {
                if !is_str_ref(&item.ty) || !item.generics.params.is_empty() {
                    return Err(invalid_export(item));
                }
                let name = &item.ident;
                let sentence = name.unraw().to_string().to_ascii_lowercase();
                if matches!(sentence.as_str(), "self" | "super" | "crate") {
                    return Err(syn::Error::new(
                        name.span(),
                        format!(
                            "sentence `{name}` uses a name reserved for Rust paths. Rename the sentence."
                        ),
                    ));
                }
                // Syn accepts `gen` as an identifier, but Rust reserves it in edition 2024.
                let method = if sentence == "gen" || syn::parse_str::<Ident>(&sentence).is_err() {
                    Ident::new_raw(&sentence, name.span())
                } else {
                    Ident::new(&sentence, name.span())
                };
                let visibility = &item.vis;
                let attrs = &item.attrs;
                let method_attrs = method_attributes(attrs);
                constructors.push(quote! {
                    #(#attrs)*
                    #visibility const #name: ::loomcli_core::Phrase = ::loomcli_core::Phrase::constant(
                        ::loomcli_core::__private::Sentence::new::<crate::Messages>(
                            crate::__LOOM_MESSAGE_PACKAGE, #key, #sentence,
                        ),
                        #english::#name,
                        |module| module.downcast_ref::<::std::boxed::Box<dyn #book>>()?.#method(),
                    );
                });
                methods.push(quote! {
                    #(#method_attrs)*
                    #[doc = concat!("Translates the `", #sentence, "` sentence.")]
                    fn #method(&self) -> ::std::option::Option<::std::string::String> { None }
                });
                item.vis = parse_quote!(pub(super));
            }
            Item::Fn(item) if !matches!(item.vis, Visibility::Inherited) => {
                let signature = &item.sig;
                let ReturnType::Type(_, output) = &signature.output else {
                    return Err(invalid_export(item));
                };
                if !is_path(output, "String")
                    || !signature.generics.params.is_empty()
                    || signature.generics.where_clause.is_some()
                    || signature.asyncness.is_some()
                    || !matches!(signature.safety, syn::Safety::Default)
                    || signature.abi.is_some()
                    || signature.variadic.is_some()
                    || signature.constness.is_some()
                {
                    return Err(invalid_export(item));
                }
                let name = &signature.ident;
                let visibility = &item.vis;
                let attrs = &item.attrs;
                let method_attrs = method_attributes(attrs);
                let mut params = Vec::new();
                let mut constructor_params = Vec::new();
                let mut values = Vec::new();
                let mut captured = Vec::new();
                let mut args = Vec::new();

                for (index, input) in signature.inputs.iter().enumerate() {
                    let FnArg::Typed(param) = input else {
                        return Err(invalid_export(&*item));
                    };
                    let binding = match param.pat.as_ref() {
                        Pat::Ident(ident) if ident.subpat.is_none() => ident.ident.clone(),
                        Pat::Wild(_) => format_ident!("_argument_{index}"),
                        _ => {
                            return Err(syn::Error::new_spanned(
                                &param.pat,
                                "expected a sentence parameter name",
                            ));
                        }
                    };
                    let argument = &binding;
                    let ty = &param.ty;
                    params.push(quote!(#binding: #ty));
                    let rendered = format_ident!("__loom_text", span = Span::mixed_site());
                    let slot = syn::Index::from(values.len());
                    if is_str_ref(ty) {
                        constructor_params.push(quote!(#argument: impl ::std::convert::Into<::loomcli_core::MessageText>));
                        values.push(quote!(Some(#argument.into())));
                        args.push(quote!(#rendered[#slot].as_deref().unwrap_or_default()));
                    } else {
                        constructor_params.push(quote!(#argument: #ty));
                        if optional_type(ty).is_some_and(is_str_ref) {
                            values.push(quote!(#argument.map(::std::convert::Into::into)));
                            args.push(quote!(#rendered[#slot].as_deref()));
                        } else {
                            let (capture, lend) = own_argument(ty, argument)?;
                            captured.push(capture);
                            args.push(lend);
                        }
                    }
                }
                let rendered = format_ident!("__loom_text", span = Span::mixed_site());
                let module = format_ident!("__loom_module", span = Span::mixed_site());
                let translator = format_ident!("__loom_translator", span = Span::mixed_site());
                constructors.push(quote! {
                    #(#attrs)*
                    #visibility fn #name(#(#constructor_params),*) -> ::loomcli_core::Phrase {
                        #(#captured)*
                        ::loomcli_core::Phrase::constructed(
                            ::loomcli_core::__private::Sentence::new::<crate::Messages>(
                                crate::__LOOM_MESSAGE_PACKAGE, #key, stringify!(#name),
                            ),
                            ::std::vec![#(#values),*],
                            ::std::sync::Arc::new(move |#module, #rendered| match #module {
                                None => Some(#english::#name(#(#args),*)),
                                Some(#translator) => #translator.downcast_ref::<::std::boxed::Box<dyn #book>>()?.#name(#(#args),*),
                            }),
                        )
                    }
                });
                methods.push(quote! {
                    #(#method_attrs)*
                    #[doc = concat!("Translates the `", stringify!(#name), "` sentence.")]
                    #[allow(unused_variables)]
                    fn #name(&self, #(#params),*) -> ::std::option::Option<::std::string::String> { None }
                });
                item.vis = parse_quote!(pub(super));
            }
            item => {
                let visibility = match item {
                    Item::Const(item) => &item.vis,
                    Item::Fn(item) => &item.vis,
                    Item::Enum(item) => &item.vis,
                    Item::ExternCrate(item) => &item.vis,
                    Item::Mod(item) => &item.vis,
                    Item::Static(item) => &item.vis,
                    Item::Struct(item) => &item.vis,
                    Item::Trait(item) => &item.vis,
                    Item::TraitAlias(item) => &item.vis,
                    Item::Type(item) => &item.vis,
                    Item::Union(item) => &item.vis,
                    Item::Use(item) => &item.vis,
                    _ => continue,
                };
                if !matches!(visibility, Visibility::Inherited) {
                    return Err(invalid_export(item));
                }
            }
        }
    }
    items.insert(
        0,
        parse_quote!(
            #[allow(unused_imports)]
            use super::*;
        ),
    );
    Ok(quote! {
        #module

        #(#constructors)*

        #[doc = concat!("Translations of the `", #key, "` message module.")]
        pub trait #book: ::std::marker::Send + ::std::marker::Sync + 'static {
            #(#methods)*
        }

        #[doc = concat!("Supplies translations for the `", #key, "` message module.")]
        pub fn #module_key(translator: impl #book) -> ::loomcli_core::PhrasebookModule<crate::Messages> {
            let translator: ::std::boxed::Box<dyn #book> = ::std::boxed::Box::new(translator);
            ::loomcli_core::PhrasebookModule::new(#key, translator)
        }
    })
}

fn invalid_export(item: impl quote::ToTokens) -> syn::Error {
    syn::Error::new_spanned(
        item,
        "a visible message must be a function returning String or a const &str",
    )
}

fn is_path(ty: &Type, name: &str) -> bool {
    matches!(ty, Type::Path(path) if path.qself.is_none() && path.path.segments.last()
        .is_some_and(|segment| segment.ident == name && matches!(segment.arguments, PathArguments::None)))
}

fn is_str_ref(ty: &Type) -> bool {
    matches!(ty, Type::Reference(reference) if reference.mutability.is_none()
        && reference.lifetime.is_none() && is_path(&reference.elem, "str"))
}

fn optional_type(ty: &Type) -> Option<&Type> {
    let Type::Path(path) = ty else { return None };
    let last = path.path.segments.last()?;
    let PathArguments::AngleBracketed(args) = &last.arguments else {
        return None;
    };
    match (last.ident == "Option", args.args.len(), args.args.first()) {
        (true, 1, Some(GenericArgument::Type(inner))) => Some(inner),
        _ => None,
    }
}

fn own_argument(ty: &Type, argument: &Ident) -> syn::Result<(TokenStream, TokenStream)> {
    let invalid =
        || syn::Error::new_spanned(ty, "this type cannot be stored as a sentence parameter");
    if let Some(Type::Reference(reference)) = optional_type(ty) {
        if reference.mutability.is_none()
            && reference.lifetime.is_none()
            && is_path(&reference.elem, "Path")
        {
            return Ok((
                quote!(let #argument = #argument.map(::std::borrow::ToOwned::to_owned);),
                quote!(#argument.as_deref()),
            ));
        }
        return Err(invalid());
    }

    match ty {
        Type::Reference(reference)
            if reference.lifetime.is_none() && reference.mutability.is_none() =>
        {
            match reference.elem.as_ref() {
                Type::Slice(slice) if is_str_ref(&slice.elem) => Ok((
                    quote!(let #argument: ::std::vec::Vec<::std::string::String> = #argument.iter().map(|text| (*text).to_owned()).collect();),
                    quote!(&#argument.iter().map(::std::string::String::as_str).collect::<::std::vec::Vec<_>>()),
                )),
                Type::Slice(slice) if is_path(&slice.elem, "String") => Ok((
                    quote!(let #argument = #argument.to_vec();),
                    quote!(&#argument),
                )),
                inner if is_path(inner, "Path") => Ok((
                    quote!(let #argument = #argument.to_owned();),
                    quote!(&#argument),
                )),
                inner if package_type(inner) => Ok((
                    quote!(let #argument = ::std::clone::Clone::clone(#argument);),
                    quote!(&#argument),
                )),
                _ => Err(invalid()),
            }
        }
        // A function pointer with the type in its signature leaves Rust's lints to check that
        // translators can name package types. The stored closure checks Clone, Send, Sync, 'static.
        ty if package_type(ty) => Ok((quote!(), quote!(::std::clone::Clone::clone(&#argument)))),
        _ => Err(invalid()),
    }
}

fn package_type(ty: &Type) -> bool {
    let Type::Path(path) = ty else { return false };
    path.qself.is_none()
        && !is_path(ty, "str")
        && path
            .path
            .segments
            .iter()
            .all(|segment| match &segment.arguments {
                PathArguments::None => true,
                PathArguments::AngleBracketed(args) => args.args.iter().all(|arg| match arg {
                    GenericArgument::Type(ty) => package_type(ty),
                    GenericArgument::Const(_) => true,
                    _ => false,
                }),
                PathArguments::Parenthesized(_) => false,
            })
}

pub(crate) struct Registry {
    package: LitStr,
    entries: Punctuated<Entry, Token![,]>,
}

impl Parse for Registry {
    fn parse(input: ParseStream<'_>) -> syn::Result<Self> {
        let package = input.parse()?;
        input.parse::<Token![,]>()?;
        let entries;
        braced!(entries in input);
        let entries = entries.parse_terminated(Entry::parse, Token![,])?;
        Ok(Self { package, entries })
    }
}

struct Entry {
    attrs: Vec<Attribute>,
    key: Ident,
    module: Path,
}

impl Parse for Entry {
    fn parse(input: ParseStream<'_>) -> syn::Result<Self> {
        let attrs = input.call(Attribute::parse_outer)?;
        let key = input.parse()?;
        input.parse::<Token![=>]>()?;
        let module = input.parse()?;
        Ok(Self { attrs, key, module })
    }
}

impl Registry {
    pub(crate) fn expand(&self) -> syn::Result<TokenStream> {
        let package = &self.package;
        let entries = self
            .entries
            .iter()
            .map(|Entry { attrs, key, module }| {
                let book = trait_name(key)?;
                let first = module.segments.first().map(|segment| &segment.ident);
                let path = match first {
                    _ if module.leading_colon.is_some() => quote!(#module),
                    Some(first) if first == "crate" => quote!(#module),
                    Some(first) if first == "self" => {
                        let segments = module.segments.iter().skip(1);
                        quote!(super::#(#segments)::*)
                    }
                    _ => quote!(super::#module),
                };
                Ok(quote! {
                    #(#attrs)*
                    pub use #path::{#book, #key};
                })
            })
            .collect::<syn::Result<Vec<_>>>()?;
        Ok(quote! {
            #[doc(hidden)]
            const __LOOM_MESSAGE_PACKAGE: &str = #package;
            /// The package marker shared by this crate's message modules and phrasebooks.
            #[non_exhaustive]
            pub struct Messages;
            /// The module traits and constructors that build this crate's phrasebooks.
            pub mod phrasebooks {
                #(#entries)*
            }
        })
    }
}
