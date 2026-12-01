use std::collections::{BTreeMap, BTreeSet};

use syn::ext::IdentExt;
use syn::parse::{Parse, ParseStream};
use syn::spanned::Spanned;
use syn::{Attribute, Ident, Item, LitStr, Macro, Path, Token, braced};

use crate::reader::Source;
use crate::{Check, Site};

struct Entry {
    key: Ident,
    module: Path,
}

struct Registry(Vec<Entry>);

impl Parse for Registry {
    fn parse(input: ParseStream<'_>) -> syn::Result<Self> {
        input.parse::<LitStr>()?;
        input.parse::<Token![,]>()?;
        let entries;
        braced!(entries in input);
        let mut registry = Vec::new();
        while !entries.is_empty() {
            entries.call(Attribute::parse_outer)?;
            let key = entries.parse()?;
            entries.parse::<Token![=>]>()?;
            let module = entries.call(Path::parse_mod_style)?;
            registry.push(Entry { key, module });
            if !entries.is_empty() {
                entries.parse::<Token![,]>()?;
            }
        }
        if !input.is_empty() {
            input.parse::<Token![,]>()?;
        }
        Ok(Self(registry))
    }
}

fn registries(file: &syn::File) -> impl Iterator<Item = &Macro> {
    file.items.iter().filter_map(|item| match item {
        Item::Macro(item)
            if item
                .mac
                .path
                .segments
                .last()
                .is_some_and(|segment| segment.ident == "message_registry") =>
        {
            Some(&item.mac)
        }
        _ => None,
    })
}

pub(crate) fn sentence_attribute(module: &syn::ItemMod) -> Option<&Attribute> {
    module.attrs.iter().find(|attr| {
        attr.path().is_ident("messages")
            || attr
                .path()
                .segments
                .iter()
                .map(|segment| &segment.ident)
                .eq(["loomcli_core", "messages"])
    })
}

pub(crate) fn find(files: &[Source<'_>]) -> Result<Vec<Site>, String> {
    let Some(root) = files.iter().find(|file| file.path == "lib.rs") else {
        return Ok(Vec::new());
    };
    let mut declarations = registries(&root.ast);
    let Some(declaration) = declarations.next() else {
        return Ok(Vec::new());
    };
    let mut sites = Vec::new();
    for duplicate in declarations {
        sites.push(root.site(
            Check::Registry,
            duplicate.span(),
            "a second message registry",
        ));
    }
    let Registry(entries) = declaration
        .parse_body()
        .map_err(|error| root.error(error))?;
    let mut registered = BTreeMap::new();
    let mut keys = BTreeSet::new();
    for entry in entries {
        let key = entry.key.unraw().to_string();
        let module = &entry.module;
        let mut segments = module.segments.iter();
        if module.leading_colon.is_none()
            && module.segments.len() > 1
            && module
                .segments
                .first()
                .is_some_and(|part| part.ident == "crate" || part.ident == "self")
        {
            segments.next();
        }
        let path = segments
            .map(|part| part.ident.unraw().to_string())
            .collect::<Vec<_>>()
            .join("/");
        let path = format!("{path}.rs");
        if !keys.insert(key.clone()) {
            sites.push(root.site(
                Check::Registry,
                entry.key.span(),
                format!("{key} (duplicate registry key)"),
            ));
        }
        if registered
            .insert(path.clone(), (key, entry.module.span()))
            .is_some()
        {
            sites.push(root.site(
                Check::Registry,
                entry.module.span(),
                format!("{path} (listed twice)"),
            ));
        }
    }
    for file in files.iter().filter(|file| file.is_message()) {
        let key = registered.remove(file.path);
        let expected = file
            .path
            .strip_suffix("/messages.rs")
            .and_then(|parent| parent.rsplit('/').next())
            .unwrap_or("common");
        match &key {
            None => sites.push(root.site(
                Check::Registry,
                declaration.path.span(),
                format!("{} (not registered)", file.path),
            )),
            Some((key, span)) if key != expected => sites.push(root.site(
                Check::Registry,
                *span,
                format!("{} (under {key}, expected {expected})", file.path),
            )),
            Some(_) => {}
        }
        let mut modules = Vec::new();
        for item in &file.ast.items {
            match item {
                Item::Use(_) => {}
                Item::Mod(module)
                    if module.content.is_some() && sentence_attribute(module).is_some() =>
                {
                    modules.push(module);
                }
                _ => sites.push(file.site(Check::Registry, item.span(), file.text(item.span()))),
            }
        }
        for attr in &file.ast.attrs {
            // A module-level rustdoc comment is represented as an inner doc attribute by syn.
            if !attr.path().is_ident("doc") {
                sites.push(file.site(Check::Registry, attr.span(), file.text(attr.span())));
            }
        }
        let [module] = modules.as_slice() else {
            sites.push(file.site(
                Check::Registry,
                file.ast.span(),
                "expected one inline module with #[loomcli_core::messages]",
            ));
            continue;
        };
        if let (Some((key, span)), Some(attribute)) = (key, sentence_attribute(module)) {
            let field = attribute
                .parse_args::<syn::MetaNameValue>()
                .map_err(|error| file.error(error))?;
            let module_key = crate::format::string(&field.value).map(LitStr::value);
            if key == expected
                && (!field.path.is_ident("module") || module_key.as_deref() != Some(&key))
            {
                sites.push(root.site(
                    Check::Registry,
                    span,
                    format!(
                        "{} (under {key}, attribute names {})",
                        file.path,
                        module_key.as_deref().unwrap_or("no module key")
                    ),
                ));
            }
        }
    }
    for (path, (key, span)) in registered {
        sites.push(root.site(
            Check::Registry,
            span,
            format!("{key} (names no message module at {path})"),
        ));
    }
    Ok(sites)
}
