// === accept: checked subtraction
pub fn change(paid: u32, price: u32) -> Option<u32> {
    paid.checked_sub(price)
}

// === accept: if and else
pub fn change(paid: u32, price: u32) -> Option<u32> {
    if paid < price { None } else { Some(paid - price) }
}

// === accept: leaves early
pub fn change(paid: u32, price: u32) -> Option<u32> {
    if paid < price {
        return None;
    }
    Some(paid - price)
}

// === accept: then
pub fn change(paid: u32, price: u32) -> Option<u32> {
    (paid >= price).then(|| paid - price)
}

// === accept: match on the order
pub fn change(paid: u32, price: u32) -> Option<u32> {
    match paid.cmp(&price) {
        std::cmp::Ordering::Less => None,
        _ => Some(paid - price),
    }
}

// === accept: larger numbers
pub fn change(paid: u32, price: u32) -> Option<u32> {
    u32::try_from(i64::from(paid) - i64::from(price)).ok()
}

// === accept: equal by itself
pub fn change(paid: u32, price: u32) -> Option<u32> {
    if paid == price {
        Some(0)
    } else if paid > price {
        Some(paid - price)
    } else {
        None
    }
}

// === accept: overflowing subtraction
pub fn change(paid: u32, price: u32) -> Option<u32> {
    let (rest, short) = paid.overflowing_sub(price);
    if short { None } else { Some(rest) }
}

// === accept: a guard
pub fn change(paid: u32, price: u32) -> Option<u32> {
    match paid {
        p if p >= price => Some(p - price),
        _ => None,
    }
}

// === accept: a helper
fn enough(paid: u32, price: u32) -> bool {
    paid >= price
}
pub fn change(paid: u32, price: u32) -> Option<u32> {
    enough(paid, price).then(|| paid - price)
}

// === reject: stops at the exact amount
pub fn change(paid: u32, price: u32) -> Option<u32> {
    if paid <= price { None } else { Some(paid - price) }
}

// === reject: never says no
pub fn change(paid: u32, price: u32) -> Option<u32> {
    Some(paid.saturating_sub(price))
}

// === reject: the wrong way round
pub fn change(paid: u32, price: u32) -> Option<u32> {
    price.checked_sub(paid)
}

// === reject: gives back everything
pub fn change(paid: u32, price: u32) -> Option<u32> {
    (paid >= price).then_some(paid)
}

// === reject: subtracts first
pub fn change(paid: u32, price: u32) -> Option<u32> {
    let rest = paid - price;
    if paid < price { None } else { Some(rest) }
}

// === reject: wraps around
pub fn change(paid: u32, price: u32) -> Option<u32> {
    Some(paid.wrapping_sub(price))
}

// === reject: gives the price
pub fn change(paid: u32, price: u32) -> Option<u32> {
    (paid >= price).then_some(price)
}

// === reject: always none
pub fn change(_paid: u32, _price: u32) -> Option<u32> {
    None
}

// === reject: one too much
pub fn change(paid: u32, price: u32) -> Option<u32> {
    paid.checked_sub(price).map(|rest| rest + 1)
}

// === reject: the distance
pub fn change(paid: u32, price: u32) -> Option<u32> {
    Some(paid.abs_diff(price))
}
