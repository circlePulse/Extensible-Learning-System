// Watches a program while it runs. After every statement it writes down which variables there are, where they live, what
// is in them, and which blocks of the heap were taken and given back. The app adds this to a copy of a course's own
// programs, to compare them with the pictures of memory that the course shows.
#[allow(warnings)]
mod __els {
    use std::alloc::{GlobalAlloc, Layout, System};
    use std::cell::Cell;
    use std::fmt::Write as _;
    use std::sync::Mutex;

    // Memory that is given back is kept as it was, so an address never stands for two blocks and an old pointer can
    // still be followed. Programs in a course are small enough for that.
    struct Watched;
    #[global_allocator]
    static HEAP: Watched = Watched;
    const MOST: usize = 256 << 20;
    const MOST_LOOKS: usize = 4000;
    const MOST_TOLD: usize = 5 << 20;

    thread_local! {
        static BUSY: Cell<u32> = const { Cell::new(0) };
        static THREAD: Cell<usize> = const { Cell::new(0) };
    }
    struct Quiet;
    fn quiet() -> Quiet { let _ = BUSY.try_with(|b| b.set(b.get() + 1)); Quiet }
    impl Drop for Quiet { fn drop(&mut self) { let _ = BUSY.try_with(|b| b.set(b.get() - 1)); } }
    fn watching() -> bool { BUSY.try_with(|b| b.get() == 0).unwrap_or(false) }

    unsafe impl GlobalAlloc for Watched {
        unsafe fn alloc(&self, l: Layout) -> *mut u8 {
            let p = unsafe { System.alloc(l) };
            if watching() { let _q = quiet(); note("+", p as usize, l.size(), 0); }
            p
        }
        unsafe fn dealloc(&self, p: *mut u8, l: Layout) {
            if !watching() { return unsafe { System.dealloc(p, l) }; }
            let _q = quiet();
            note("-", p as usize, l.size(), 0);
        }
        unsafe fn realloc(&self, p: *mut u8, l: Layout, size: usize) -> *mut u8 {
            if !watching() { return unsafe { System.realloc(p, l, size) }; }
            let _q = quiet();
            unsafe {
                let new = System.alloc(Layout::from_size_align_unchecked(size, l.align()));
                std::ptr::copy_nonoverlapping(p, new, l.size().min(size));
                note(">", p as usize, size, new as usize);
                new
            }
        }
    }

    struct Entry { id: usize, name: &'static str, place: usize, size: usize, kind: &'static str, look: Option<fn(usize, &mut Pen)>, state: &'static str, parts: Vec<&'static str>, ended: bool }
    struct Frame { id: usize, thread: usize, callable: usize, gap: usize, entries: Vec<Entry> }
    struct World { started: bool, looks: usize, told: usize, held: usize, next: usize, threads: usize, blocks: String, frames: Vec<Frame>, waiting: Vec<(usize, usize)> }
    static WORLD: Mutex<World> = Mutex::new(World { started: false, looks: 0, told: 0, held: 0, next: 1, threads: 0, blocks: String::new(), frames: Vec::new(), waiting: Vec::new() });
    fn world() -> std::sync::MutexGuard<'static, World> { WORLD.lock().unwrap_or_else(|e| e.into_inner()) }

    fn note(what: &str, at: usize, size: usize, new: usize) {
        let mut w = world();
        if !w.started { return; }
        if what != "-" { w.held += size; }
        if w.held > MOST { eprintln!("the program asks for more memory than can be watched"); std::process::exit(97); }
        let _ = write!(w.blocks, "[\"{what}\",{at},{size},{new}],");
    }
    fn thread() -> usize { THREAD.with(|t| { if t.get() == 0 { let mut w = world(); w.threads += 1; t.set(w.threads); } t.get() }) }

