// Writes down what passes between the stages of a chain: who asks, what comes, and when nothing more does.
#[allow(dead_code, unused, clippy::all)]
mod els_watch {
    use ::std::{fmt::Debug, io::Write};
    fn mark(text: String) { ::std::print!("\u{1}{text}\u{2}"); ::std::io::stdout().flush().ok(); }
    pub struct Pipe<I>(I, &'static str);
    impl<I: Iterator> Pipe<I> where I::Item: Debug {
        fn tell(&self, got: &Option<I::Item>) { mark(match got { Some(x) => ::std::format!("item|{}|{x:?}", self.1), None => ::std::format!("nothing|{}|", self.1) }) }
    }
    impl<I: Iterator> Iterator for Pipe<I> where I::Item: Debug {
        type Item = I::Item;
        fn next(&mut self) -> Option<I::Item> { mark(::std::format!("ask|{}|", self.1)); let got = self.0.next(); self.tell(&got); got }
        fn size_hint(&self) -> (usize, Option<usize>) { self.0.size_hint() }
    }
    impl<I: DoubleEndedIterator> DoubleEndedIterator for Pipe<I> where I::Item: Debug {
        fn next_back(&mut self) -> Option<I::Item> { mark(::std::format!("ask|{}|", self.1)); let got = self.0.next_back(); self.tell(&got); got }
    }
    impl<I: ExactSizeIterator> ExactSizeIterator for Pipe<I> where I::Item: Debug {}
    pub trait Watch: Iterator + Sized { fn els_pipe(self, name: &'static str) -> Pipe<Self> { Pipe(self, name) } }
    impl<I: Iterator> Watch for I {}
    pub fn finished() { mark("fine".into()) }
}
use els_watch::Watch as _;
fn main() { let _ = els_main(); els_watch::finished() }
