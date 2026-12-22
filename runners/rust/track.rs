//! Tells whether a value is still the one a test handed over, or a copy of it.
//!
//! Comparing addresses does not work for that. A text moves to a new address when it grows or shrinks, and the
//! address of a freed text can be given to a new one. So this file takes over the memory of the test program and
//! follows each block from the moment it is asked for until it is freed, wherever it moves in between.
//!
//!     let same = track::follow(&letter);
//!     let signed = sign(letter, name);
//!     assert!(same.is(&signed), "This is a copy.");
#![allow(dead_code)]

use std::alloc::{GlobalAlloc, Layout, System};
use std::ptr::copy_nonoverlapping;
use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};

const MOST: usize = 256;
const FREED: usize = usize::MAX;
static BLOCKS: [AtomicUsize; MOST] = [const { AtomicUsize::new(FREED) }; MOST];
static USED: AtomicUsize = AtomicUsize::new(0);

fn change(from: usize, to: usize) {
    for block in &BLOCKS[..USED.load(SeqCst).min(MOST)] {
        let _ = block.compare_exchange(from, to, SeqCst, SeqCst);
    }
}

struct Follower;

unsafe impl GlobalAlloc for Follower {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        unsafe { System.alloc(layout) }
    }
    unsafe fn dealloc(&self, block: *mut u8, layout: Layout) {
        change(block as usize, FREED);
        unsafe { System.dealloc(block, layout) }
    }
    // Always moves the block. Some systems do that and others do not, and a test must give the same result on both.
    unsafe fn realloc(&self, block: *mut u8, layout: Layout, size: usize) -> *mut u8 {
        unsafe {
            let new = System.alloc(Layout::from_size_align_unchecked(size, layout.align()));
            if !new.is_null() {
                copy_nonoverlapping(block, new, layout.size().min(size));
                change(block as usize, new as usize);
                System.dealloc(block, layout);
            }
            new
        }
    }
}

#[global_allocator]
static MEMORY: Follower = Follower;

/// A value that owns one block of heap memory.
pub trait Owner {
    fn block(&self) -> Option<usize>;
}
impl Owner for String {
    fn block(&self) -> Option<usize> {
        (self.capacity() > 0).then(|| self.as_ptr() as usize)
    }
}
impl<T> Owner for Vec<T> {
    fn block(&self) -> Option<usize> {
        (self.capacity() > 0 && size_of::<T>() > 0).then(|| self.as_ptr() as usize)
    }
}
impl<T> Owner for Box<T> {
    fn block(&self) -> Option<usize> {
        (size_of::<T>() > 0).then(|| &**self as *const T as usize)
    }
}

pub struct Followed(usize);

/// Starts to follow the memory of a value.
pub fn follow(value: &impl Owner) -> Followed {
    let place = USED.fetch_add(1, SeqCst);
    assert!(place < MOST, "this test follows too many values");
    BLOCKS[place].store(value.block().expect("an empty value has no memory to follow"), SeqCst);
    Followed(place)
}

impl Followed {
    /// Is this the value that was followed, even if it has moved, grown or shrunk?
    pub fn is(&self, value: &impl Owner) -> bool {
        let block = BLOCKS[self.0].load(SeqCst);
        block != FREED && value.block() == Some(block)
    }
    pub fn is_freed(&self) -> bool {
        BLOCKS[self.0].load(SeqCst) == FREED
    }
}
