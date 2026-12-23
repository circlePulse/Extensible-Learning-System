// === accept: finds them one after the other
pub fn years(text: &str) -> Vec<u32> {
    let pattern = regex::Regex::new(r"\b\d{4}\b").unwrap();
    pattern.find_iter(text).map(|m| m.as_str().parse().unwrap()).collect()
}
// --- file: Cargo.toml
[package]
name = "exercise"
version = "0.1.0"
edition = "2024"

[dependencies]
regex = "1"

// === accept: another way to name the version
use regex::Regex;
pub fn years(text: &str) -> Vec<u32> {
    let mut found = Vec::new();
    for m in Regex::new(r"\b[0-9]{4}\b").unwrap().find_iter(text) {
        found.push(m.as_str().parse().unwrap());
    }
    found
}
// --- file: Cargo.toml
[package]
name = "exercise"
version = "0.1.0"
edition = "2024"

[dependencies]
regex = { version = "1.10" }

// === accept: a section of its own
pub fn years(text: &str) -> Vec<u32> {
    regex::Regex::new(r"\b(\d{4})\b").unwrap().captures_iter(text).filter_map(|c| c[1].parse().ok()).collect()
}
// --- file: Cargo.toml
[package]
name = "exercise"
version = "0.1.0"
edition = "2024"

[dependencies.regex]
version = "1"

// === accept: any version
pub fn years(text: &str) -> Vec<u32> {
    regex::Regex::new(r"\b\d\d\d\d\b").unwrap().find_iter(text).map(|m| m.as_str().parse().unwrap()).collect()
}
// --- file: Cargo.toml
[package]
name = "exercise"
version = "0.1.0"
edition = "2024"

[dependencies]
regex = "*"

// === accept: with a name of its own
pub fn years(text: &str) -> Vec<u32> {
    re::Regex::new(r"\b\d{4}\b").unwrap().find_iter(text).map(|m| m.as_str().parse().unwrap()).collect()
}
// --- file: Cargo.toml
[package]
name = "exercise"
version = "0.1.0"
edition = "2024"

[dependencies]
re = { package = "regex", version = "1" }

// === accept: compiles the pattern once
use std::sync::LazyLock;
static YEAR: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"\b\d{4}\b").unwrap());
pub fn years(text: &str) -> Vec<u32> {
    YEAR.find_iter(text).map(|m| m.as_str().parse().unwrap()).collect()
}
// --- file: Cargo.toml
[package]
name = "exercise"
version = "0.1.0"
edition = "2024"

[dependencies]
regex = "1"

// === accept: without the library
pub fn years(text: &str) -> Vec<u32> {
    text.split(|c: char| !c.is_ascii_alphanumeric()).filter(|w| w.len() == 4 && w.bytes().all(|b| b.is_ascii_digit())).map(|w| w.parse().unwrap()).collect()
}

// === accept: the library is there, but not used
pub fn years(text: &str) -> Vec<u32> {
    text.split(|c: char| !c.is_ascii_alphanumeric()).filter(|w| w.len() == 4).filter(|w| w.chars().all(|c| c.is_ascii_digit())).filter_map(|w| w.parse().ok()).collect()
}
// --- file: Cargo.toml
[package]
name = "exercise"
version = "0.1.0"
edition = "2024"

[dependencies]
regex = "1"

// === accept: an exact version, and fewer parts of the library
pub fn years(text: &str) -> Vec<u32> {
    regex::Regex::new(r"\b[0-9]{4}\b").unwrap().find_iter(text).map(|m| m.as_str().parse().unwrap()).collect()
}
// --- file: Cargo.toml
[package]
name = "exercise"
version = "0.1.0"
edition = "2024"

[dependencies]
regex = { version = "1", features = ["std", "unicode"] }

// === accept: goes on from where it was
pub fn years(text: &str) -> Vec<u32> {
    let (pattern, mut at, mut found) = (regex::Regex::new(r"\b\d{4}\b").unwrap(), 0, vec![]);
    while let Some(m) = pattern.find_at(text, at) {
        found.push(m.as_str().parse().unwrap());
        at = m.end();
    }
    found
}
// --- file: Cargo.toml
[package]
name = "exercise"
version = "0.1.0"
edition = "2024"

[dependencies]
regex = "1"

// === reject: forgets Cargo.toml
pub fn years(text: &str) -> Vec<u32> {
    regex::Regex::new(r"\b\d{4}\b").unwrap().find_iter(text).map(|m| m.as_str().parse().unwrap()).collect()
}

// === reject: misspells the library
pub fn years(text: &str) -> Vec<u32> {
    regex::Regex::new(r"\b\d{4}\b").unwrap().find_iter(text).map(|m| m.as_str().parse().unwrap()).collect()
}
// --- file: Cargo.toml
[package]
name = "exercise"
version = "0.1.0"
edition = "2024"

[dependencies]
regexp = "1"

// === reject: a version that does not exist
pub fn years(text: &str) -> Vec<u32> {
    regex::Regex::new(r"\b\d{4}\b").unwrap().find_iter(text).map(|m| m.as_str().parse().unwrap()).collect()
}
// --- file: Cargo.toml
[package]
name = "exercise"
version = "0.1.0"
edition = "2024"

[dependencies]
regex = "7"

// === reject: no quotation marks
pub fn years(text: &str) -> Vec<u32> {
    regex::Regex::new(r"\b\d{4}\b").unwrap().find_iter(text).map(|m| m.as_str().parse().unwrap()).collect()
}
// --- file: Cargo.toml
[package]
name = "exercise"
version = "0.1.0"
edition = "2024"

[dependencies]
regex = 1

// === reject: takes part of a longer number
pub fn years(text: &str) -> Vec<u32> {
    regex::Regex::new(r"\d{4}").unwrap().find_iter(text).map(|m| m.as_str().parse().unwrap()).collect()
}
// --- file: Cargo.toml
[package]
name = "exercise"
version = "0.1.0"
edition = "2024"

[dependencies]
regex = "1"

// === reject: only the first one
pub fn years(text: &str) -> Vec<u32> {
    regex::Regex::new(r"\b\d{4}\b").unwrap().find(text).map(|m| m.as_str().parse().unwrap()).into_iter().collect()
}
// --- file: Cargo.toml
[package]
name = "exercise"
version = "0.1.0"
edition = "2024"

[dependencies]
regex = "1"

// === reject: every number
pub fn years(text: &str) -> Vec<u32> {
    regex::Regex::new(r"\b\d+\b").unwrap().find_iter(text).map(|m| m.as_str().parse().unwrap()).collect()
}
// --- file: Cargo.toml
[package]
name = "exercise"
version = "0.1.0"
edition = "2024"

[dependencies]
regex = "1"

// === reject: sorts them
pub fn years(text: &str) -> Vec<u32> {
    let mut all: Vec<u32> = text.split(|c: char| !c.is_ascii_alphanumeric()).filter(|w| w.len() == 4).filter_map(|w| w.parse().ok()).collect();
    all.sort();
    all
}

// === reject: nothing
pub fn years(_text: &str) -> Vec<u32> {
    vec![]
}

// === reject: a pattern that is no pattern
pub fn years(text: &str) -> Vec<u32> {
    regex::Regex::new(r"\b(\d{4}\b").unwrap().find_iter(text).map(|m| m.as_str().parse().unwrap()).collect()
}
// --- file: Cargo.toml
[package]
name = "exercise"
version = "0.1.0"
edition = "2024"

[dependencies]
regex = "1"
