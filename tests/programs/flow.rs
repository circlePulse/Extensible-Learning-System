use std::error::Error;
struct Noisy(&'static str);
impl Drop for Noisy { fn drop(&mut self) { let n = self.0; println!("drop {n}"); } }
const fn twice(n: usize) -> usize { let m = n * 2; m }
const SIZE: usize = twice(3);
static GREETING: &str = "hello";
macro_rules! square { ($x:expr) => {{ let y = $x; y * y }}; }
mod shapes {
    pub mod deep { pub fn five() -> i32 { let f = crate::shapes::four(); f + 1 } }
    fn four() -> i32 { 4 }
    #[derive(Debug, Clone, Copy)] pub enum Dir { Up, Down }
    impl Dir { pub fn turn(self) -> Self { match self { Dir::Up => Dir::Down, Dir::Down => Dir::Up } } }
}
fn parse(s: &str) -> Result<i32, Box<dyn Error>> {
    let n: i32 = s.trim().parse()?;
    if n < 0 { return Err("negative".into()); }
    Ok(n)
}
fn first<'a>(a: &'a str, _b: &str) -> &'a str { let Some(w) = a.split(' ').next() else { return ""; }; w }
fn fact(n: u64) -> u64 { if n <= 1 { return 1; } n * fact(n - 1) }
fn main() -> Result<(), Box<dyn Error>> {
    let _a = Noisy("a");
    let x = 5;
    let x = x * 2;
    { let x = "inner"; println!("{x}"); }
    println!("{x} {SIZE} {GREETING} {} {}", square!(3), shapes::deep::five());
    let v = 'outer: loop {
        let mut i = 0;
        loop { i += 1; if i == 3 { break 'outer i * 2; } }
    };
    println!("{v} {:?} {}", shapes::Dir::Up.turn(), fact(5));
    let b = Noisy("b");
    drop(b);
    println!("{} {:?}", first("one two", "x"), parse("-1").map_err(|e| e.to_string()));
    let (mut a, b);
    a = 1;
    b = 2;
    a += b;
    println!("{a}");
    let t = (1, (2.5, 'c'), [1u8; 3]);
    let (p, (q, _), [r, ..]) = t;
    println!("{p}{q}{r}");
    let r = std::panic::catch_unwind(|| { let z = vec![1]; z[3] });
    println!("{}", r.is_err());
    let s = unsafe { let p = &raw const x; *p };
    println!("{s}");
    #[derive(Debug)] struct Local { a: i32 }
    fn helper(l: &Local) -> i32 { let k = l.a; k }
    println!("{}", helper(&Local { a: 7 }));
    parse("zz")?;
    println!("never");
    Ok(())
}
