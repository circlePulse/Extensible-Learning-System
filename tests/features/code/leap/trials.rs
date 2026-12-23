use exercise::leap;

// === accept: one test for each rule
#[test]
fn every_fourth_year() {
    assert!(leap(2024));
    assert!(!leap(2023));
}
#[test]
fn not_every_century() {
    assert!(!leap(1900));
    assert!(leap(2000));
}

// === accept: everything in one test
#[test]
fn all() {
    assert_eq!([2024, 2023, 1900, 2000].map(leap), [true, false, false, true]);
}

// === accept: four tests of one line
#[test]
fn a() { assert!(leap(1996)); }
#[test]
fn b() { assert!(!leap(1997)); }
#[test]
fn c() { assert!(!leap(2100)); }
#[test]
fn d() { assert!(leap(2400)); }

// === accept: a list of leap years and a list of others
#[test]
fn known_years() {
    for year in [1584, 1600, 2000, 2004] {
        assert!(leap(year), "{year}");
    }
    for year in [1583, 1700, 1800, 2001, 2002, 2003] {
        assert!(!leap(year), "{year}");
    }
}

// === accept: counts the leap years of four centuries
#[test]
fn ninety_seven() {
    assert_eq!((1601..=2000).filter(|&y| leap(y)).count(), 97);
}
#[test]
fn sure_years() {
    assert!(leap(2024) && leap(2000) && !leap(1900) && !leap(2023));
}

// === accept: compares with the rule written another way
fn rule(year: u32) -> bool {
    if year % 100 == 0 { year % 400 == 0 } else { year % 4 == 0 }
}
#[test]
fn same_as_the_rule() {
    for year in 1583..3000 {
        assert_eq!(leap(year), rule(year), "{year}");
    }
}

// === accept: tests in a module
mod years {
    use super::leap;
    #[test]
    fn ordinary() { assert!(!leap(2019) && leap(2020)); }
    #[test]
    fn centuries() { assert!(!leap(2200) && leap(1600)); }
}

// === accept: says what is expected when a test fails
#[test]
fn table() {
    let table = [(2024, true), (2025, false), (1800, false), (2000, true)];
    for (year, expected) in table {
        assert_eq!(leap(year), expected, "leap({year})");
    }
}

// === accept: panics by hand
#[test]
fn by_hand() {
    if leap(1900) { panic!("1900 was no leap year"); }
    if !leap(2000) { panic!("2000 was one"); }
    if leap(2023) { panic!("2023 was none"); }
    if !leap(2024) { panic!("2024 was one"); }
}

// === accept: a test that gives back a Result
#[test]
fn with_result() -> Result<(), String> {
    for (year, expected) in [(1900, false), (2000, true), (2024, true), (2023, false)] {
        if leap(year) != expected { return Err(format!("{year}")); }
    }
    Ok(())
}

// === accept: starts another thread
#[test]
fn elsewhere() {
    let found = std::thread::spawn(|| [2024, 2023, 1900, 2000].map(leap)).join().unwrap();
    assert_eq!(found, [true, false, false, true]);
}

// === reject: asks nothing
#[test]
fn nothing() { leap(2024); }

// === reject: no tests
fn helper() -> bool { leap(2024) }

// === reject: only the example of the task
#[test]
fn example() { assert!(leap(2024)); }

// === reject: forgets the centuries that are no leap years
#[test]
fn most() { assert!(leap(2024) && !leap(2023) && leap(2000)); }

// === reject: forgets the centuries that are leap years
#[test]
fn most() { assert!(leap(2024) && !leap(2023) && !leap(1900)); }

// === reject: forgets the ordinary years
#[test]
fn most() { assert!(leap(2024) && !leap(1900) && leap(2000)); }

// === reject: forgets the ordinary leap years
#[test]
fn most() { assert!(!leap(2023) && !leap(1900) && leap(2000)); }

// === reject: has the rule the wrong way round
#[test]
fn wrong() { assert!(leap(2024) && !leap(2023) && leap(1900) && !leap(2000)); }

// === reject: asks for more than the task says
#[test]
fn too_much() { assert!(leap(2024) && !leap(2023) && !leap(1900) && leap(2000) && !leap(1500)); }

// === reject: always fails
#[test]
fn never() { panic!("no"); }

// === reject: only fails by taking too long
#[test]
fn slow() {
    while leap(1900) || !leap(2000) || leap(2023) || !leap(2024) {}
}

// === reject: the test is switched off
#[test]
#[ignore]
fn all() { assert!(leap(2024) && !leap(2023) && !leap(1900) && leap(2000)); }

// === reject: one of the tests has no mark
#[test]
fn a() { assert!(leap(2024) && !leap(2023)); }
#[allow(dead_code)]
fn b() { assert!(!leap(1900) && leap(2000)); }

// === reject: expects a panic, and gets one from a mistake of its own
#[test]
#[should_panic]
fn any() { let none: [bool; 0] = []; let i = leap(2024) as usize; assert!(none[i]); }

// === reject: fails now and then
#[test]
fn sometimes() {
    let chance = std::collections::hash_map::RandomState::new();
    if std::hash::BuildHasher::hash_one(&chance, 1) % 3 == 0 { assert!(leap(2024) && !leap(2023) && !leap(1900) && leap(2000)); }
}