    // gap: a place between two statements, or 0 for the end of the program, 1 for a function that is over, 2 for a panic
    fn tell(w: &mut World, gap: usize, line: usize, printed: usize) {
        if !w.started || w.looks >= MOST_LOOKS || w.told >= MOST_TOLD { return; }
        w.looks += 1;
        let mut p = Pen { text: String::new(), depth: 0, left: 4000 };
        let _ = write!(p.text, "{{\"gap\":{gap},\"line\":{line},\"mark\":{printed},\"blocks\":[{}0],\"frames\":[", w.blocks);
        w.blocks.clear();
        for f in &w.frames {
            let _ = write!(p.text, "{{\"id\":{},\"thread\":{},\"callable\":{},\"gap\":{},\"slots\":[", f.id, f.thread, f.callable, f.gap);
            for e in &f.entries {
                let _ = write!(p.text, "{{\"id\":{},\"name\":\"{}\",\"at\":{},\"size\":{},\"type\":", e.id, e.name, e.place, e.size);
                p.quote(e.kind);
                let _ = write!(p.text, ",\"state\":\"{}\",\"parts\":{:?},\"holds\":", if e.ended { "ended" } else { e.state }, e.parts);
                match e.look { Some(look) if !e.ended && matches!(e.state, "live" | "part") && e.place != 0 => look(e.place, &mut p), _ => p.text.push_str("null") }
                p.text.push_str("},");
            }
            p.text.push_str("0]},");
        }
        p.text.push_str("0]}");
        w.told += p.text.len();
        use std::io::Write as _;
        let mut out = std::io::stdout().lock();
        let _ = write!(out, "\u{1}{}\u{2}", p.text);
        let _ = out.flush();
    }
    fn mark(n: usize) { use std::io::Write as _; let _ = write!(std::io::stdout().lock(), "\u{1}{n}\u{2}"); }
    // A function that has ended is only over once its parameters are gone too, so what is left of it shows a little later.
    fn settle(w: &mut World, thread: usize) {
        while let Some(i) = w.waiting.iter().position(|x| x.0 == thread) { let (_, n) = w.waiting.remove(i); tell(w, 1, n & 0xffff_ffff, n); }
    }

