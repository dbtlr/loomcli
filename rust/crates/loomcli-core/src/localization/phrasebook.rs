use std::any::{Any, TypeId};
use std::collections::BTreeMap;
use std::marker::PhantomData;
use std::sync::Arc;

use super::Sentence;
use crate::{IntoList, Phrase};

/// The generated module trait object, with its concrete trait type erased.
#[doc(hidden)]
pub type ErasedModule = dyn Any + Send + Sync;

/// A translator for one message module of package `P`.
#[must_use]
pub struct PhrasebookModule<P> {
    key: &'static str,
    translator: Arc<ErasedModule>,
    package: PhantomData<fn() -> P>,
}

impl<P> PhrasebookModule<P> {
    /// Binds a translator to the key of its generated module trait.
    #[doc(hidden)]
    pub fn new(key: &'static str, translator: impl Any + Send + Sync) -> Self {
        Self {
            key,
            translator: Arc::new(translator),
            package: PhantomData,
        }
    }
}

/// One package's sentences in one language. Install it under that language through a plugin.
#[must_use]
pub struct Phrasebook<P> {
    modules: BTreeMap<&'static str, Arc<ErasedModule>>,
    package: PhantomData<fn() -> P>,
}

impl<P> Default for Phrasebook<P> {
    fn default() -> Self {
        Self::new()
    }
}

impl<P> Phrasebook<P> {
    /// An empty phrasebook. Its package is inferred from the first module added.
    pub fn new() -> Self {
        Self {
            modules: BTreeMap::new(),
            package: PhantomData,
        }
    }

    /// Sets a message module's translator. All modules belong to the same package.
    pub fn module(mut self, module: PhrasebookModule<P>) -> Self {
        self.modules.insert(module.key, module.translator);
        self
    }
}

/// A phrasebook whose package marker has been erased for plugin installation.
#[doc(hidden)]
#[derive(Clone)]
pub struct InstalledPhrasebook {
    package: TypeId,
    modules: BTreeMap<&'static str, Arc<ErasedModule>>,
}

impl<P: 'static> From<Phrasebook<P>> for InstalledPhrasebook {
    fn from(book: Phrasebook<P>) -> Self {
        Self {
            package: TypeId::of::<P>(),
            modules: book.modules,
        }
    }
}

impl<P: 'static> IntoList<InstalledPhrasebook> for Phrasebook<P> {
    fn into_list(self) -> Vec<InstalledPhrasebook> {
        vec![self.into()]
    }
}

pub(crate) type RegisteredPhrasebooks = BTreeMap<String, Vec<InstalledPhrasebook>>;

#[derive(Clone)]
pub(crate) enum Localizer {
    Phrasebooks(Arc<[InstalledPhrasebook]>),
    Function(Arc<dyn Fn(&Phrase) -> String + Send + Sync>),
    English,
}

impl Localizer {
    pub(crate) const ENGLISH: Self = Self::English;

    pub(crate) fn new(books: Vec<InstalledPhrasebook>) -> Self {
        if books.is_empty() {
            Self::English
        } else {
            Self::Phrasebooks(books.into())
        }
    }

    pub(crate) fn is_english_only(&self) -> bool {
        matches!(self, Self::English)
    }

    pub(crate) fn localize(&self, phrase: &Phrase) -> String {
        match self {
            Self::Function(render) => render(phrase),
            _ => phrase.render(self).into_owned(),
        }
    }

    pub(crate) fn modules(&self, sentence: Sentence) -> impl Iterator<Item = &ErasedModule> {
        let books: &[InstalledPhrasebook] = match self {
            Self::Phrasebooks(books) => books,
            _ => &[],
        };
        let package = sentence.package_type();
        books
            .iter()
            .filter(move |book| book.package == package)
            .filter_map(move |book| book.modules.get(sentence.module).map(Arc::as_ref))
    }
}
