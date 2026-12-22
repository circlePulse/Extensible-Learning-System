use std::sync::{mpsc, Arc, Mutex};
use std::thread;
fn main() {
    let n = Arc::new(Mutex::new(0));
    let mut hs = vec![];
    for i in 0..3 {
        let n = Arc::clone(&n);
        hs.push(thread::spawn(move || {
            let mut g = n.lock().unwrap();
            *g += i;
        }));
    }
    for h in hs { h.join().unwrap(); }
    println!("{}", *n.lock().unwrap());
    let (tx, rx) = mpsc::channel();
    let t = thread::spawn(move || { for i in 0..3 { tx.send(i).unwrap(); } });
    for x in rx { println!("{x}"); }
    t.join().unwrap();
    let mut v = vec![1, 2, 3];
    thread::scope(|s| { let (a, b) = v.split_at_mut(1); s.spawn(|| { a[0] = 9; }); s.spawn(|| { b[0] = 8; }); });
    println!("{v:?}");
}
