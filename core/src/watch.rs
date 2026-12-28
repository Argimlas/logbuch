use std::{
    collections::{BTreeSet, HashMap},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, MutexGuard,
        mpsc::{self, Receiver},
    },
    thread,
    time::{Duration, Instant},
};

use notify::{Config, Event, EventKindMask, RecommendedWatcher, RecursiveMode, Watcher as _};

use crate::{Error, Folder, Result};

/// One save causes several messages: they are collected until it is quiet.
const QUIET: Duration = Duration::from_millis(200);
/// Reported at the latest after this time, also if it never gets quiet.
const MAX_WAIT: Duration = Duration::from_secs(1);

/// Reports in which folders something was created, changed, renamed or deleted.
/// It doesn't say what: one save can look like anything, depending on the
/// program, so only a look at the files tells.
pub struct Watcher {
    watcher: RecommendedWatcher,
    watched: Arc<Mutex<Watched>>,
}

/// Where a folder is on disk, and the paths it was asked for with. Links can
/// lead to the same folder.
type Watched = HashMap<PathBuf, Vec<String>>;

impl Watcher {
    /// Watches nothing yet. `on_change` gets the paths of the changed folders,
    /// as they were given to [`Watcher::set`].
    pub fn new(on_change: impl Fn(Vec<String>) + Send + 'static) -> Result<Self> {
        let watched = Arc::<Mutex<Watched>>::default();
        let (sender, changes) = mpsc::channel();
        let known = watched.clone();
        let watcher = RecommendedWatcher::new(
            move |event: notify::Result<Event>| {
                // After an error it is unknown what was missed.
                let folders = affected(&lock(&known), event.ok().as_ref());
                if !folders.is_empty() {
                    // Fails only while the program ends.
                    let _ = sender.send(folders);
                }
            },
            // Not when files are only read, else looking would cause the next message.
            Config::default().with_event_kinds(EventKindMask::CORE),
        )
        .map_err(not_watched)?;
        thread::Builder::new()
            .name("changes".into())
            .spawn(move || report(changes, on_change))?;
        Ok(Self { watcher, watched })
    }

    /// Watches these folders and no others, each without its subfolders.
    /// Folders that don't exist or lead out of `folder` are skipped. To be
    /// called again after a change: a folder that was replaced is a new one.
    pub fn set(&mut self, folder: &Folder, paths: &[String]) -> Result<()> {
        let mut wanted = Watched::new();
        for path in paths {
            if let Ok(on_disk) = folder.locate(path) {
                wanted.entry(on_disk).or_default().push(path.clone());
            }
        }
        let before = std::mem::replace(&mut *lock(&self.watched), wanted.clone());
        for gone in before.keys().filter(|path| !wanted.contains_key(*path)) {
            // Fails if the folder was deleted, which ended the watch.
            let _ = self.watcher.unwatch(gone);
        }
        let mut result = Ok(());
        for path in wanted.keys() {
            if let Err(error) = self.watcher.watch(path, RecursiveMode::NonRecursive)
                && path.is_dir()
            {
                result = Err(not_watched(error));
            }
        }
        result
    }
}

fn lock(watched: &Mutex<Watched>) -> MutexGuard<'_, Watched> {
    watched.lock().expect("watching panicked")
}

fn not_watched(error: notify::Error) -> Error {
    Error::NotWatched(error.to_string())
}

/// All folders if `event` is unknown or says that messages were lost.
fn affected(watched: &Watched, event: Option<&Event>) -> BTreeSet<String> {
    let names = |path: &Path| watched.get(path).into_iter().flatten().cloned();
    match event {
        Some(event) if !event.need_rescan() => event
            .paths
            .iter()
            // The folder itself, e.g. when it was deleted, or what is in it.
            .flat_map(|path| names(path).chain(path.parent().into_iter().flat_map(names)))
            .collect(),
        _ => watched.values().flatten().cloned().collect(),
    }
}

/// Runs until the watcher is dropped.
fn report(changes: Receiver<BTreeSet<String>>, on_change: impl Fn(Vec<String>)) {
    while let Ok(mut folders) = changes.recv() {
        let deadline = Instant::now() + MAX_WAIT;
        while let Ok(more) =
            changes.recv_timeout(QUIET.min(deadline.saturating_duration_since(Instant::now())))
        {
            folders.extend(more);
            if Instant::now() >= deadline {
                break;
            }
        }
        on_change(folders.into_iter().collect());
    }
}
