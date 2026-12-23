// Stands in for the parts of tokio that make tasks wait, and writes down what every task does. All tasks share one thread,
// so what happens has only one order, and nothing has to be held back.
#[allow(dead_code, unused, clippy::all)]
mod els_watch {
    use ::std::{boxed::Box, cell::{Cell, RefCell}, future::Future, io::Write, pin::Pin, task::{Context, Poll}, time::Duration};
    /*PLAN*/

    ::std::thread_local! { static NOW: RefCell<Vec<Turn>> = const { RefCell::new(Vec::new()) }; static MARKS: Cell<usize> = const { Cell::new(0) }; static STARTED: RefCell<Vec<(&'static str, usize)>> = const { RefCell::new(Vec::new()) }; }
    struct Turn { who: &'static str, seen: bool, waits: bool, since: usize } // since = how much had happened when it began to wait

    pub fn mark(text: String) { MARKS.set(MARKS.get() + 1); ::std::print!("\u{1}{text}\u{2}"); ::std::io::stdout().flush().ok(); }
    pub fn cannot(text: &str) -> ! { mark(::std::format!("cannot {text}")); ::std::process::exit(0) }
    // Something that the task does. The first thing it does in its turn shows that it has the turn: a task that is only
    // looked at, to see whether it can go on yet, does nothing.
    pub fn act(what: &str) {
        let begins = what.starts_with("wait") || what.starts_with("yield");
        let line = NOW.with_borrow_mut(|n| n.last_mut().map(|t| {
            // others can have worked while it waited, even if it was never put aside
            let first = !t.seen || (what == "woke" && t.waits && MARKS.get() > t.since);
            t.seen = true;
            if begins { t.waits = true; t.since = MARKS.get() + 1 + usize::from(first) } else if what == "woke" { t.waits = false }
            (t.who, first)
        }));
        match line {
            Some((who, first)) => { if first { mark(::std::format!("{who}|run")) } if what != "woke" { mark(::std::format!("{who}|{what}")) } }
            None => mark("|hidden".into()),
        }
    }
    fn child() -> &'static str {
        let by = NOW.with_borrow(|n| n.last().map_or("", |t| t.who));
        let n = STARTED.with_borrow_mut(|s| { match s.iter_mut().find(|x| x.0 == by) { Some(x) => { x.1 += 1; x.1 - 1 } None => { s.push((by, 1)); 0 } } });
        CHILDREN.iter().find(|c| c.0 == by).and_then(|c| c.1.get(n)).copied().unwrap_or("?")
    }

    pub struct Lane<F> { pub who: &'static str, inner: Pin<Box<F>>, waits: bool, begun: bool, done: bool }
    pub fn first<F: Future>(who: &'static str, f: F) -> Lane<F> { Lane { who, inner: Box::pin(f), waits: false, begun: false, done: false } }
    pub fn start<F: Future>(f: F, line: u32) -> Lane<F> {
        let who = child();
        act(&::std::format!("start|{line}||{who}"));
        first(who, f)
    }
    impl<F: Future> Future for Lane<F> {
        type Output = F::Output;
        fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<F::Output> {
            // the first turn counts at once: until its first wait, a task only does things that can't be seen from here
            NOW.with_borrow_mut(|n| n.push(Turn { who: self.who, seen: !self.begun, waits: self.waits, since: 0 }));
            if !self.begun { self.begun = true; mark(::std::format!("{}|run", self.who)); }
            struct Panics<'a>(&'a mut bool);
            impl Drop for Panics<'_> { fn drop(&mut self) { if ::std::thread::panicking() { *self.0 = true; act("end"); NOW.with_borrow_mut(|n| n.pop()); } } }
            let me = &mut *self;
            let result = { let _ends = Panics(&mut me.done); me.inner.as_mut().poll(cx) };
            if result.is_ready() { self.done = true; act("end"); }
            let turn = NOW.with_borrow_mut(|n| n.pop()).unwrap();
            self.waits = turn.waits;
            if result.is_pending() && !turn.waits { mark(::std::format!("{}|hidden", self.who)); }
            result
        }
    }
    impl<F> Drop for Lane<F> { fn drop(&mut self) { if !self.done { mark(::std::format!("{}|drop", self.who)); } } }

    // Something that a task waits for: says so when the waiting starts, and when it is over
    pub struct Wait<F> { inner: Pin<Box<F>>, what: String, begun: bool }
    pub fn wait<F: Future>(f: F, what: String) -> Wait<F> { Wait { inner: Box::pin(f), what, begun: false } }
    impl<F: Future> Future for Wait<F> {
        type Output = F::Output;
        fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<F::Output> {
            if !self.begun { self.begun = true; act(&self.what); }
            let result = self.inner.as_mut().poll(cx);
            if result.is_ready() { act("woke"); }
            result
        }
    }

    // What join! and timeout take: a task that was started before, or a piece of work that starts with them
    pub trait Child { type Work: Future; fn child(self, line: u32) -> (Self::Work, &'static str); }
    impl<F: Future> Child for F { type Work = Lane<F>; fn child(self, line: u32) -> (Lane<F>, &'static str) { let l = start(self, line); let who = l.who; (l, who) } }
    impl<T> Child for super::tokio::task::JoinHandle<T> { type Work = ::tokio::task::JoinHandle<T>; fn child(self, _: u32) -> (Self::Work, &'static str) { (self.0, self.1) } }

    pub fn run_main<F: Future>(f: F) where F::Output: ::std::process::Termination {
        let runtime = ::tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        runtime.block_on(async { match MAIN { Some(who) => { ::std::process::Termination::report(first(who, f).await); } None => { ::std::process::Termination::report(aside(f).await); } } });
        drop(runtime);
        mark("fine".into());
    }
    // main is not in the picture, but what it starts is
    struct Aside<F>(Pin<Box<F>>);
    fn aside<F: Future>(f: F) -> Aside<F> { Aside(Box::pin(f)) }
    impl<F: Future> Future for Aside<F> {
        type Output = F::Output;
        fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<F::Output> {
            NOW.with_borrow_mut(|n| n.push(Turn { who: "", seen: true, waits: false, since: 0 }));
            let result = self.0.as_mut().poll(cx);
            NOW.with_borrow_mut(|n| n.pop());
            result
        }
    }
}

#[allow(dead_code, unused, clippy::all)]
mod tokio {
    pub use ::tokio::*;
    #[track_caller]
    pub fn spawn<F>(f: F) -> task::JoinHandle<F::Output> where F: ::std::future::Future + Send + 'static, F::Output: Send + 'static { task::spawn(f) }

    pub mod task {
        use super::super::els_watch as w;
        use ::std::{future::{Future, IntoFuture}, panic::Location};
        pub use ::tokio::task::*;
        pub struct JoinHandle<T>(pub ::tokio::task::JoinHandle<T>, pub &'static str);
        #[track_caller]
        pub fn spawn<F>(f: F) -> JoinHandle<F::Output> where F: Future + Send + 'static, F::Output: Send + 'static {
            let lane = w::start(f, Location::caller().line());
            let who = lane.who;
            JoinHandle(::tokio::spawn(lane), who)
        }
        impl<T> JoinHandle<T> {
            pub fn abort(&self) { self.0.abort() }
            pub fn abort_handle(&self) -> AbortHandle { self.0.abort_handle() }
            pub fn is_finished(&self) -> bool { self.0.is_finished() }
        }
        impl<T> IntoFuture for JoinHandle<T> {
            type Output = Result<T, JoinError>;
            type IntoFuture = w::Wait<::tokio::task::JoinHandle<T>>;
            #[track_caller]
            fn into_future(self) -> Self::IntoFuture { let line = Location::caller().line(); w::wait(self.0, format!("wait|{line}||{}", self.1)) }
        }
        impl<'a, T> IntoFuture for &'a mut JoinHandle<T> {
            type Output = Result<T, JoinError>;
            type IntoFuture = w::Wait<&'a mut ::tokio::task::JoinHandle<T>>;
            #[track_caller]
            fn into_future(self) -> Self::IntoFuture { let line = Location::caller().line(); w::wait(&mut self.0, format!("wait|{line}||{}", self.1)) }
        }
        #[track_caller]
        pub fn yield_now() -> w::Wait<impl Future<Output = ()>> { let line = Location::caller().line(); w::wait(::tokio::task::yield_now(), format!("yield|{line}")) }
        pub fn spawn_blocking<F, R>(_: F) -> JoinHandle<R> { w::cannot("it uses spawn_blocking") }
        pub fn spawn_local<F>(_: F) -> JoinHandle<()> { w::cannot("it uses spawn_local") }
    }

    pub mod time {
        use super::super::els_watch as w;
        use ::std::{future::Future, panic::Location};
        pub use ::tokio::time::*;
        #[track_caller]
        pub fn sleep(time: Duration) -> w::Wait<::tokio::time::Sleep> { let line = Location::caller().line(); w::wait(::tokio::time::sleep(time), format!("wait|{line}|{}|", time.as_millis())) }
        #[track_caller]
        pub fn timeout<C: w::Child>(time: Duration, work: C) -> impl Future<Output = Result<<C::Work as Future>::Output, error::Elapsed>> {
            let line = Location::caller().line();
            async move { let (work, who) = work.child(line); w::wait(::tokio::time::timeout(time, work), format!("wait|{line}|{}|{who}", time.as_millis())).await }
        }
    }
    macro_rules! els_join {
        (@next $line:ident $names:ident [$($v:ident)*] $f:expr, $($rest:tt)*) => {{ let (work, who) = crate::els_watch::Child::child($f, $line); $names.push(who); crate::tokio::join!(@next $line $names [$($v)* work] $($rest)*) }};
        (@next $line:ident $names:ident [$($v:ident)+]) => { crate::els_watch::wait(async { ::tokio::join!($($v),+) }, ::std::format!("wait|{}||{}", $line, $names.join(","))).await };
        ($($f:expr),+ $(,)?) => {{ let line = line!(); let mut names = ::std::vec::Vec::<&'static str>::new(); crate::tokio::join!(@next line names [] $($f,)+) }};
    }
    pub(crate) use els_join as join;
}

// a thread that sleeps keeps its turn all the while
#[allow(dead_code, unused, clippy::all)]
mod std {
    pub use ::std::*;
    pub mod thread {
        pub use ::std::thread::*;
        #[track_caller]
        pub fn sleep(time: ::std::time::Duration) { super::super::els_watch::act(&format!("work|{}|{}|", ::std::panic::Location::caller().line(), time.as_millis())); ::std::thread::sleep(time) }
    }
}
fn main() { els_watch::run_main(els_main()) }
