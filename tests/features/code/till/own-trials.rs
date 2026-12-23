use till::change;

// === accept: three tests
#[test]
fn some() {
    assert_eq!(change(10, 7), Some(3));
}
#[test]
fn exact() {
    assert_eq!(change(7, 7), Some(0));
}
#[test]
fn too_little() {
    assert_eq!(change(6, 7), None);
}

// === accept: one test
#[test]
fn all() {
    assert_eq!([change(5, 2), change(2, 2), change(1, 2)], [Some(3), Some(0), None]);
}

// === accept: tables
#[test]
fn table() {
    for (paid, price, rest) in [(9, 4, Some(5)), (4, 4, Some(0)), (3, 4, None)] {
        assert_eq!(change(paid, price), rest, "{paid} for {price}");
    }
}

// === accept: unwraps
#[test]
fn gives() {
    assert_eq!(change(20, 5).unwrap(), 15);
    assert_eq!(change(5, 5).unwrap(), 0);
}
#[test]
fn refuses() {
    assert!(change(4, 5).is_none());
}

// === accept: adds up again
#[test]
fn adds_up() {
    for paid in 0..20 {
        for price in 0..20 {
            match change(paid, price) {
                Some(rest) => assert_eq!(rest + price, paid),
                None => assert!(paid < price),
            }
        }
    }
}

// === accept: matches
#[test]
fn all() {
    assert!(matches!(change(8, 3), Some(5)) && matches!(change(3, 3), Some(0)) && matches!(change(2, 3), None));
}

// === accept: a panic is expected
#[test]
#[should_panic]
fn nothing_to_unwrap() {
    change(1, 2).unwrap();
}
#[test]
fn rest() {
    assert_eq!((change(12, 2), change(2, 2)), (Some(10), Some(0)));
}

// === accept: large amounts
#[test]
fn all() {
    assert_eq!((change(u32::MAX, 1), change(u32::MAX, u32::MAX), change(0, u32::MAX)), (Some(u32::MAX - 1), Some(0), None));
}

// === accept: in a module
mod tests {
    use super::change;
    #[test]
    fn works() {
        assert_eq!((change(3, 1), change(1, 1), change(0, 1)), (Some(2), Some(0), None));
    }
}

// === accept: compares with subtraction
#[test]
fn like_checked_sub() {
    for (a, b) in [(1, 2), (2, 2), (3, 2), (100, 1)] {
        assert_eq!(change(a, b), u32::checked_sub(a, b));
    }
}

// === reject: asks nothing
#[test]
fn all() {
    let _ = change(1, 1);
}

// === reject: no tests
pub fn helper() {
    assert_eq!(change(1, 1), Some(0));
}

// === reject: forgets the exact amount
#[test]
fn all() {
    assert_eq!((change(10, 7), change(6, 7)), (Some(3), None));
}

// === reject: forgets too little
#[test]
fn all() {
    assert_eq!((change(10, 7), change(7, 7)), (Some(3), Some(0)));
}

// === reject: forgets the ordinary case
#[test]
fn all() {
    assert_eq!((change(7, 7), change(6, 7)), (Some(0), None));
}

// === reject: expects an error
#[test]
fn all() {
    assert_eq!((change(10, 7), change(7, 7), change(6, 7)), (Some(3), Some(0), Some(0)));
}

// === reject: only looks for something
#[test]
fn all() {
    assert!(change(10, 7).is_some() && change(7, 7).is_some() && change(6, 7).is_none());
}

// === reject: always fails
#[test]
fn all() {
    panic!();
}

// === reject: does not compile
#[test]
fn all() {
    assert_eq!(change(10, 7), 3);
}

// === reject: switched off
#[test]
#[ignore]
fn all() {
    assert_eq!((change(5, 2), change(2, 2), change(1, 2)), (Some(3), Some(0), None));
}
