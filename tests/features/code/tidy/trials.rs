// === accept: an early way out
pub fn clean(text: &str) -> Option<&str> {
    let text = text.trim();
    if text.is_empty() {
        return None;
    }
    Some(text)
}

// === accept: if and else
pub fn clean(text: &str) -> Option<&str> {
    let text = text.trim();
    if text.is_empty() { None } else { Some(text) }
}

// === accept: then_some
pub fn clean(text: &str) -> Option<&str> {
    let text = text.trim();
    (!text.is_empty()).then_some(text)
}

// === accept: filter
pub fn clean(text: &str) -> Option<&str> {
    Some(text.trim()).filter(|t| !t.is_empty())
}

// === accept: match
pub fn clean(text: &str) -> Option<&str> {
    match text.trim() {
        "" => None,
        text => Some(text),
    }
}

// === accept: compares with an empty text
pub fn clean(text: &str) -> Option<&str> {
    let text = text.trim();
    if text != "" { Some(text) } else { None }
}

// === accept: another name for the result
pub fn clean(text: &str) -> Option<&str> {
    let left = text.trim();
    if left.is_empty() {
        return None;
    }
    Some(left)
}

// === accept: trims twice
pub fn clean(text: &str) -> Option<&str> {
    let text = text.trim_start().trim_end();
    if text.is_empty() { None } else { Some(text) }
}

// === accept: looks for a letter
pub fn clean(text: &str) -> Option<&str> {
    text.chars().find(|c| !c.is_whitespace())?;
    Some(text.trim())
}

// === accept: a helper
fn blank(text: &str) -> bool {
    text.chars().all(char::is_whitespace)
}

pub fn clean(text: &str) -> Option<&str> {
    if blank(text) { None } else { Some(text.trim()) }
}

// === accept: a comment
pub fn clean(text: &str) -> Option<&str> {
    // nothing but spaces counts as nothing
    let text = text.trim();
    if text.is_empty() { None } else { Some(text) }
}

// === reject: keeps the return
pub fn clean(text: &str) -> Option<&str> {
    let text = text.trim();
    if text.is_empty() {
        return None;
    }
    return Some(text);
}

// === reject: keeps the length
pub fn clean(text: &str) -> Option<&str> {
    let text = text.trim();
    if text.len() == 0 { None } else { Some(text) }
}

// === reject: length above zero
pub fn clean(text: &str) -> Option<&str> {
    let text = text.trim();
    if text.len() > 0 { Some(text) } else { None }
}

// === reject: not formatted
pub fn clean(text: &str) -> Option<&str> {
  let text = text.trim();
  if text.is_empty() { None } else { Some(text) }
}

// === reject: no space before the brace
pub fn clean(text: &str) -> Option<&str>{
    let text = text.trim();
    if text.is_empty() { None } else { Some(text) }
}

// === reject: switches the rules off
#![allow(clippy::len_zero, clippy::needless_return)]
pub fn clean(text: &str) -> Option<&str> {
    let text = text.trim();
    if text.len() == 0 {
        return None;
    }
    return Some(text);
}

// === reject: switches every rule off for one function
#[allow(clippy::all)]
pub fn clean(text: &str) -> Option<&str> {
    let text = text.trim();
    if text.is_empty() {
        return None;
    }
    return Some(text);
}

// === reject: tells the formatter to look away
#[rustfmt::skip]
pub fn clean(text: &str) -> Option<&str> {
    let text = text.trim();
    if text.len() == 0 { None } else { Some(text) }
}

// === reject: does not work any more
pub fn clean(text: &str) -> Option<&str> {
    if text.is_empty() { None } else { Some(text) }
}

// === reject: always gives something
pub fn clean(text: &str) -> Option<&str> {
    Some(text.trim())
}

// === reject: does not compile
pub fn clean(text: &str) -> Option<&str> {
    let text = text.trim()
    Some(text)
}
