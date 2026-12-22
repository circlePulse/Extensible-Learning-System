enum List { Cons(i32, Box<List>), Nil }
use List::{Cons, Nil};
fn sum(l: &List) -> i32 {
    match l {
        Cons(n, rest) => n + sum(rest),
        Nil => 0,
    }
}
struct Stack<T> { head: Option<Box<Item<T>>>, len: usize }
struct Item<T> { it: T, next: Option<Box<Item<T>>> }
impl<T: std::fmt::Debug> Stack<T> {
    fn new() -> Self { Stack { head: None, len: 0 } }
    fn push(&mut self, it: T) {
        let old = self.head.take();
        self.head = Some(Box::new(Item { it, next: old }));
        self.len += 1;
    }
    fn pop(&mut self) -> Option<T> {
        self.head.take().map(|b| {
            self.head = b.next;
            self.len -= 1;
            b.it
        })
    }
}
fn main() {
    let l = Cons(1, Box::new(Cons(2, Box::new(Nil))));
    println!("{}", sum(&l));
    let mut s = Stack::new();
    s.push("a".to_string());
    s.push("b".to_string());
    while let Some(x) = s.pop() {
        println!("{x} {}", s.len);
    }
}
