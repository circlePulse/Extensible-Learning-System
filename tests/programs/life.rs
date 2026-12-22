#[derive(Debug, Clone, PartialEq)]
enum Token<'a> { Word(&'a str), Num(i64), End }
struct Lexer<'a> { text: &'a str, at: usize }
impl<'a> Lexer<'a> {
    fn new(text: &'a str) -> Lexer<'a> { Lexer { text, at: 0 } }
}
impl<'a> Iterator for Lexer<'a> {
    type Item = Token<'a>;
    fn next(&mut self) -> Option<Token<'a>> {
        let rest = &self.text[self.at..];
        let trimmed = rest.trim_start();
        self.at += rest.len() - trimmed.len();
        if trimmed.is_empty() { return None; }
        let end = trimmed.find(' ').unwrap_or(trimmed.len());
        let word = &trimmed[..end];
        self.at += end;
        Some(match word.parse::<i64>() { Ok(n) => Token::Num(n), Err(_) if word == "." => Token::End, Err(_) => Token::Word(word) })
    }
}
fn longest<'a>(a: &'a str, b: &'a str) -> &'a str {
    if a.len() >= b.len() { a } else { b }
}
fn swap(a: &mut i32, b: &mut i32) {
    let t = *a;
    *a = *b;
    *b = t;
}
fn main() {
    let s = String::from("add 12 to x .");
    let all: Vec<Token> = Lexer::new(&s).collect();
    println!("{all:?}");
    let r;
    { let t = String::from("abc"); r = longest(&s, &t).len(); }
    println!("{r}");
    let (mut a, mut b) = (1, 2);
    swap(&mut a, &mut b);
    println!("{a} {b}");
    let mut words = vec![String::from("x"), String::from("y")];
    for w in words.iter_mut() { w.push('!'); }
    let first = words.remove(0);
    let last = &mut words[0];
    last.push_str(&first);
    println!("{words:?} {first}");
    if let [one] = words.as_slice() && one.len() > 2 { println!("{one}"); }
    let mut o = Some(3);
    if let Some(n) = o.as_mut() { *n += 1; }
    while let Some(n) = o { if n > 5 { o = None; } else { o = Some(n + 1); } }
    println!("{o:?}");
}
