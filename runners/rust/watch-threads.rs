// Stands in for the parts of the standard library that make threads wait for each other. The program is held to the order
// of the picture: a thread may only go on when the picture says that it is its turn. If the program does something else,
// or can't do what the picture shows, that is reported.
#[allow(dead_code, unused, clippy::all)]
mod els_watch {
    use ::std::{any::type_name, cell::Cell, collections::{HashMap, HashSet}, fmt::Debug, io::Write, sync::{Condvar, Mutex, MutexGuard}, time::Duration};

    pub struct Deed { pub who: &'static str, pub does: &'static str, pub line: u32, pub waits: bool, pub ms: u64, pub of: &'static [&'static str], pub text: &'static str }
    pub const ANY: u64 = u64::MAX;
    /*PLAN*/

    #[derive(Default)]
    pub struct State {
        next: usize,
        busy: usize, // threads that are doing something now. The next deed waits until all are at the gate, so the output has only one order
        gate: HashMap<&'static str, String>, // who is waiting for its turn, to do what
        spawned: usize,
        begun: HashSet<usize>,
        pub over: HashSet<&'static str>,
        pub holds: HashMap<usize, &'static str>, // which lock is with whom
        names: HashMap<usize, &'static str>, // what the picture calls each lock
    }
    static STATE: Mutex<Option<State>> = Mutex::new(None);
    static MOVED: Condvar = Condvar::new();
    ::std::thread_local! { static LANE: Cell<Option<&'static str>> = const { Cell::new(None) }; static WATCHED: Cell<bool> = const { Cell::new(false) }; }

    pub fn state() -> MutexGuard<'static, Option<State>> { let mut s = STATE.lock().unwrap_or_else(|e| e.into_inner()); s.get_or_insert_default(); s }
    pub fn lane() -> Option<&'static str> { LANE.get() }
    pub fn free(what: &str) -> bool { LEFT_OUT.contains(&what) }

    pub fn verdict(word: &str, text: &str) -> ! {
        ::std::print!("\u{1}{word} {text}\u{2}");
        ::std::io::stdout().flush().ok();
        ::std::process::exit(0)
    }
    pub fn wrong(text: String) -> ! { verdict("wrong", &text) }
    pub fn cannot(text: &str) -> ! { verdict("cannot", text) }

    fn told(d: &Deed) -> String {
        let of = d.of.join("\" and \"");
        let what = match d.does {
            "start" => ::std::format!("starts \"{of}\""),
            "take" => ::std::format!("takes \"{of}\""),
            "give" => ::std::format!("gives back \"{of}\""),
            "got" => ::std::format!("gets \"{of}\""),
            "wait" if d.of.is_empty() => "waits for a while".into(),
            "wait" => ::std::format!("waits for \"{of}\""),
            "woke" => "goes on".into(),
            "send" => ::std::format!("sends {}", d.text),
            "receive" => "looks for a message".into(),
            "received" => ::std::format!("gets the message {}", d.text),
            _ => "ends".into(),
        };
        if d.line > 0 { ::std::format!("{what} on line {}", d.line) } else { what }
    }
    fn really(does: &str, line: u32) -> String {
        let what = match does { "start" => "starts a thread", "take" => "takes a lock", "give" => "gives back a lock", "wait" => "waits", "send" => "sends a message", "receive" => "looks for a message", "end" => "ends", "got" => "gets the lock", _ => "goes on" };
        if line > 0 { ::std::format!("{what} on line {line}") } else { what.into() }
    }

    // Waits until the picture says that it is time for this, and checks that it is this which the picture shows next.
    pub fn turn(who: &'static str, does: &[&str], line: u32) -> &'static Deed {
        let mut guard = state();
        guard.as_mut().unwrap().busy -= 1;
        guard.as_mut().unwrap().gate.insert(who, really(does[0], line));
        MOVED.notify_all();
        loop {
            let s = guard.as_mut().unwrap();
            let at = (s.next..PLAN.len()).find(|&i| PLAN[i].who == who);
            let late = ::std::matches!(does[0], "got" | "woke" | "received"); // these come only if somebody else lets them
            if s.next == PLAN.len() && GOES_ON { verdict("fine", "") }
            match at {
                None if !late => wrong(::std::format!("\"{who}\" {}, but the picture does not show that", really(does[0], line))),
                Some(i) if !does.contains(&PLAN[i].does) || (PLAN[i].line > 0 && line > 0 && PLAN[i].line != line) => wrong(::std::format!("\"{who}\" {}, but in the picture it {} next", really(does[0], line), told(&PLAN[i]))),
                Some(i) if i == s.next && s.busy == 0 => {
                    s.next += 1;
                    s.busy += 1;
                    s.gate.remove(who);
                    ::std::print!("\u{1}{}\u{2}", s.next);
                    MOVED.notify_all();
                    return &PLAN[i];
                }
                _ => {}
            }
            if s.busy == 0 {
                if s.next == PLAN.len() { verdict("fine", if s.gate.is_empty() { "" } else { "stuck" }) }
                let next = &PLAN[s.next];
                if !s.gate.contains_key(next.who) { wrong(::std::format!("the picture says that \"{}\" {}, but by then it {}", next.who, told(next), if s.over.contains(next.who) { "is over" } else { "is not there" })) }
            }
            let (g, time) = MOVED.wait_timeout(guard, Duration::from_millis(2000)).unwrap_or_else(|e| e.into_inner());
            guard = g;
            if time.timed_out() { let s = guard.as_ref().unwrap(); if s.next < PLAN.len() { wrong(::std::format!("the program never gets to the point where \"{}\" {}", PLAN[s.next].who, told(&PLAN[s.next]))) } }
        }
    }

    // ---- threads
    pub struct Start(Option<&'static str>, bool);
    pub fn start(line: u32) -> Start {
        let me = lane();
        if WATCHED.get() && me.is_none() || !WATCHED.get() && !::std::matches!(::std::thread::current().name(), Some("main")) { cannot("a thread was started in a way that can't be watched") }
        let (child, own) = match me {
            Some(who) if !free("start") => (Some(turn(who, &["start"], line).of[0]), false),
            _ if free("start") => { // where it is started says which one it is
                let mut g = state(); let s = g.as_mut().unwrap();
                match STARTS.iter().enumerate().find(|(i, x)| x.0 == line && !s.begun.contains(i)) { Some((i, x)) => { s.begun.insert(i); (Some(x.1), false) } None => cannot(&::std::format!("line {line} starts a thread that is not in the picture")) }
            }
            _ => { // the thread that starts the others is not in the picture
                let mut g = state(); let s = g.as_mut().unwrap(); let n = s.spawned; s.spawned += 1;
                match UNSTARTED.get(n) { Some(&(who, alone)) => (Some(who), alone), None => wrong(::std::format!("line {line} starts one more thread than the picture shows")) }
            }
        };
        state().as_mut().unwrap().busy += 1; // it counts from now on, even if it needs a moment to get going
        Start(child, own)
    }
    impl Start {
        pub fn lane(&self) -> Option<&'static str> { self.0 }
        pub fn enter<T>(self, f: impl FnOnce() -> T) -> T {
            WATCHED.set(true);
            LANE.set(self.0);
            let _ends = self.0.map(Ends);
            if self.1 { turn(self.0.unwrap(), &["start"], 0); }
            f()
        }
    }
    pub struct Ends(pub &'static str);
    impl Drop for Ends {
        fn drop(&mut self) {
            if !free("end") { turn(self.0, &["end"], 0); }
            let mut g = state(); let s = g.as_mut().unwrap();
            s.busy -= 1;
            s.over.insert(self.0);
            MOVED.notify_all();
        }
    }
    pub fn run_main<T: ::std::process::Termination>(f: fn() -> T) {
        if let Some(who) = MAIN {
            LANE.set(Some(who));
            state().as_mut().unwrap().busy += 1;
            let _ends = Ends(who);
            f().report();
        } else { f().report(); }
        let mut guard = state();
        loop {
            let s = guard.as_ref().unwrap();
            if s.next == PLAN.len() { verdict("fine", "") }
            if s.busy == 0 && s.gate.is_empty() { wrong(::std::format!("the program is over before \"{}\" {}", PLAN[s.next].who, told(&PLAN[s.next]))) }
            let (g, time) = MOVED.wait_timeout(guard, Duration::from_millis(2000)).unwrap_or_else(|e| e.into_inner());
            guard = g;
            if time.timed_out() { wrong("the program is over before the picture is".into()) }
        }
    }
    // waits until these lanes are over, as the picture shows it
    pub fn join(children: &[&'static str], line: u32, plain: bool) {
        let Some(who) = lane() else { return };
        if children.is_empty() { return }
        if free("join") { return aside(children) }
        if !plain && state().as_ref().unwrap().over.is_superset(&children.iter().copied().collect()) { return } // the end of a scope, with nothing left to wait for
        let d = turn(who, &["wait"], line);
        if d.of.is_empty() || !children.iter().all(|c| d.of.contains(c)) || !d.of.iter().all(|c| children.contains(c)) { wrong(::std::format!("\"{who}\" waits for \"{}\"{}, but in the picture it {}", children.join("\" and \""), if line > 0 { ::std::format!(" on line {line}") } else { "".into() }, told(d))) }
        if d.waits { turn(who, &["woke"], 0); }
        if !children.iter().all(|c| state().as_ref().unwrap().over.contains(c)) { wrong(::std::format!("\"{who}\" goes on in the picture before \"{}\" is over", children.join("\" and \""))) }
    }
    // the picture leaves this wait out on purpose
    fn aside(children: &[&'static str]) {
        let mut guard = state();
        guard.as_mut().unwrap().busy -= 1;
        MOVED.notify_all();
        while !children.iter().all(|c| guard.as_ref().unwrap().over.contains(c)) { guard = MOVED.wait(guard).unwrap_or_else(|e| e.into_inner()); }
        guard.as_mut().unwrap().busy += 1;
    }
    pub fn sleep(time: Duration, line: u32) {
        let Some(who) = lane() else { return ::std::thread::sleep(time) };
        if free("sleep") { return }
        let d = turn(who, &["wait"], line);
        if !d.of.is_empty() { wrong(::std::format!("\"{who}\" sleeps on line {line}, but in the picture it {}", told(d))) }
        if d.ms != ANY && u128::from(d.ms) != time.as_millis() { wrong(::std::format!("\"{who}\" sleeps for {} ms on line {line}, not {} ms", time.as_millis(), d.ms)) }
        turn(who, &["woke"], 0);
    }

    // ---- locks
    pub fn take(id: usize, line: u32) {
        let Some(who) = lane() else { return };
        if free("take") { cannot("it uses locks, which this kind of picture can't show") }
        let d = turn(who, &["take"], line);
        let thing = d.of[0];
        let taken = {
            let mut g = state(); let s = g.as_mut().unwrap();
            match s.names.get(&id) { Some(n) if *n != thing => wrong(::std::format!("line {line} takes \"{n}\", not \"{thing}\"")), None if s.names.values().any(|n| *n == thing) => wrong(::std::format!("line {line} takes another lock than \"{thing}\"")), _ => {} }
            s.names.insert(id, thing);
            s.holds.get(&id).copied()
        };
        match (taken, d.waits) {
            (Some(by), false) => wrong(::std::format!("\"{who}\" can't have \"{thing}\" on line {line}, because \"{by}\" still has it")),
            (None, true) => wrong(::std::format!("\"{who}\" gets \"{thing}\" at once on line {line}, because it is free")),
            (Some(_), true) => { turn(who, &["got"], 0); if let Some(by) = state().as_ref().unwrap().holds.get(&id) { wrong(::std::format!("\"{who}\" gets \"{thing}\" in the picture while \"{by}\" still has it")) } }
            _ => {}
        }
        state().as_mut().unwrap().holds.insert(id, who);
    }
    pub fn give(id: usize) {
        let Some(who) = lane() else { return };
        let d = turn(who, &["give"], 0);
        let mut g = state(); let s = g.as_mut().unwrap();
        if s.names.get(&id) != Some(&d.of[0]) { wrong(::std::format!("\"{who}\" gives back \"{}\", not \"{}\"", s.names.get(&id).unwrap_or(&"another lock"), d.of[0])) }
        s.holds.remove(&id);
    }

    // ---- messages
    // what a message says, for the kinds of values that are easy to read
    pub fn text<T>(value: &T) -> Option<String> {
        let at = value as *const T;
        macro_rules! read { ($($t:ty),*) => { $(if type_name::<T>() == type_name::<$t>() { return Some(::std::format!("{:?}", unsafe { &*at.cast::<$t>() })) })* } }
        read!(String, &'static str, i8, i16, i32, i64, i128, isize, u8, u16, u32, u64, u128, usize, f32, f64, bool, char, (), (i32, i32), (usize, usize), (usize, i32), (u32, u32), (usize, u64), (usize, String), (u32, String), (i32, String), (&'static str, i32), (&'static str, u32), (String, i32), Vec<i32>, Vec<u32>, Vec<u8>, Vec<String>, Option<i32>, Option<String>);
        None
    }
    pub fn compare(who: &str, real: Option<String>, d: &Deed, line: u32) {
        let clean = |s: &str| s.chars().filter(|c| !c.is_whitespace() && *c != '"' && *c != '\'').collect::<String>();
        if let Some(real) = real { if clean(&real) != clean(d.text) { wrong(::std::format!("\"{who}\" {} the message {real} on line {line}, not {}", if d.does == "send" { "sends" } else { "gets" }, d.text)) } }
    }
}

#[allow(dead_code, unused, clippy::all)]
mod std {
    pub use ::std::*;

    pub mod thread {
        use super::super::els_watch as w;
        use ::std::panic::Location;
        pub use ::std::thread::*;

        pub struct JoinHandle<T>(::std::thread::JoinHandle<T>, Option<&'static str>);
        #[track_caller]
        pub fn spawn<F: FnOnce() -> T + Send + 'static, T: Send + 'static>(f: F) -> JoinHandle<T> {
            let s = w::start(Location::caller().line());
            let lane = s.lane();
            JoinHandle(::std::thread::spawn(move || s.enter(f)), lane)
        }
        impl<T> JoinHandle<T> {
            #[track_caller]
            pub fn join(self) -> ::std::thread::Result<T> { w::join(self.1.as_slice(), Location::caller().line(), true); self.0.join() }
            pub fn thread(&self) -> &Thread { self.0.thread() }
            pub fn is_finished(&self) -> bool { w::cannot("it asks whether a thread is finished") }
        }

        #[repr(transparent)]
        pub struct Scope<'scope, 'env: 'scope>(::std::thread::Scope<'scope, 'env>);
        pub struct ScopedJoinHandle<'scope, T>(::std::thread::ScopedJoinHandle<'scope, T>, Option<&'static str>);
        ::std::thread_local! { static INSIDE: ::std::cell::RefCell<Vec<Vec<&'static str>>> = const { ::std::cell::RefCell::new(Vec::new()) }; }
        #[track_caller]
        pub fn scope<'env, F, T>(f: F) -> T where F: for<'scope> FnOnce(&'scope Scope<'scope, 'env>) -> T {
            INSIDE.with_borrow_mut(|i| i.push(Vec::new()));
            ::std::thread::scope(|s| {
                let ours: &Scope<'_, 'env> = unsafe { ::std::mem::transmute(s) };
                let result = f(ours);
                let left = INSIDE.with_borrow_mut(|i| i.pop()).unwrap_or_default();
                w::join(&left, 0, false);
                result
            })
        }
        impl<'scope, 'env> Scope<'scope, 'env> {
            #[track_caller]
            pub fn spawn<F: FnOnce() -> T + Send + 'scope, T: Send + 'scope>(&'scope self, f: F) -> ScopedJoinHandle<'scope, T> {
                let s = w::start(Location::caller().line());
                let lane = s.lane();
                INSIDE.with_borrow_mut(|i| if let Some(all) = i.last_mut() { all.extend(lane) });
                ScopedJoinHandle(self.0.spawn(move || s.enter(f)), lane)
            }
        }
        impl<'scope, T> ScopedJoinHandle<'scope, T> {
            #[track_caller]
            pub fn join(self) -> ::std::thread::Result<T> {
                INSIDE.with_borrow_mut(|i| if let Some(all) = i.last_mut() { all.retain(|l| Some(*l) != self.1) });
                w::join(self.1.as_slice(), Location::caller().line(), true);
                self.0.join()
            }
        }
        #[track_caller]
        pub fn sleep(time: ::std::time::Duration) { w::sleep(time, Location::caller().line()) }
        pub fn park() { w::cannot("it uses thread::park") }
    }

    pub mod sync {
        use super::super::els_watch as w;
        use ::std::{fmt, ops::{Deref, DerefMut}, panic::Location, sync::atomic::{AtomicUsize, Ordering}};
        pub use ::std::sync::*;
        static LOCKS: AtomicUsize = AtomicUsize::new(1);

        pub struct Mutex<T: ?Sized> { id: AtomicUsize, inner: ::std::sync::Mutex<T> }
        pub struct MutexGuard<'a, T: ?Sized> { id: usize, inner: Option<::std::sync::MutexGuard<'a, T>> }
        impl<T> Mutex<T> {
            pub const fn new(value: T) -> Self { Mutex { id: AtomicUsize::new(0), inner: ::std::sync::Mutex::new(value) } }
            pub fn into_inner(self) -> LockResult<T> { self.inner.into_inner() }
        }
        impl<T: ?Sized> Mutex<T> {
            fn id(&self) -> usize {
                let new = LOCKS.fetch_add(1, Ordering::SeqCst);
                self.id.compare_exchange(0, new, Ordering::SeqCst, Ordering::SeqCst).map_or_else(|old| old, |_| new)
            }
            #[track_caller]
            pub fn lock(&self) -> LockResult<MutexGuard<'_, T>> {
                let id = self.id();
                w::take(id, Location::caller().line());
                match self.inner.lock() { Ok(g) => Ok(MutexGuard { id, inner: Some(g) }), Err(e) => Err(PoisonError::new(MutexGuard { id, inner: Some(e.into_inner()) })) }
            }
            pub fn try_lock(&self) -> TryLockResult<MutexGuard<'_, T>> { w::cannot("it uses try_lock") }
            pub fn is_poisoned(&self) -> bool { self.inner.is_poisoned() }
            pub fn get_mut(&mut self) -> LockResult<&mut T> { self.inner.get_mut() }
        }
        impl<T: Default> Default for Mutex<T> { fn default() -> Self { Mutex::new(T::default()) } }
        impl<T> From<T> for Mutex<T> { fn from(value: T) -> Self { Mutex::new(value) } }
        impl<T: ?Sized + fmt::Debug> fmt::Debug for Mutex<T> { fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result { self.inner.fmt(f) } }
        impl<T: ?Sized> Deref for MutexGuard<'_, T> { type Target = T; fn deref(&self) -> &T { self.inner.as_ref().unwrap() } }
        impl<T: ?Sized> DerefMut for MutexGuard<'_, T> { fn deref_mut(&mut self) -> &mut T { self.inner.as_mut().unwrap() } }
        impl<T: ?Sized + fmt::Debug> fmt::Debug for MutexGuard<'_, T> { fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result { (**self).fmt(f) } }
        impl<T: ?Sized + fmt::Display> fmt::Display for MutexGuard<'_, T> { fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result { (**self).fmt(f) } }
        impl<T: ?Sized> Drop for MutexGuard<'_, T> { fn drop(&mut self) { drop(self.inner.take()); w::give(self.id) } }

        pub mod mpsc {
            use super::super::super::els_watch as w;
            use ::std::{panic::Location, sync::{Arc, atomic::{AtomicUsize, Ordering::SeqCst}}};
            pub use ::std::sync::mpsc::*;

            #[derive(Default)]
            struct Count { waiting: AtomicUsize, senders: AtomicUsize }
            pub struct Sender<T>(::std::sync::mpsc::Sender<T>, Arc<Count>);
            pub struct Receiver<T>(::std::sync::mpsc::Receiver<T>, Arc<Count>);
            pub fn channel<T>() -> (Sender<T>, Receiver<T>) {
                if let Some(room) = w::ROOM { w::wrong(format!("the program's channel has no limit, and the picture shows room for {room}")) }
                let (tx, rx) = ::std::sync::mpsc::channel();
                let count = Arc::new(Count { waiting: 0.into(), senders: 1.into() });
                (Sender(tx, Arc::clone(&count)), Receiver(rx, count))
            }
            pub fn sync_channel<T>(room: usize) -> (SyncSender<T>, Receiver<T>) {
                if room == 0 || !w::free("receive") { w::cannot("it uses sync_channel") }
                if w::ROOM != Some(room) { w::wrong(format!("the program's channel has room for {room}, and the picture shows {}", w::ROOM.map_or("no limit".into(), |r| r.to_string()))) }
                let (tx, rx) = ::std::sync::mpsc::sync_channel(room);
                let count = Arc::new(Count { waiting: 0.into(), senders: 1.into() });
                (SyncSender(tx, Arc::clone(&count)), Receiver(rx, count))
            }
            pub struct SyncSender<T>(::std::sync::mpsc::SyncSender<T>, Arc<Count>);
            impl<T> Clone for SyncSender<T> { fn clone(&self) -> Self { self.1.senders.fetch_add(1, SeqCst); SyncSender(self.0.clone(), Arc::clone(&self.1)) } }
            impl<T> Drop for SyncSender<T> { fn drop(&mut self) { self.1.senders.fetch_sub(1, SeqCst); } }
            impl<T> SyncSender<T> {
                #[track_caller]
                pub fn send(&self, value: T) -> Result<(), SendError<T>> {
                    let line = Location::caller().line();
                    if let Some(who) = w::lane() { let d = w::turn(who, &["send"], line); w::compare(who, w::text(&value), d, line); }
                    self.1.waiting.fetch_add(1, SeqCst);
                    self.0.send(value)
                }
            }
            impl<T> Clone for Sender<T> { fn clone(&self) -> Self { self.1.senders.fetch_add(1, SeqCst); Sender(self.0.clone(), Arc::clone(&self.1)) } }
            impl<T> Drop for Sender<T> { fn drop(&mut self) { self.1.senders.fetch_sub(1, SeqCst); } }
            impl<T> Sender<T> {
                #[track_caller]
                pub fn send(&self, value: T) -> Result<(), SendError<T>> {
                    let line = Location::caller().line();
                    if let Some(who) = w::lane() { let d = w::turn(who, &["send"], line); w::compare(who, w::text(&value), d, line); }
                    self.1.waiting.fetch_add(1, SeqCst);
                    self.0.send(value)
                }
            }
            impl<T> Receiver<T> {
                #[track_caller]
                pub fn recv(&self) -> Result<T, RecvError> { self.next(Location::caller().line()).ok_or(RecvError) }
                fn next(&self, line: u32) -> Option<T> {
                    let Some(who) = w::lane() else { return self.0.recv().ok() };
                    if !w::free("receive") {
                        let d = w::turn(who, &["receive"], line);
                        let there = self.1.waiting.load(SeqCst) > 0;
                        if there && d.waits { w::wrong(format!("\"{who}\" finds a message at once on line {line}")) }
                        if !there && !d.waits { w::wrong(format!("there is no message for \"{who}\" on line {line} yet")) }
                    }
                    let d = w::turn(who, &["received", "woke"], if w::free("receive") { line } else { 0 });
                    let (there, senders) = (self.1.waiting.load(SeqCst) > 0, self.1.senders.load(SeqCst));
                    if d.does == "woke" {
                        if there { w::wrong(format!("there is still a message for \"{who}\" when the picture says that no more will come")) }
                        if senders > 0 { w::wrong(format!("\"{who}\" goes on in the picture without a message, but there are still {senders} senders")) }
                        return None;
                    }
                    if !there { w::wrong(format!("\"{who}\" gets a message in the picture before there is one")) }
                    self.1.waiting.fetch_sub(1, SeqCst);
                    let value = self.0.recv().ok()?;
                    w::compare(who, w::text(&value), d, line);
                    Some(value)
                }
                pub fn try_recv(&self) -> Result<T, TryRecvError> { w::cannot("it uses try_recv") }
                pub fn recv_timeout(&self, _: ::std::time::Duration) -> Result<T, RecvTimeoutError> { w::cannot("it uses recv_timeout") }
                pub fn iter(&self) -> Iter<'_, T> { Iter(self) }
            }
            pub struct Iter<'a, T>(&'a Receiver<T>);
            pub struct IntoIter<T>(Receiver<T>);
            impl<T> Iterator for Iter<'_, T> { type Item = T; #[track_caller] fn next(&mut self) -> Option<T> { self.0.next(Location::caller().line()) } }
            impl<T> Iterator for IntoIter<T> { type Item = T; #[track_caller] fn next(&mut self) -> Option<T> { self.0.next(Location::caller().line()) } }
            impl<T> IntoIterator for Receiver<T> { type Item = T; type IntoIter = IntoIter<T>; fn into_iter(self) -> IntoIter<T> { IntoIter(self) } }
            impl<'a, T> IntoIterator for &'a Receiver<T> { type Item = T; type IntoIter = Iter<'a, T>; fn into_iter(self) -> Iter<'a, T> { Iter(self) } }
        }
    }
}
fn main() { els_watch::run_main(els_main) }
