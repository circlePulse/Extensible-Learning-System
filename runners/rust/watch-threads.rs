// Stands in for the parts of the standard library that make threads wait for each other. The program is held to the order
// of the picture: a thread may only go on when the picture says that it is its turn. If the program does something else,
// or can't do what the picture shows, that is reported.
// Only one thread runs at a time, so it is always known who printed what. Nobody really sleeps: every lane has a clock of
// its own that is put forward instead, and what comes out says at which time everything could have happened.
#[allow(dead_code, unused, clippy::all)]
mod els_watch {
    use ::std::{cell::Cell, collections::{HashMap, HashSet, VecDeque}, format, io::Write, matches, print, sync::{Condvar, Mutex, MutexGuard}, thread_local, time::{Duration, Instant}, vec};

    pub struct Deed { pub who: &'static str, pub does: &'static str, pub line: u32, pub waits: bool, pub ms: u64, pub busy: u64, pub of: &'static [&'static str], pub text: &'static str } // busy = how long it works before this, as the picture says
    pub const ANY: u64 = u64::MAX;
    const FIRST: u32 = line!(); // the program itself is above this line
    /*PLAN*/

    #[derive(Default)]
    pub struct Channel { pub waiting: VecDeque<u64>, pub senders: usize, pub gone: u64, sent: usize, got: Vec<u64>, room: Option<usize> } // when each message was sent and taken out, and when the last sender went away
    #[derive(Default)]
    pub struct State {
        next: usize,
        tickets: usize,
        runs: Option<usize>,       // the one who runs now
        line: VecDeque<usize>,     // who goes on next, before anything else in the picture
        gate: HashMap<&'static str, (usize, usize)>, // who waits for its turn in the picture, with its ticket and its place there
        aside: Vec<(usize, Box<dyn Fn(&State) -> bool + Send>)>, // waits that the picture does not show
        spawned: usize,
        begun: HashSet<usize>,
        lanes: HashSet<&'static str>,
        pub over: HashSet<&'static str>,
        closing: bool,             // main has done all its work
        ended: bool,               // and is over, and the program with it
        pub holds: HashMap<usize, (&'static str, bool)>, // which lock is with whom, and whether it is only read
        names: HashMap<usize, &'static str>, // what the picture calls each lock
        freed: HashMap<usize, u64>,
        pub scopes: HashMap<usize, vec::Vec<&'static str>>,
        pub channels: vec::Vec<Channel>,
        pub clock: HashMap<&'static str, u64>,
        last: HashMap<&'static str, usize>, // the last thing in the picture that each lane did
        pieces: usize,
        piece: HashMap<&'static str, usize>, // the piece of the output that each lane is writing
    }
    static STATE: Mutex<Option<State>> = Mutex::new(None);
    static MOVED: Condvar = Condvar::new();
    thread_local! { static LANE: Cell<Option<&'static str>> = const { Cell::new(None) }; static WATCHED: Cell<bool> = const { Cell::new(false) }; }

    pub struct Held(MutexGuard<'static, Option<State>>);
    impl ::std::ops::Deref for Held { type Target = State; fn deref(&self) -> &State { self.0.as_ref().unwrap() } }
    impl ::std::ops::DerefMut for Held { fn deref_mut(&mut self) -> &mut State { self.0.as_mut().unwrap() } }
    pub fn state() -> Held { let mut s = STATE.lock().unwrap_or_else(|e| e.into_inner()); s.get_or_insert_default(); Held(s) }
    pub fn lane() -> Option<&'static str> { LANE.get() }
    fn me() -> &'static str { LANE.get().unwrap_or("") } // main has no name when it is not in the picture
    pub fn free(what: &str) -> bool { LEFT_OUT.contains(&what) }

    fn mark(text: String) { print!("\u{1}{text}\u{2}"); ::std::io::stdout().flush().ok(); }
    pub fn verdict(word: &str, text: &str) -> ! { mark(format!("{word} {text}")); ::std::process::exit(0) }
    pub fn wrong(text: String) -> ! { verdict("wrong", &text) }
    pub fn cannot(text: &str) -> ! { verdict("cannot", text) }
    // something that main does while it is not in the picture
    fn unseen(what: &str, line: u32) { mark(format!("?{what} on line {line}")) }

    fn on(line: u32) -> String { if line > 0 { format!(" on line {line}") } else { "".into() } }
    fn told(d: &Deed) -> String {
        let of = d.of.join("\" and \"");
        let what = match d.does {
            "start" => format!("starts \"{of}\""),
            "take" => format!("takes \"{of}\""),
            "give" => format!("gives back \"{of}\""),
            "got" => format!("gets \"{of}\""),
            "wait" if d.of.is_empty() => "waits for a while".into(),
            "wait" => format!("waits for \"{of}\""),
            "woke" => "goes on".into(),
            "send" => format!("sends {}", d.text),
            "receive" => "looks for a message".into(),
            "received" => format!("gets the message {}", d.text),
            "drop" => "is stopped".into(),
            _ => "ends".into(),
        };
        what + &on(d.line)
    }
    fn really(does: &str, line: u32) -> String {
        let what = match does { "start" => "starts a thread", "take" => "takes a lock", "give" => "gives back a lock", "wait" => "waits", "send" => "sends a message", "receive" => "looks for a message", "end" => "ends", "got" => "gets the lock", _ => "goes on" };
        format!("{what}{}", on(line))
    }

    impl State {
        fn ticket(&mut self) -> usize { self.tickets += 1; self.tickets }
        pub fn time(&self, who: &str) -> u64 { self.clock.get(who).copied().unwrap_or(0) }
        fn later(&mut self, who: &'static str, time: u64) { let now = self.time(who); self.clock.insert(who, now.max(time)); }
        // What is printed from now on is this lane's, and comes after what these others have printed so far
        fn write(&mut self, who: &'static str, after: &[usize]) {
            self.pieces += 1;
            let before = self.piece.insert(who, self.pieces);
            let after: vec::Vec<String> = after.iter().copied().chain(before).map(|n| n.to_string()).collect();
            mark(format!(">{}|{who}|{}|{}", self.pieces, self.last.get(who).unwrap_or(&0), after.join(",")));
        }
        // Finds out who goes on. Called whenever somebody stops running
        fn settle(&mut self) {
            for (ticket, done) in ::std::mem::take(&mut self.aside) { if done(self) { self.line.push_back(ticket) } else { self.aside.push((ticket, done)) } }
            if self.runs.is_none() {
                while self.line.is_empty() && self.next < PLAN.len() && PLAN[self.next].does == "drop" {
                    let who = PLAN[self.next].who;
                    if !self.closing { wrong(format!("the picture says that \"{who}\" is stopped, but a thread can only be stopped by the end of the program")) }
                    if !self.lanes.contains(who) || self.over.contains(who) { wrong(format!("the picture says that \"{who}\" is stopped, but by then it is {}", if self.over.contains(who) { "over" } else { "not there" })) }
                    self.over.insert(who);
                    self.next += 1;
                    mark(format!("{}|{}|0", self.next, self.time(MAIN.unwrap_or(""))));
                }
                if let Some(ticket) = self.line.pop_front() { self.runs = Some(ticket) }
                else if self.next == PLAN.len() { verdict("fine", if self.ended || self.gate.is_empty() && self.aside.is_empty() { "" } else { "stuck" }) }
                else {
                    let next = &PLAN[self.next];
                    match self.gate.get(next.who) {
                        Some(&(ticket, at)) if at == self.next && !(self.ended && shown()) => self.runs = Some(ticket),
                        _ if self.ended && !self.over.contains(next.who) => wrong(format!("in the picture, \"{}\" {}, but by then \"main\" has ended, and the program with it", next.who, told(next))),
                        _ => wrong(format!("the picture says that \"{}\" {}, but by then it {}", next.who, told(next), if self.over.contains(next.who) { "is over" } else if self.lanes.contains(next.who) { "is waiting for something else" } else { "is not there" })),
                    }
                }
            }
            MOVED.notify_all();
        }
    }
    fn wait(mut held: Held, ticket: usize) -> Held { while held.runs != Some(ticket) { held = Held(MOVED.wait(held.0).unwrap_or_else(|e| e.into_inner())); } held }

    // Waits until the picture says that it is time for this, and checks that it is this which the picture shows next.
    pub fn turn(who: &'static str, does: &[&str], line: u32, when: impl Fn(&State) -> u64) -> &'static Deed {
        let mut s = state();
        let at = (s.next..PLAN.len()).find(|&i| PLAN[i].who == who && PLAN[i].does != "drop");
        let late = matches!(does[0], "got" | "woke" | "received"); // these come only if somebody else lets them
        let stops = GOES_ON || PLAN.iter().skip(s.next).any(|d| d.who == who && d.does == "drop"); // the picture may stop before this
        let arrived = s.time(who);
        match at {
            None if GOES_ON && s.next == PLAN.len() => verdict("fine", ""),
            None if stops && !late => more(who, &really(does[0], line), arrived),
            None if !late => wrong(format!("\"{who}\" {}, but the picture does not show that", really(does[0], line))),
            Some(i) if !does.contains(&PLAN[i].does) || (PLAN[i].line > 0 && line > 0 && PLAN[i].line != line) => wrong(format!("\"{who}\" {}, but in the picture it {} next", really(does[0], line), told(&PLAN[i]))),
            _ => {}
        }
        let ticket = s.ticket();
        s.gate.insert(who, (ticket, at.unwrap_or(ANY as usize)));
        s.runs = None;
        s.settle();
        let mut s = wait(s, ticket);
        s.gate.remove(who);
        let d = &PLAN[s.next];
        s.next += 1;
        let next = s.next;
        s.last.insert(who, next);
        let time = (s.time(who) + d.busy).max(when(&s));
        s.clock.insert(who, time);
        mark(format!("{next}|{time}|{arrived}"));
        s.write(who, &[]);
        d
    }
    // A wait that the picture does not show
    fn aside(who: &'static str, done: impl Fn(&State) -> bool + Send + 'static) {
        let mut s = state();
        let ticket = s.ticket();
        s.aside.push((ticket, ::std::boxed::Box::new(done)));
        s.runs = None;
        s.settle();
        drop(wait(s, ticket));
    }
    // Something that the picture does not show. That is only right when the picture is over by then
    fn more(who: &str, what: &str, time: u64) { mark(format!("+{who}|{what}|{time}")) }
    fn shown() -> bool { MAIN.is_some() && !free("end") }
    const NOW: fn(&State) -> u64 = |_| 0;
    pub fn now() -> Instant { Instant::now() + Duration::from_millis(state().time(me())) }

    // ---- threads
    pub struct Start { lane: Option<&'static str>, alone: bool, ticket: usize, after: usize }
    pub fn start(line: u32) -> Start {
        let who = lane();
        if WATCHED.get() && who.is_none() || !WATCHED.get() && !matches!(::std::thread::current().name(), Some("main")) { cannot("a thread was started in a way that can't be watched") }
        let (child, alone) = match who {
            Some(who) if !free("start") => (turn(who, &["start"], line, NOW).of[0], false),
            _ if free("start") => { // where it is started says which one it is
                let mut s = state();
                let found = STARTS.iter().enumerate().find(|(i, x)| x.0 == line && !s.begun.contains(i));
                match found { Some((i, x)) => { s.begun.insert(i); (x.1, false) } None => cannot(&format!("line {line} starts a thread that is not in the picture")) }
            }
            _ => { // the thread that starts the others is not in the picture
                let mut s = state(); let n = s.spawned; s.spawned += 1;
                match UNSTARTED.get(n) { Some(&found) => found, None => wrong(format!("line {line} starts one more thread than the picture shows")) }
            }
        };
        let mut s = state();
        let (ticket, after, time, last) = (s.ticket(), s.piece.get(me()).copied().unwrap_or(0), s.time(me()), s.last.get(me()).copied().unwrap_or(0));
        s.line.push_back(ticket);
        s.lanes.insert(child);
        s.clock.insert(child, time);
        s.last.insert(child, last);
        s.write(me(), &[]);
        Start { lane: Some(child), alone, ticket, after }
    }
    impl Start {
        pub fn lane(&self) -> Option<&'static str> { self.lane }
        pub fn enter<T>(self, f: impl FnOnce() -> T) -> T {
            WATCHED.set(true);
            LANE.set(self.lane);
            let who = me();
            wait(state(), self.ticket).write(who, &[self.after]);
            let _ends = Ends(who);
            if self.alone { turn(who, &["start"], 0, NOW); }
            f()
        }
    }
    struct Ends(&'static str);
    impl Drop for Ends {
        fn drop(&mut self) {
            if !free("end") { turn(self.0, &["end"], 0, NOW); }
            let mut s = state();
            s.over.insert(self.0);
            s.runs = None;
            s.settle();
        }
    }
    pub fn run_main<T: ::std::process::Termination>(f: fn() -> T) {
        let who = MAIN.unwrap_or("");
        LANE.set(MAIN);
        { let mut s = state(); s.runs = Some(0); s.lanes.insert(who); s.write(who, &[]); }
        ::std::thread::spawn(lookout);
        f().report();
        state().closing = true;
        if shown() { turn(who, &["end"], 0, NOW); }
        let mut s = state();
        if !shown() { mark(format!("-{}", s.time(who))) }
        s.ended = true;
        s.over.insert(who);
        s.runs = None;
        s.settle(); // says how it went, once everybody has done what the picture shows
        drop(wait(s, ANY as usize));
    }
    // Somebody may run for ever, or wait for something that nobody watches
    fn lookout() {
        let (mut seen, mut since) = ((0, 0), Instant::now());
        loop {
            ::std::thread::sleep(Duration::from_millis(50));
            let s = state();
            if seen != (s.pieces, s.next) { seen = (s.pieces, s.next); since = Instant::now(); continue; }
            if GOES_ON && s.next == PLAN.len() && since.elapsed().as_millis() > 300 { verdict("fine", "") }
            if since.elapsed().as_millis() > 4000 {
                let who = s.piece.iter().max_by_key(|p| p.1).map_or("", |p| *p.0);
                cannot(&format!("{} works for more than 4 seconds without a break, or waits for something that can't be watched", if who.is_empty() { "\"main\"".into() } else { format!("\"{who}\"") }))
            }
        }
    }
    // Waits until these lanes are over, as the picture shows it. Threads that end with their scope can start more of them meanwhile
    pub fn join(children: impl Fn(&State) -> vec::Vec<&'static str> + Clone + Send + 'static, line: u32, scope: bool) {
        let now = || children(&state());
        if now().is_empty() { return }
        let over = { let c = children.clone(); move |s: &State| c(s).iter().all(|c| s.over.contains(c)) };
        let until = { let c = children.clone(); move |s: &State| c(s).iter().map(|c| s.time(c)).max().unwrap_or(0) };
        let Some(who) = lane().filter(|_| !free("join")) else {
            aside(me(), over);
            let mut s = state();
            let (time, after) = (until(&s), children(&s).iter().filter_map(|c| s.piece.get(c).copied()).collect::<vec::Vec<_>>());
            s.later(me(), time);
            return s.write(me(), &after);
        };
        if scope && over(&state()) { return } // nothing left to wait for
        let d = turn(who, &["wait"], line, NOW);
        let differ = |real: &[&'static str]| wrong(format!("\"{who}\" waits for \"{}\"{}, but in the picture it {}", real.join("\" and \""), on(line), told(d)));
        let real = now();
        if d.of.is_empty() || !real.iter().all(|c| d.of.contains(c)) || !scope && !d.of.iter().all(|c| real.contains(c)) { differ(&real) }
        if d.waits { turn(who, &["woke"], 0, until); }
        let real = now();
        if !real.iter().all(|c| d.of.contains(c)) || !d.of.iter().all(|c| real.contains(c)) { differ(&real) }
        if !over(&state()) { wrong(format!("\"{who}\" goes on in the picture before \"{}\" is over", real.join("\" and \""))) }
    }
    pub fn sleep(time: Duration, line: u32) {
        let ms = time.as_millis() as u64;
        let Some(who) = lane().filter(|_| !free("sleep")) else {
            if lane().is_none() && !free("sleep") { unseen("sleeps", line) }
            let mut s = state();
            if GOES_ON && s.next == PLAN.len() { verdict("fine", "") }
            let after = s.time(me()) + ms;
            return s.later(me(), after);
        };
        let d = turn(who, &["wait"], line, NOW);
        if !d.of.is_empty() { wrong(format!("\"{who}\" sleeps on line {line}, but in the picture it {}", told(d))) }
        if d.ms != ANY && d.ms != ms { wrong(format!("\"{who}\" sleeps for {ms} ms on line {line}, not {} ms", d.ms)) }
        let after = { let s = state(); mark(format!("%{}|{ms}", s.next)); s.time(who) + ms };
        if !PLAN.iter().skip(state().next).any(|d| d.who == who && d.does != "drop") { more(who, "goes on", after) }
        turn(who, &["woke"], 0, move |_| after);
    }

    // ---- locks
    pub fn take(id: usize, line: u32, reads: bool) {
        let Some(who) = lane() else {
            unseen("takes a lock", line);
            aside("", move |s| !s.holds.contains_key(&id));
            let mut s = state();
            let time = s.freed.get(&id).copied().unwrap_or(0);
            s.later("", time);
            s.write("", &[]);
            s.holds.insert(id, ("", reads));
            return;
        };
        if free("take") { cannot("it uses locks, which this kind of picture can't show") }
        let d = turn(who, &["take"], line, NOW);
        let thing = d.of[0];
        let taken = {
            let mut s = state();
            match s.names.get(&id) { Some(n) if *n != thing => wrong(format!("line {line} takes \"{n}\", not \"{thing}\"")), None if s.names.values().any(|n| *n == thing) => wrong(format!("line {line} takes another lock than \"{thing}\"")), _ => {} }
            s.names.insert(id, thing);
            s.holds.get(&id).copied()
        };
        match (taken, d.waits) {
            (Some((_, true)), _) if reads => cannot("two threads read at the same time, which this kind of picture can't show"),
            (Some((by, _)), false) => wrong(format!("\"{who}\" can't have \"{thing}\" on line {line}, because \"{}\" still has it", if by.is_empty() { "main" } else { by })),
            (None, true) => wrong(format!("\"{who}\" gets \"{thing}\" at once on line {line}, because it is free")),
            (Some(_), true) => { turn(who, &["got"], 0, move |s| s.freed.get(&id).copied().unwrap_or(0)); if let Some((by, _)) = state().holds.get(&id) { wrong(format!("\"{who}\" gets \"{thing}\" in the picture while \"{by}\" still has it")) } }
            _ => {}
        }
        state().holds.insert(id, (who, reads));
    }
    pub fn give(id: usize) {
        if let Some(who) = lane() {
            let d = turn(who, &["give"], 0, NOW);
            let s = state();
            if s.names.get(&id) != Some(&d.of[0]) { wrong(format!("\"{who}\" gives back \"{}\", not \"{}\"", s.names.get(&id).unwrap_or(&"another lock"), d.of[0])) }
            if d.line > 0 { mark(format!("@{}|{}", s.next, place())) }
        }
        let mut s = state();
        let time = s.time(me());
        s.freed.insert(id, time);
        s.holds.remove(&id);
    }
    // Where in the program this is happening. Nobody calls the end of a block, so the only trace of it is in the notes for a debugger
    fn place() -> u32 {
        let file = file!().rsplit(['/', '\\']).next().unwrap();
        let all = ::std::backtrace::Backtrace::force_capture().to_string();
        all.lines().filter_map(|l| { let (path, rest) = l.trim().strip_prefix("at ")?.split_once(&format!("{file}:"))?; rest.split(':').next()?.parse::<u32>().ok() }).find(|&l| l < FIRST).unwrap_or(0)
    }

    // ---- messages
    fn message(text: String) { mark(format!("={}|{text}", state().next)) }
    pub fn open(room: Option<usize>) -> usize { let mut s = state(); s.channels.push(Channel { senders: 1, room, ..Channel::default() }); s.channels.len() - 1 }
    pub fn send(id: usize, line: u32, text: String) {
        // where there is only room for a few, a message can only go in when one of those before it is out
let room = move |s: &State| { let c = &s.channels[id]; c.room.and_then(|r| c.sent.checked_sub(r)).and_then(|n| c.got.get(n)).copied().unwrap_or(0) };
        let full = move |s: &State| s.channels[id].room.is_some_and(|r| s.channels[id].waiting.len() >= r);
        if let Some(who) = lane() {
            turn(who, &["send"], line, room);
            if full(&state()) { wrong(format!("\"{who}\" sends a message on line {line}, but the channel is still full")) }
            message(text);
        } else { unseen("sends a message", line); aside("", move |s| !full(s)); let mut s = state(); let time = room(&s); s.later("", time); s.write("", &[]) }
        let mut s = state();
        let time = s.time(me());
        s.channels[id].sent += 1;
        s.channels[id].waiting.push_back(time);
    }
    pub fn clone(id: usize) { state().channels[id].senders += 1; }
    pub fn close(id: usize) {
        let mut s = state();
        let time = s.time(me());
        mark(format!("~{}|{time}|{}", me(), s.last.get(me()).unwrap_or(&0)));
        let c = &mut s.channels[id];
        c.senders -= 1;
        c.gone = c.gone.max(time);
    }
    // True when there is a message, and false when no more will come
    pub fn receive(id: usize, line: u32) -> bool {
        let there = |s: &State| !s.channels[id].waiting.is_empty();
        let came = move |s: &State| s.channels[id].waiting.front().copied().unwrap_or(s.channels[id].gone);
        let mut got = false;
        if let Some(who) = lane() {
            if !free("receive") {
                let d = turn(who, &["receive"], line, NOW);
                if there(&state()) && d.waits { wrong(format!("\"{who}\" finds a message at once{}", on(line))) }
                if !there(&state()) && !d.waits { wrong(format!("there is no message for \"{who}\"{} yet", on(line))) }
            }
            let d = turn(who, &["received", "woke"], if free("receive") { line } else { 0 }, came);
            let (there, senders) = { let s = state(); (there(&s), s.channels[id].senders) };
            if d.does == "woke" {
                if there { wrong(format!("there is still a message for \"{who}\" when the picture says that no more will come")) }
                if senders > 0 { wrong(format!("\"{who}\" goes on in the picture without a message, but there are still {senders} senders")) }
            } else if !there { wrong(format!("\"{who}\" gets a message in the picture before there is one")) }
            got = there;
        } else {
            unseen("looks for a message", line);
            aside("", move |s| !s.channels[id].waiting.is_empty() || s.channels[id].senders == 0);
            let mut s = state();
            let time = came(&s);
            s.later("", time);
            s.write("", &[]);
            got = there(&s);
        }
        let mut s = state();
        let time = s.time(me());
        if got { let c = &mut s.channels[id]; c.waiting.pop_front(); c.got.push(time) }
        got
    }
    pub fn received(text: String) { if lane().is_some() { message(text) } }
    // where in the program something is called. What the library calls by itself has no line there
    pub fn line(at: &::std::panic::Location) -> u32 { if at.file() == file!() && at.line() < FIRST { at.line() } else { 0 } }
}

#[allow(dead_code, unused, clippy::all)]
mod std {
    pub use ::std::*;

    pub mod thread {
        use super::super::els_watch as w;
        use ::std::{io, panic::Location, string::String};
        pub use ::std::thread::*;

        pub struct JoinHandle<T>(::std::thread::JoinHandle<T>, Option<&'static str>);
        #[track_caller]
        pub fn spawn<F: FnOnce() -> T + Send + 'static, T: Send + 'static>(f: F) -> JoinHandle<T> { Builder::new().spawn(f).unwrap() }
        impl<T> JoinHandle<T> {
            #[track_caller]
            pub fn join(self) -> ::std::thread::Result<T> { let who = self.1; w::join(move |_| who.into_iter().collect(), w::line(Location::caller()), false); self.0.join() }
            pub fn thread(&self) -> &Thread { self.0.thread() }
            pub fn is_finished(&self) -> bool { w::cannot("it asks whether a thread is finished") }
        }
        #[derive(Debug)]
        pub struct Builder(::std::thread::Builder);
        impl Builder {
            pub fn new() -> Self { Builder(::std::thread::Builder::new()) }
            pub fn name(self, name: String) -> Self { Builder(self.0.name(name)) }
            pub fn stack_size(self, size: usize) -> Self { Builder(self.0.stack_size(size)) }
            #[track_caller]
            pub fn spawn<F: FnOnce() -> T + Send + 'static, T: Send + 'static>(self, f: F) -> io::Result<JoinHandle<T>> {
                let s = w::start(w::line(Location::caller()));
                let lane = s.lane();
                Ok(JoinHandle(self.0.spawn(move || s.enter(f))?, lane))
            }
            #[track_caller]
            pub fn spawn_scoped<'scope, 'env, F: FnOnce() -> T + Send + 'scope, T: Send + 'scope>(self, scope: &'scope Scope<'scope, 'env>, f: F) -> io::Result<ScopedJoinHandle<'scope, T>> {
                let s = w::start(w::line(Location::caller()));
                let (lane, id) = (s.lane(), scope.id());
                w::state().scopes.entry(id).or_default().extend(lane);
                Ok(ScopedJoinHandle(self.0.spawn_scoped(&scope.0, move || s.enter(f))?, lane, id))
            }
        }

        #[repr(transparent)]
        pub struct Scope<'scope, 'env: 'scope>(::std::thread::Scope<'scope, 'env>);
        pub struct ScopedJoinHandle<'scope, T>(::std::thread::ScopedJoinHandle<'scope, T>, Option<&'static str>, usize);
        #[track_caller]
        pub fn scope<'env, F, T>(f: F) -> T where F: for<'scope> FnOnce(&'scope Scope<'scope, 'env>) -> T {
            ::std::thread::scope(|s| {
                let ours: &Scope<'_, 'env> = unsafe { ::std::mem::transmute(s) };
                let id = ours.id();
                w::state().scopes.insert(id, Default::default());
                let result = f(ours);
                w::join(move |s| s.scopes[&id].clone(), 0, true);
                result
            })
        }
        impl<'scope, 'env> Scope<'scope, 'env> {
            fn id(&self) -> usize { self as *const Self as *const () as usize }
            #[track_caller]
            pub fn spawn<F: FnOnce() -> T + Send + 'scope, T: Send + 'scope>(&'scope self, f: F) -> ScopedJoinHandle<'scope, T> { Builder::new().spawn_scoped(self, f).unwrap() }
        }
        impl<'scope, T> ScopedJoinHandle<'scope, T> {
            #[track_caller]
            pub fn join(self) -> ::std::thread::Result<T> {
                let who = self.1;
                if let Some(all) = w::state().scopes.get_mut(&self.2) { all.retain(|l| Some(*l) != who) }
                w::join(move |_| who.into_iter().collect(), w::line(Location::caller()), false);
                self.0.join()
            }
            pub fn thread(&self) -> &Thread { self.0.thread() }
            pub fn is_finished(&self) -> bool { w::cannot("it asks whether a thread is finished") }
        }
        #[track_caller]
        pub fn sleep(time: ::std::time::Duration) { w::sleep(time, w::line(Location::caller())) }
        pub fn park() { w::cannot("it uses thread::park") }
        pub fn park_timeout(_: ::std::time::Duration) { w::cannot("it uses thread::park_timeout") }
    }

    // nobody really sleeps, so the time that this would have taken is added
    pub mod time {
        pub use ::std::time::*;
        use ::std::ops::{Add, AddAssign, Sub, SubAssign};
        #[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug, Hash)]
        pub struct Instant(::std::time::Instant);
        impl Instant {
            pub fn now() -> Self { Instant(super::super::els_watch::now()) }
            pub fn elapsed(&self) -> Duration { Self::now().duration_since(*self) }
            pub fn duration_since(&self, earlier: Instant) -> Duration { self.0.duration_since(earlier.0) }
            pub fn saturating_duration_since(&self, earlier: Instant) -> Duration { self.0.saturating_duration_since(earlier.0) }
            pub fn checked_duration_since(&self, earlier: Instant) -> Option<Duration> { self.0.checked_duration_since(earlier.0) }
            pub fn checked_add(&self, by: Duration) -> Option<Instant> { self.0.checked_add(by).map(Instant) }
            pub fn checked_sub(&self, by: Duration) -> Option<Instant> { self.0.checked_sub(by).map(Instant) }
        }
        impl Add<Duration> for Instant { type Output = Instant; fn add(self, by: Duration) -> Instant { Instant(self.0 + by) } }
        impl Sub<Duration> for Instant { type Output = Instant; fn sub(self, by: Duration) -> Instant { Instant(self.0 - by) } }
        impl Sub<Instant> for Instant { type Output = Duration; fn sub(self, other: Instant) -> Duration { self.0 - other.0 } }
        impl AddAssign<Duration> for Instant { fn add_assign(&mut self, by: Duration) { self.0 += by } }
        impl SubAssign<Duration> for Instant { fn sub_assign(&mut self, by: Duration) { self.0 -= by } }
    }

    pub mod sync {
        use super::super::els_watch as w;
        use ::std::{fmt, ops::{Deref, DerefMut}, panic::Location, sync::atomic::{AtomicUsize, Ordering}};
        pub use ::std::sync::*;
        static LOCKS: AtomicUsize = AtomicUsize::new(1);
        fn id_of(id: &AtomicUsize) -> usize {
            let new = LOCKS.fetch_add(1, Ordering::SeqCst);
            id.compare_exchange(0, new, Ordering::SeqCst, Ordering::SeqCst).map_or_else(|old| old, |_| new)
        }

        macro_rules! guard { ($name:ident) => {
            pub struct $name<'a, T: ?Sized> { id: usize, inner: Option<::std::sync::$name<'a, T>> }
            impl<'a, T: ?Sized> $name<'a, T> { fn of(id: usize, r: LockResult<::std::sync::$name<'a, T>>) -> LockResult<Self> { match r { Ok(g) => Ok($name { id, inner: Some(g) }), Err(e) => Err(PoisonError::new($name { id, inner: Some(e.into_inner()) })) } } }
            impl<T: ?Sized> Deref for $name<'_, T> { type Target = T; fn deref(&self) -> &T { self.inner.as_ref().unwrap() } }
            impl<T: ?Sized + fmt::Debug> fmt::Debug for $name<'_, T> { fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result { (**self).fmt(f) } }
            impl<T: ?Sized + fmt::Display> fmt::Display for $name<'_, T> { fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result { (**self).fmt(f) } }
            impl<T: ?Sized> Drop for $name<'_, T> { fn drop(&mut self) { drop(self.inner.take()); w::give(self.id) } }
        } }
        macro_rules! lock { ($name:ident) => {
            pub struct $name<T: ?Sized> { id: AtomicUsize, inner: ::std::sync::$name<T> }
            impl<T> $name<T> {
                pub const fn new(value: T) -> Self { $name { id: AtomicUsize::new(0), inner: ::std::sync::$name::new(value) } }
                pub fn into_inner(self) -> LockResult<T> { self.inner.into_inner() }
            }
            impl<T: ?Sized> $name<T> {
                pub fn is_poisoned(&self) -> bool { self.inner.is_poisoned() }
                pub fn clear_poison(&self) { self.inner.clear_poison() }
                pub fn get_mut(&mut self) -> LockResult<&mut T> { self.inner.get_mut() }
            }
            impl<T: Default> Default for $name<T> { fn default() -> Self { $name::new(T::default()) } }
            impl<T> From<T> for $name<T> { fn from(value: T) -> Self { $name::new(value) } }
            impl<T: ?Sized + fmt::Debug> fmt::Debug for $name<T> { fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result { self.inner.fmt(f) } }
        } }
        lock!(Mutex); lock!(RwLock); guard!(MutexGuard); guard!(RwLockReadGuard); guard!(RwLockWriteGuard);
        impl<T: ?Sized> DerefMut for MutexGuard<'_, T> { fn deref_mut(&mut self) -> &mut T { self.inner.as_mut().unwrap() } }
        impl<T: ?Sized> DerefMut for RwLockWriteGuard<'_, T> { fn deref_mut(&mut self) -> &mut T { self.inner.as_mut().unwrap() } }
        impl<T: ?Sized> Mutex<T> {
            #[track_caller]
            pub fn lock(&self) -> LockResult<MutexGuard<'_, T>> { let id = id_of(&self.id); w::take(id, w::line(Location::caller()), false); MutexGuard::of(id, self.inner.lock()) }
            pub fn try_lock(&self) -> TryLockResult<MutexGuard<'_, T>> { w::cannot("it uses try_lock") }
        }
        impl<T: ?Sized> RwLock<T> {
            #[track_caller]
            pub fn read(&self) -> LockResult<RwLockReadGuard<'_, T>> { if w::free("RwLock") { w::cannot("it leaves out what happens to an RwLock") } let id = id_of(&self.id); w::take(id, w::line(Location::caller()), true); RwLockReadGuard::of(id, self.inner.read()) }
            #[track_caller]
            pub fn write(&self) -> LockResult<RwLockWriteGuard<'_, T>> { if w::free("RwLock") { w::cannot("it leaves out what happens to an RwLock") } let id = id_of(&self.id); w::take(id, w::line(Location::caller()), false); RwLockWriteGuard::of(id, self.inner.write()) }
            pub fn try_read(&self) -> TryLockResult<RwLockReadGuard<'_, T>> { w::cannot("it uses try_read") }
            pub fn try_write(&self) -> TryLockResult<RwLockWriteGuard<'_, T>> { w::cannot("it uses try_write") }
        }

        pub mod mpsc {
            use super::super::super::els_watch as w;
            use ::std::{panic::Location, string::String};
            pub use ::std::sync::mpsc::*;

            /*SAYS*/
            pub struct Receiver<T>(::std::sync::mpsc::Receiver<T>, usize);
            macro_rules! sender { ($name:ident) => {
                pub struct $name<T>(::std::sync::mpsc::$name<T>, usize);
                impl<T> Clone for $name<T> { fn clone(&self) -> Self { w::clone(self.1); $name(self.0.clone(), self.1) } }
                impl<T> Drop for $name<T> { fn drop(&mut self) { w::close(self.1) } }
                impl<T: Say> $name<T> {
                    #[track_caller]
                    pub fn send(&self, value: T) -> Result<(), SendError<T>> { w::send(self.1, w::line(Location::caller()), says(&value)); self.0.send(value) }
                }
            } }
            sender!(Sender); sender!(SyncSender);
            pub fn channel<T>() -> (Sender<T>, Receiver<T>) {
                if let Some(room) = w::ROOM { w::wrong(format!("the program's channel has no limit, and the picture shows room for {room}")) }
                let ((tx, rx), id) = (::std::sync::mpsc::channel(), w::open(None));
                (Sender(tx, id), Receiver(rx, id))
            }
            pub fn sync_channel<T>(room: usize) -> (SyncSender<T>, Receiver<T>) {
                if room == 0 || !w::free("receive") { w::cannot("it uses sync_channel") }
                if w::ROOM != Some(room) { w::wrong(format!("the program's channel has room for {room}, and the picture shows {}", w::ROOM.map_or("no limit".into(), |r| r.to_string()))) }
                let ((tx, rx), id) = (::std::sync::mpsc::sync_channel(room), w::open(Some(room)));
                (SyncSender(tx, id), Receiver(rx, id))
            }
            impl<T: Say> Receiver<T> {
                #[track_caller]
                pub fn recv(&self) -> Result<T, RecvError> { self.next(w::line(Location::caller())).ok_or(RecvError) }
                fn next(&self, line: u32) -> Option<T> {
                    if !w::receive(self.1, line) { return None }
                    let value = self.0.recv().ok()?;
                    w::received(says(&value));
                    Some(value)
                }
                pub fn try_recv(&self) -> Result<T, TryRecvError> { w::cannot("it uses try_recv") }
                pub fn try_iter(&self) -> Iter<'_, T> { w::cannot("it uses try_iter") }
                pub fn recv_timeout(&self, _: ::std::time::Duration) -> Result<T, RecvTimeoutError> { w::cannot("it uses recv_timeout") }
                pub fn iter(&self) -> Iter<'_, T> { Iter(self) }
            }
            pub struct Iter<'a, T>(&'a Receiver<T>);
            pub struct IntoIter<T>(Receiver<T>);
            impl<T: Say> Iterator for Iter<'_, T> { type Item = T; #[track_caller] fn next(&mut self) -> Option<T> { self.0.next(w::line(Location::caller())) } }
            impl<T: Say> Iterator for IntoIter<T> { type Item = T; #[track_caller] fn next(&mut self) -> Option<T> { self.0.next(w::line(Location::caller())) } }
            impl<T: Say> IntoIterator for Receiver<T> { type Item = T; type IntoIter = IntoIter<T>; fn into_iter(self) -> IntoIter<T> { IntoIter(self) } }
            impl<'a, T: Say> IntoIterator for &'a Receiver<T> { type Item = T; type IntoIter = Iter<'a, T>; fn into_iter(self) -> Iter<'a, T> { Iter(self) } }
        }
    }
}
fn main() { els_watch::run_main(els_main) }
