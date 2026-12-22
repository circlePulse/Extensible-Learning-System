use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::fmt;
use std::ops::Add;
trait Shape { fn area(&self) -> f64; fn name(&self) -> String { String::from("shape") } }
#[derive(Clone, Copy, Debug, PartialEq, Default)]
struct P { x: f64, y: f64 }
impl Add for P { type Output = P; fn add(self, o: P) -> P { P { x: self.x + o.x, y: self.y + o.y } } }
struct Sq(f64);
struct Ci { r: f64 }
impl Shape for Sq { fn area(&self) -> f64 { self.0 * self.0 } }
impl Shape for Ci { fn area(&self) -> f64 { 3.0 * self.r * self.r } fn name(&self) -> String { "circle".into() } }
impl fmt::Display for Sq { fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result { write!(f, "sq {}", self.0) } }
fn total(v: &[Box<dyn Shape>]) -> f64 { v.iter().map(|s| s.area()).sum() }
fn biggest<T: PartialOrd + Copy>(v: &[T]) -> T {
    let mut b = v[0];
    for &x in v { if x > b { b = x; } }
    b
}
fn make(n: i32) -> impl Fn(i32) -> i32 { move |x| { let y = x + n; y * 2 } }
fn boxed(n: i32) -> Box<dyn Fn(i32) -> i32> { Box::new(move |x| x * n) }
fn compose<A, B, C>(f: impl Fn(A) -> B, g: impl Fn(B) -> C) -> impl Fn(A) -> C { move |x| { let y = f(x); g(y) } }
fn main() {
    let shapes: Vec<Box<dyn Shape>> = vec![Box::new(Sq(2.0)), Box::new(Ci { r: 1.0 })];
    println!("{} {} {}", total(&shapes), shapes[1].name(), shapes[0].name());
    println!("{:?} {}", P { x: 1.0, y: 2.0 } + P::default(), Sq(1.5));
    println!("{} {}", biggest(&[1, 5, 3]), biggest(&[1.5, 0.5]));
    let f = make(3);
    let g = boxed(4);
    let h = compose(&f, &g);
    println!("{} {} {}", f(1), g(2), h(1));
    let mut m = HashMap::new();
    for w in "a b a".split(' ') { *m.entry(w).or_insert(0) += 1; }
    let mut keys: Vec<_> = m.iter().collect();
    keys.sort();
    println!("{keys:?}");
    let b: BTreeMap<_, _> = keys.into_iter().map(|(k, v)| (k.len(), *v)).collect();
    let s: HashSet<i32> = [1, 2, 2].into_iter().collect();
    let mut q = VecDeque::from([1, 2]);
    q.rotate_left(1);
    println!("{b:?} {} {q:?}", s.len());
    let mut counter = 0;
    let mut inc = || { counter += 1; counter };
    inc();
    inc();
    println!("{counter}");
}