    pub fn begin() {
        let _q = quiet();
        thread();
        world().started = true;
        let usual = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            let _q = quiet();
            let line = info.location().filter(|l| l.file().ends_with("main.rs")).map_or(0, |l| l.line() as usize);
            { let mut w = world(); tell(&mut w, 2, line, 0); }
            usual(info);
        }));
    }
    pub fn end() { let _q = quiet(); let t = thread(); let mut w = world(); settle(&mut w, t); tell(&mut w, 0, 0, 0); }

    pub struct Inside(usize, usize);
    pub fn enter(callable: usize, close: usize) -> Inside {
        let _q = quiet();
        let thread = thread();
        let mut w = world();
        settle(&mut w, thread);
        let id = w.next;
        w.next += 1;
        w.frames.push(Frame { id, thread, callable, gap: 0, entries: Vec::new() });
        Inside(id, close)
    }
    impl Drop for Inside {
        fn drop(&mut self) {
            let _q = quiet();
            let thread = thread();
            let mut w = world();
            settle(&mut w, thread);
            w.frames.retain(|f| f.id != self.0);
            if w.looks < MOST_LOOKS {
                let n = (w.next << 32) | self.1;
                w.next += 1;
                w.waiting.push((thread, n));
                mark(n);
            }
        }
    }

    pub struct Gap { gap: usize, frame: usize, new: Vec<usize> }
    pub fn gap(gap: usize) -> Gap {
        let _q = quiet();
        let thread = thread();
        let mut w = world();
        settle(&mut w, thread);
        let frame = w.frames.iter_mut().rev().find(|f| f.thread == thread).map_or(0, |f| { f.gap = gap; f.id });
        Gap { gap, frame, new: Vec::new() }
    }
    impl Gap {
        fn put(&mut self, name: &'static str, place: usize, size: usize, kind: &'static str, look: Option<fn(usize, &mut Pen)>) {
            let _q = quiet();
            let mut w = world();
            let id = w.next;
            w.next += 1;
            let Some(f) = w.frames.iter_mut().find(|f| f.id == self.frame) else { return };
            if let Some(e) = f.entries.iter_mut().find(|e| e.name == name && (e.place == place || e.place == 0) && !e.ended) {
                e.place = place; e.size = size; e.kind = kind; e.look = look; e.state = "live"; e.parts.clear();
                return;
            }
            f.entries.push(Entry { id, name, place, size, kind, look, state: "live", parts: Vec::new(), ended: false });
            self.new.push(id);
        }
        pub fn see<T: Look>(&mut self, name: &'static str, p: *const T) {
            self.put(name, p as usize, size_of::<T>(), std::any::type_name::<T>(), Some(|p, pen| pen.go(|pen| unsafe { T::look(p as *const T, pen) })));
        }
        // for a value whose parts have types that nothing is known about
        pub fn thin<T: Thin>(&mut self, name: &'static str, p: *const T) {
            self.put(name, p as usize, size_of::<T>(), std::any::type_name::<T>(), Some(|p, pen| unsafe { T::thin(p as *const T, pen) }));
        }
        pub fn blind<T>(&mut self, name: &'static str, p: *const T) {
            self.put(name, p as usize, size_of::<T>(), std::any::type_name::<T>(), Some(|_, pen| pen.text.push_str("{\"k\":\"?\"}")));
        }
        // lent, moved, spent (a loan that is over), or not given a value yet
        pub fn stands(&mut self, name: &'static str, state: &'static str) {
            let _q = quiet();
            let mut w = world();
            let id = w.next;
            w.next += 1;
            let Some(f) = w.frames.iter_mut().find(|f| f.id == self.frame) else { return };
            if let Some(e) = f.entries.iter_mut().rev().find(|e| e.name == name && !e.ended) { e.state = if state == "lent" { "live" } else { state }; e.parts.clear(); return; }
            f.entries.push(Entry { id, name, place: 0, size: 0, kind: "", look: None, state, parts: Vec::new(), ended: false });
            self.new.push(id);
        }
        // one field has moved away
        pub fn without(&mut self, name: &'static str, part: &'static str) {
            let _q = quiet();
            let mut w = world();
            let Some(f) = w.frames.iter_mut().find(|f| f.id == self.frame) else { return };
            if let Some(e) = f.entries.iter_mut().rev().find(|e| e.name == name && !e.ended) { e.parts.push(part); }
        }
        pub fn done(&mut self) { let _q = quiet(); let mut w = world(); let g = self.gap; tell(&mut w, g, 0, 0); }
    }
    impl Drop for Gap {
        fn drop(&mut self) {
            let _q = quiet();
            let mut w = world();
            let Some(f) = w.frames.iter_mut().find(|f| f.id == self.frame) else { return };
            for e in f.entries.iter_mut().filter(|e| self.new.contains(&e.id)) { e.ended = true; }
        }
    }

    pub struct Pen { text: String, depth: usize, left: usize }
    impl Pen {
        fn quote(&mut self, s: &str) {
            self.text.push('"');
            for c in s.chars() { match c { '"' => self.text.push_str("\\\""), '\\' => self.text.push_str("\\\\"), c if (c as u32) < 32 || c == '\u{7f}' => { let _ = write!(self.text, "\\u{:04x}", c as u32); } c => self.text.push(c) } }
            self.text.push('"');
        }
        fn go(&mut self, f: impl FnOnce(&mut Pen)) {
            if self.depth > 12 || self.left == 0 { self.text.push_str("{\"k\":\"?\"}"); return; }
            self.depth += 1; self.left -= 1;
            f(self);
            self.depth -= 1;
        }
        fn word(&mut self, s: &str) { self.text.push_str("{\"k\":\"n\",\"v\":"); self.quote(s); self.text.push('}'); }
        fn pointer(&mut self, how: &str, to: usize, len: usize, unit: usize) { let _ = write!(self.text, "{{\"k\":\"p\",\"how\":\"{how}\",\"to\":{to},\"len\":{len},\"unit\":{unit}"); }
        fn room(&mut self, cap: usize) { let _ = write!(self.text, ",\"cap\":{cap}"); }
        fn counts(&mut self, strong: usize, weak: usize) { let _ = write!(self.text, ",\"counts\":{{\"strong\":{strong},\"weak\":{weak}}}"); }
        // a pointer to a trait object has a second part, which leads to the table with the methods of its type
        fn table<T: ?Sized>(&mut self, to: &*const T) { if std::any::type_name::<T>().starts_with("dyn ") { let _ = write!(self.text, ",\"vtable\":{}", unsafe { (to as *const *const T as *const [usize; 2]).read() }[1]); } }
        fn letters(&mut self, bytes: &[u8]) { self.text.push_str(",\"text\":"); self.quote(&String::from_utf8_lossy(&bytes[..bytes.len().min(4096)])); }
        unsafe fn row<T: Look>(&mut self, p: *const T, len: usize) {
            self.text.push('[');
            for i in 0..len.min(256) { self.go(|pen| unsafe { T::look(p.wrapping_add(i), pen) }); self.text.push(','); }
            self.text.push_str("0]");
        }
        pub fn open(&mut self, name: &str, variant: &str) { self.text.push_str("{\"k\":\"s\",\"name\":"); self.quote(name); if !variant.is_empty() { self.text.push_str(",\"variant\":"); self.quote(variant); } self.text.push_str(",\"parts\":["); }
        pub fn part<T: Look>(&mut self, name: &str, p: *const T) { self.head(name, p); self.go(|pen| unsafe { T::look(p, pen) }); self.text.push_str("},"); }
        pub fn thin<T: Thin>(&mut self, name: &str, p: *const T) { self.head(name, p); unsafe { T::thin(p, self) }; self.text.push_str("},"); }
        pub fn blind<T>(&mut self, name: &str, p: *const T) { self.head(name, p); self.text.push_str("{\"k\":\"?\"}},"); }
        fn head<T>(&mut self, name: &str, p: *const T) { self.text.push_str("{\"name\":"); self.quote(name); let _ = write!(self.text, ",\"at\":{},\"type\":", p as usize); self.quote(std::any::type_name::<T>()); self.text.push_str(",\"holds\":"); }
        pub fn shut(&mut self) { self.text.push_str("0]}"); }
    }

    // What is in a value. "shown" adds what a pointer to it can say about it: its text or its items.
    pub trait Look {
        unsafe fn look(p: *const Self, pen: &mut Pen);
        unsafe fn aim(p: *const Self, how: &str, pen: &mut Pen) { pen.pointer(how, p as *const u8 as usize, 1, unsafe { size_of_val(&*p) }); pen.text.push_str(",\"items\":["); pen.go(|pen| unsafe { Self::look(p, pen) }); pen.text.push_str(",0]"); }
    }
    pub trait Thin { unsafe fn thin(p: *const Self, pen: &mut Pen); }

    macro_rules! plain { ($($t:ty)*) => { $(impl Look for $t { unsafe fn look(p: *const Self, pen: &mut Pen) { let v = unsafe { *p }; pen.word(&format!("{v:?}")); } })* } }
    plain! { i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 }
    impl Look for bool { unsafe fn look(p: *const Self, pen: &mut Pen) { let v = unsafe { *(p as *const u8) }; pen.word(if v == 1 { "true" } else { "false" }); } }
    impl Look for char { unsafe fn look(p: *const Self, pen: &mut Pen) { let v = unsafe { *(p as *const u32) }; pen.word(&format!("{:?}", char::from_u32(v).unwrap_or('?'))); } }
    impl Look for () { unsafe fn look(_: *const Self, pen: &mut Pen) { pen.word("()"); } }

    impl Look for str {
        unsafe fn look(p: *const Self, pen: &mut Pen) { pen.word("text"); }
        unsafe fn aim(p: *const Self, how: &str, pen: &mut Pen) { let s = unsafe { &*(p as *const [u8]) }; pen.pointer(how, s.as_ptr() as usize, s.len(), 1); pen.letters(s); }
    }
    impl<T: Look> Look for [T] {
        unsafe fn look(p: *const Self, pen: &mut Pen) { let s = unsafe { &*p }; let _ = write!(pen.text, "{{\"k\":\"a\",\"unit\":{},\"items\":", size_of::<T>()); unsafe { pen.row(s.as_ptr(), s.len()) }; pen.text.push('}'); }
        unsafe fn aim(p: *const Self, how: &str, pen: &mut Pen) { let s = unsafe { &*p }; pen.pointer(how, s.as_ptr() as usize, s.len(), size_of::<T>()); pen.text.push_str(",\"items\":"); unsafe { pen.row(s.as_ptr(), s.len()) }; }
    }
    impl<T: Look, const N: usize> Look for [T; N] { unsafe fn look(p: *const Self, pen: &mut Pen) { unsafe { <[T]>::look(std::ptr::slice_from_raw_parts(p as *const T, N), pen) } } }

    impl Look for String { unsafe fn look(p: *const Self, pen: &mut Pen) { let s = unsafe { &*p }; pen.pointer("owns", s.as_ptr() as usize, s.len(), 1); pen.room(s.capacity()); pen.letters(s.as_bytes()); pen.text.push('}'); } }
    impl<T: Look> Look for Vec<T> { unsafe fn look(p: *const Self, pen: &mut Pen) { let s = unsafe { &*p }; pen.pointer("owns", s.as_ptr() as usize, s.len(), size_of::<T>()); pen.room(s.capacity()); pen.text.push_str(",\"items\":"); unsafe { pen.row(s.as_ptr(), s.len()) }; pen.text.push('}'); } }
    impl<T: Look + ?Sized> Look for Box<T> { unsafe fn look(p: *const Self, pen: &mut Pen) { unsafe { T::aim(&raw const **p, "owns", pen) }; pen.text.push('}'); } }
    impl<T: Look + ?Sized> Look for &T { unsafe fn look(p: *const Self, pen: &mut Pen) { unsafe { T::aim(&raw const **p, "shared", pen) }; pen.text.push('}'); } }
    impl<T: Look + ?Sized> Look for &mut T { unsafe fn look(p: *const Self, pen: &mut Pen) { unsafe { T::aim(&raw const **p, "exclusive", pen) }; pen.text.push('}'); } }
    impl<T: Look + ?Sized> Look for std::rc::Rc<T> { unsafe fn look(p: *const Self, pen: &mut Pen) { let r = unsafe { &*p }; unsafe { T::aim(std::rc::Rc::as_ptr(r), "owns", pen) }; pen.counts(std::rc::Rc::strong_count(r), std::rc::Rc::weak_count(r)); pen.text.push('}'); } }
    impl<T: Look + ?Sized> Look for std::sync::Arc<T> { unsafe fn look(p: *const Self, pen: &mut Pen) { let r = unsafe { &*p }; unsafe { T::aim(std::sync::Arc::as_ptr(r), "owns", pen) }; pen.counts(std::sync::Arc::strong_count(r), std::sync::Arc::weak_count(r)); pen.text.push('}'); } }
    impl<T> Look for std::rc::Weak<T> { unsafe fn look(p: *const Self, pen: &mut Pen) { let r = unsafe { &*p }; pen.pointer("weak", r.as_ptr() as usize, 1, size_of::<T>()); pen.counts(r.strong_count(), r.weak_count()); pen.text.push('}'); } }
    impl<T> Look for std::sync::Weak<T> { unsafe fn look(p: *const Self, pen: &mut Pen) { let r = unsafe { &*p }; pen.pointer("weak", r.as_ptr() as usize, 1, size_of::<T>()); pen.counts(r.strong_count(), r.weak_count()); pen.text.push('}'); } }
    // a raw pointer may lead nowhere, so nobody follows it
    impl<T: ?Sized> Look for *const T { unsafe fn look(p: *const Self, pen: &mut Pen) { pen.pointer("raw", unsafe { *p } as *const u8 as usize, 1, 0); pen.text.push('}'); } }
    impl<T: ?Sized> Look for *mut T { unsafe fn look(p: *const Self, pen: &mut Pen) { pen.pointer("raw", unsafe { *p } as *const u8 as usize, 1, 0); pen.text.push('}'); } }

    impl<T: Look> Look for Option<T> { unsafe fn look(p: *const Self, pen: &mut Pen) { match unsafe { &*p } { None => pen.open("Option", "None"), Some(v) => { pen.open("Option", "Some"); pen.part("0", v) } } pen.shut(); } }
    impl<T: Look, E: Look> Look for Result<T, E> { unsafe fn look(p: *const Self, pen: &mut Pen) { match unsafe { &*p } { Ok(v) => { pen.open("Result", "Ok"); pen.part("0", v) } Err(v) => { pen.open("Result", "Err"); pen.part("0", v) } } pen.shut(); } }
    impl<T: Look> Look for Cell<T> { unsafe fn look(p: *const Self, pen: &mut Pen) { pen.open("Cell", ""); pen.part("value", p as *const T); pen.shut(); } }
    impl<T: Look> Look for std::cell::RefCell<T> { unsafe fn look(p: *const Self, pen: &mut Pen) { let c = unsafe { &*p }; pen.open("RefCell", ""); pen.part("value", c.as_ptr() as *const T); pen.shut(); } }
    impl<T: Look> Look for Mutex<T> { unsafe fn look(p: *const Self, pen: &mut Pen) { pen.open("Mutex", ""); match unsafe { &*p }.try_lock() { Ok(g) => { let v: *const T = &*g; pen.part("value", v) } Err(_) => pen.blind("value", p) } pen.shut(); } }
    macro_rules! tuples { ($($($t:ident $i:tt)*;)*) => { $(impl<$($t: Look),*> Look for ($($t,)*) { unsafe fn look(p: *const Self, pen: &mut Pen) { pen.open("", ""); $(pen.part(stringify!($i), unsafe { &raw const (*p).$i });)* pen.shut(); } })* } }
    tuples! { A 0; A 0 B 1; A 0 B 1 C 2; A 0 B 1 C 2 D 3; A 0 B 1 C 2 D 3 E 4; A 0 B 1 C 2 D 3 E 4 F 5; }

    macro_rules! thin { ($($t:ty, $how:expr;)*) => { $(impl<T: ?Sized> Thin for $t { unsafe fn thin(p: *const Self, pen: &mut Pen) { let to: *const T = unsafe { &raw const **p }; pen.pointer($how, to as *const u8 as usize, 1, unsafe { size_of_val(&*to) }); pen.table(&to); pen.text.push('}'); } })* } }
    thin! { &T, "shared"; &mut T, "exclusive"; Box<T>, "owns"; }
    impl<T: ?Sized> Thin for std::rc::Rc<T> { unsafe fn thin(p: *const Self, pen: &mut Pen) { let r = unsafe { &*p }; pen.pointer("owns", std::rc::Rc::as_ptr(r) as *const u8 as usize, 1, size_of_val(&**r)); pen.counts(std::rc::Rc::strong_count(r), std::rc::Rc::weak_count(r)); pen.text.push('}'); } }
    impl<T: ?Sized> Thin for std::sync::Arc<T> { unsafe fn thin(p: *const Self, pen: &mut Pen) { let r = unsafe { &*p }; pen.pointer("owns", std::sync::Arc::as_ptr(r) as *const u8 as usize, 1, size_of_val(&**r)); pen.counts(std::sync::Arc::strong_count(r), std::sync::Arc::weak_count(r)); pen.text.push('}'); } }
    impl<T> Thin for Vec<T> { unsafe fn thin(p: *const Self, pen: &mut Pen) { let s = unsafe { &*p }; pen.pointer("owns", s.as_ptr() as usize, s.len(), size_of::<T>()); pen.room(s.capacity()); pen.text.push('}'); } }
}
