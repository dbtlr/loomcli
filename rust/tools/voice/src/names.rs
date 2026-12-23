use std::collections::{HashMap, HashSet};

use syn::ext::IdentExt;
use syn::{Item, Path, UseTree};

use crate::gather::Plain;
use crate::reader::{Source, is_test};
use crate::registry::sentence_attribute;

pub(crate) type Module = Vec<String>;

pub(crate) fn module_path(file: &str) -> Module {
    let path = file.strip_suffix(".rs").unwrap_or(file);
    let mut parts = path.split('/').map(str::to_owned).collect::<Vec<_>>();
    if matches!(parts.last().map(String::as_str), Some("lib" | "mod")) {
        parts.pop();
    }
    parts
}

pub(crate) struct Names {
    pub(crate) imports: HashMap<String, Module>,
    pub(crate) functions: HashMap<String, usize>,
    pub(crate) consts: HashMap<String, syn::LitStr>,
}

impl Names {
    pub(crate) fn read<'a>(items: impl IntoIterator<Item = &'a Item>) -> Self {
        let mut names = Self {
            imports: HashMap::new(),
            functions: HashMap::new(),
            consts: HashMap::new(),
        };
        for item in items {
            match item {
                Item::Use(item) => imports(&item.tree, &mut Vec::new(), &mut names.imports),
                Item::Fn(item) if !is_test(&item.attrs) => {
                    names.functions.insert(
                        item.sig.ident.unraw().to_string(),
                        item.sig.ident.span().byte_range().start,
                    );
                }
                Item::Const(item) => {
                    if let Some(value) = crate::format::string(&item.expr) {
                        names
                            .consts
                            .insert(item.ident.unraw().to_string(), value.clone());
                    }
                }
                _ => {}
            }
        }
        names
    }
}

/// Function definitions a qualified path can name in this file.
pub(crate) fn module_functions(
    module: &[String],
    items: &[Item],
    into: &mut HashMap<Module, usize>,
) {
    for item in items {
        match item {
            Item::Fn(item) if !is_test(&item.attrs) => {
                let ident = &item.sig.ident;
                into.insert(
                    appended(module, ident.unraw().to_string()),
                    ident.span().byte_range().start,
                );
            }
            Item::Mod(item) if !is_test(&item.attrs) => {
                if let Some((_, children)) = &item.content {
                    module_functions(
                        &appended(module, item.ident.unraw().to_string()),
                        children,
                        into,
                    );
                }
            }
            _ => {}
        }
    }
}

fn imports(tree: &UseTree, parts: &mut Module, into: &mut HashMap<String, Module>) {
    match tree {
        UseTree::Path(path) => {
            parts.push(path.ident.unraw().to_string());
            imports(&path.tree, parts, into);
            parts.pop();
        }
        UseTree::Name(name) => {
            let name = name.ident.unraw().to_string();
            let mut path = parts.clone();
            if name == "self" {
                if let Some(last) = path.last() {
                    into.insert(last.clone(), path);
                }
            } else {
                path.push(name.clone());
                into.insert(name, path);
            }
        }
        UseTree::Rename(rename) => {
            let mut path = parts.clone();
            if rename.ident != "self" {
                path.push(rename.ident.unraw().to_string());
            }
            into.insert(rename.rename.unraw().to_string(), path);
        }
        UseTree::Group(group) => {
            for child in &group.items {
                imports(child, parts, into);
            }
        }
        UseTree::Glob(_) => {}
    }
}

pub(crate) struct Wording {
    functions: HashSet<Module>,
    /// The functions whose text is plain, which escape control characters alone.
    plain: HashSet<Module>,
    texts: HashSet<Module>,
}

impl Wording {
    pub(crate) fn read(files: &[Source<'_>], plain: &[Plain<'_>]) -> Self {
        let mut wording = Self {
            functions: HashSet::new(),
            plain: HashSet::new(),
            texts: HashSet::new(),
        };
        for file in files.iter().filter(|file| file.is_wording()) {
            wording.add(&module_path(file.path), &file.ast.items);
        }
        for file in files.iter().filter(|file| file.is_wording()) {
            let module = module_path(file.path);
            wording.plain.extend(
                wording
                    .functions
                    .iter()
                    .filter(|path| {
                        path.starts_with(&module)
                            && plain
                                .iter()
                                .any(|text| text.covers(file.path, path.last().map(String::as_str)))
                    })
                    .cloned(),
            );
        }
        wording
    }

    fn add(&mut self, module: &[String], items: &[Item]) {
        let names = Names::read(items);
        self.functions.extend(
            names
                .functions
                .into_keys()
                .map(|name| appended(module, name)),
        );
        self.texts
            .extend(names.consts.into_keys().map(|name| appended(module, name)));
        for item in items {
            if let Item::Mod(nested) = item
                && let Some((_, contents)) = &nested.content
            {
                self.add(
                    &appended(module, nested.ident.unraw().to_string()),
                    contents,
                );
                // The attribute exports only visible sentences at the containing module path.
                if sentence_attribute(nested).is_some() {
                    for item in contents {
                        match item {
                            Item::Fn(item) if !matches!(item.vis, syn::Visibility::Inherited) => {
                                self.functions
                                    .insert(appended(module, item.sig.ident.unraw().to_string()));
                            }
                            Item::Const(item)
                                if !matches!(item.vis, syn::Visibility::Inherited)
                                    && crate::format::string(&item.expr).is_some() =>
                            {
                                self.texts
                                    .insert(appended(module, item.ident.unraw().to_string()));
                            }
                            _ => {}
                        }
                    }
                }
            }
        }
    }

    pub(crate) fn function(&self, path: &[String]) -> bool {
        self.functions.contains(path)
    }

    pub(crate) fn plain(&self, path: &[String]) -> bool {
        self.plain.contains(path)
    }

    pub(crate) fn text(&self, path: &[String]) -> bool {
        self.texts.contains(path)
    }
}

fn appended(parent: &[String], name: String) -> Module {
    let mut path = parent.to_vec();
    path.push(name);
    path
}

pub(crate) fn segments(path: &Path) -> Module {
    path.segments
        .iter()
        .map(|segment| segment.ident.unraw().to_string())
        .collect()
}

pub(crate) fn resolve(module: &[String], path: &[String]) -> Module {
    let mut base = module.to_vec();
    let mut remaining = path;
    match remaining.first().map(String::as_str) {
        Some("crate") => {
            base.clear();
            remaining = &remaining[1..];
        }
        Some("self") => remaining = &remaining[1..],
        _ => {
            while remaining.first().is_some_and(|part| part == "super") {
                base.pop();
                remaining = &remaining[1..];
            }
        }
    }
    base.extend_from_slice(remaining);
    base
}
