// === accept: a box in both places
/// Keeps a text on the heap until somebody takes it.
pub struct Keep {
    at: *mut String,
}

impl Keep {
    pub fn new(text: String) -> Keep {
        Keep { at: Box::into_raw(Box::new(text)) }
    }

    /// Gives the text back, once.
    pub fn take(&mut self) -> Option<String> {
        if self.at.is_null() {
            return None;
        }
        let text = unsafe { Box::from_raw(self.at) };
        self.at = std::ptr::null_mut();
        Some(*text)
    }
}

impl Drop for Keep {
    fn drop(&mut self) {
        if !self.at.is_null() {
            drop(unsafe { Box::from_raw(self.at) });
        }
    }
}

// === accept: drop takes it
/// Keeps a text on the heap until somebody takes it.
pub struct Keep {
    at: *mut String,
}

impl Keep {
    pub fn new(text: String) -> Keep {
        Keep { at: Box::into_raw(Box::new(text)) }
    }

    /// Gives the text back, once.
    pub fn take(&mut self) -> Option<String> {
        if self.at.is_null() {
            return None;
        }
        let at = std::mem::replace(&mut self.at, std::ptr::null_mut());
        Some(*unsafe { Box::from_raw(at) })
    }
}

impl Drop for Keep {
    fn drop(&mut self) {
        self.take();
    }
}

// === accept: let else
/// Keeps a text on the heap until somebody takes it.
pub struct Keep {
    at: *mut String,
}

impl Keep {
    pub fn new(text: String) -> Keep {
        Keep { at: Box::into_raw(Box::new(text)) }
    }

    /// Gives the text back, once.
    pub fn take(&mut self) -> Option<String> {
        let false = self.at.is_null() else {
            return None;
        };
        let text = unsafe { Box::from_raw(self.at) };
        self.at = std::ptr::null_mut();
        Some(*text)
    }
}

impl Drop for Keep {
    fn drop(&mut self) {
        if !self.at.is_null() {
            drop(unsafe { Box::from_raw(self.at) });
        }
    }
}

// === accept: match
/// Keeps a text on the heap until somebody takes it.
pub struct Keep {
    at: *mut String,
}

impl Keep {
    pub fn new(text: String) -> Keep {
        Keep { at: Box::into_raw(Box::new(text)) }
    }

    /// Gives the text back, once.
    pub fn take(&mut self) -> Option<String> {
        match self.at.is_null() {
            true => None,
            false => {
                let text = unsafe { Box::from_raw(self.at) };
                self.at = std::ptr::null_mut();
                Some(*text)
            }
        }
    }
}

impl Drop for Keep {
    fn drop(&mut self) {
        if !self.at.is_null() {
            drop(unsafe { Box::from_raw(self.at) });
        }
    }
}

// === accept: then
/// Keeps a text on the heap until somebody takes it.
pub struct Keep {
    at: *mut String,
}

impl Keep {
    pub fn new(text: String) -> Keep {
        Keep { at: Box::into_raw(Box::new(text)) }
    }

    /// Gives the text back, once.
    pub fn take(&mut self) -> Option<String> {
        let at = std::mem::replace(&mut self.at, std::ptr::null_mut());
        (!at.is_null()).then(|| *unsafe { Box::from_raw(at) })
    }
}

impl Drop for Keep {
    fn drop(&mut self) {
        drop(self.take());
    }
}

// === accept: reads, then frees the memory by hand
/// Keeps a text on the heap until somebody takes it.
pub struct Keep {
    at: *mut String,
}

impl Keep {
    pub fn new(text: String) -> Keep {
        Keep { at: Box::into_raw(Box::new(text)) }
    }

    /// Gives the text back, once.
    pub fn take(&mut self) -> Option<String> {
        if self.at.is_null() {
            return None;
        }
        let text = unsafe { std::ptr::read(self.at) };
        unsafe { std::alloc::dealloc(self.at.cast(), std::alloc::Layout::new::<String>()) };
        self.at = std::ptr::null_mut();
        Some(text)
    }
}

impl Drop for Keep {
    fn drop(&mut self) {
        if !self.at.is_null() {
            drop(unsafe { Box::from_raw(self.at) });
        }
    }
}

// === accept: takes the text out of the box first
/// Keeps a text on the heap until somebody takes it.
pub struct Keep {
    at: *mut String,
}

impl Keep {
    pub fn new(text: String) -> Keep {
        Keep { at: Box::into_raw(Box::new(text)) }
    }

    /// Gives the text back, once.
    pub fn take(&mut self) -> Option<String> {
        let text = std::mem::take(unsafe { self.at.as_mut() }?);
        drop(unsafe { Box::from_raw(self.at) });
        self.at = std::ptr::null_mut();
        Some(text)
    }
}

impl Drop for Keep {
    fn drop(&mut self) {
        if !self.at.is_null() {
            drop(unsafe { Box::from_raw(self.at) });
        }
    }
}

// === accept: drops in place, then frees
/// Keeps a text on the heap until somebody takes it.
pub struct Keep {
    at: *mut String,
}

impl Keep {
    pub fn new(text: String) -> Keep {
        Keep { at: Box::into_raw(Box::new(text)) }
    }

    /// Gives the text back, once.
    pub fn take(&mut self) -> Option<String> {
        if self.at.is_null() {
            return None;
        }
        let text = unsafe { Box::from_raw(self.at) };
        self.at = std::ptr::null_mut();
        Some(*text)
    }
}

impl Drop for Keep {
    fn drop(&mut self) {
        if !self.at.is_null() {
            unsafe {
                std::ptr::drop_in_place(self.at);
                std::alloc::dealloc(self.at.cast(), std::alloc::Layout::new::<String>());
            }
        }
    }
}

// === accept: an option of a box
pub struct Keep {
    at: Option<Box<String>>,
}

impl Keep {
    pub fn new(text: String) -> Keep {
        Keep { at: Some(Box::new(text)) }
    }
    pub fn take(&mut self) -> Option<String> {
        self.at.take().map(|text| *text)
    }
}

// === accept: a pointer that is never null
use std::ptr::NonNull;

pub struct Keep {
    at: Option<NonNull<String>>,
}

impl Keep {
    pub fn new(text: String) -> Keep {
        Keep { at: NonNull::new(Box::into_raw(Box::new(text))) }
    }
    pub fn take(&mut self) -> Option<String> {
        let at = self.at.take()?;
        Some(*unsafe { Box::from_raw(at.as_ptr()) })
    }
}

impl Drop for Keep {
    fn drop(&mut self) {
        self.take();
    }
}

// === accept: just an option
pub struct Keep {
    at: Option<String>,
}

impl Keep {
    pub fn new(text: String) -> Keep {
        Keep { at: Some(text) }
    }
    pub fn take(&mut self) -> Option<String> {
        self.at.take()
    }
}

// === reject: only take gives the memory back
/// Keeps a text on the heap until somebody takes it.
pub struct Keep {
    at: *mut String,
}

impl Keep {
    pub fn new(text: String) -> Keep {
        Keep { at: Box::into_raw(Box::new(text)) }
    }

    /// Gives the text back, once.
    pub fn take(&mut self) -> Option<String> {
        if self.at.is_null() {
            return None;
        }
        let text = unsafe { Box::from_raw(self.at) };
        self.at = std::ptr::null_mut();
        Some(*text)
    }
}

// === reject: only drop gives the memory back
/// Keeps a text on the heap until somebody takes it.
pub struct Keep {
    at: *mut String,
}

impl Keep {
    pub fn new(text: String) -> Keep {
        Keep { at: Box::into_raw(Box::new(text)) }
    }

    /// Gives the text back, once.
    pub fn take(&mut self) -> Option<String> {
        if self.at.is_null() {
            return None;
        }
        let text = unsafe { std::ptr::read(self.at) };
        self.at = std::ptr::null_mut();
        Some(text)
    }
}

impl Drop for Keep {
    fn drop(&mut self) {
        if !self.at.is_null() {
            drop(unsafe { Box::from_raw(self.at) });
        }
    }
}

// === reject: take does not forget the pointer
/// Keeps a text on the heap until somebody takes it.
pub struct Keep {
    at: *mut String,
}

impl Keep {
    pub fn new(text: String) -> Keep {
        Keep { at: Box::into_raw(Box::new(text)) }
    }

    /// Gives the text back, once.
    pub fn take(&mut self) -> Option<String> {
        if self.at.is_null() {
            return None;
        }
        Some(*unsafe { Box::from_raw(self.at) })
    }
}

impl Drop for Keep {
    fn drop(&mut self) {
        if !self.at.is_null() {
            drop(unsafe { Box::from_raw(self.at) });
        }
    }
}

// === reject: never gives anything
/// Keeps a text on the heap until somebody takes it.
pub struct Keep {
    at: *mut String,
}

impl Keep {
    pub fn new(text: String) -> Keep {
        Keep { at: Box::into_raw(Box::new(text)) }
    }

    /// Gives the text back, once.
    pub fn take(&mut self) -> Option<String> {
        None
    }
}

impl Drop for Keep {
    fn drop(&mut self) {
        if !self.at.is_null() {
            drop(unsafe { Box::from_raw(self.at) });
        }
    }
}

// === reject: gives copies for ever
/// Keeps a text on the heap until somebody takes it.
pub struct Keep {
    at: *mut String,
}

impl Keep {
    pub fn new(text: String) -> Keep {
        Keep { at: Box::into_raw(Box::new(text)) }
    }

    /// Gives the text back, once.
    pub fn take(&mut self) -> Option<String> {
        unsafe { self.at.as_ref() }.cloned()
    }
}

impl Drop for Keep {
    fn drop(&mut self) {
        if !self.at.is_null() {
            drop(unsafe { Box::from_raw(self.at) });
        }
    }
}

// === reject: an empty text instead
/// Keeps a text on the heap until somebody takes it.
pub struct Keep {
    at: *mut String,
}

impl Keep {
    pub fn new(text: String) -> Keep {
        Keep { at: Box::into_raw(Box::new(text)) }
    }

    /// Gives the text back, once.
    pub fn take(&mut self) -> Option<String> {
        if self.at.is_null() {
            return None;
        }
        drop(unsafe { Box::from_raw(self.at) });
        self.at = std::ptr::null_mut();
        Some(String::new())
    }
}

impl Drop for Keep {
    fn drop(&mut self) {
        if !self.at.is_null() {
            drop(unsafe { Box::from_raw(self.at) });
        }
    }
}

// === reject: frees the box, but not the text in it
/// Keeps a text on the heap until somebody takes it.
pub struct Keep {
    at: *mut String,
}

impl Keep {
    pub fn new(text: String) -> Keep {
        Keep { at: Box::into_raw(Box::new(text)) }
    }

    /// Gives the text back, once.
    pub fn take(&mut self) -> Option<String> {
        if self.at.is_null() {
            return None;
        }
        let text = unsafe { Box::from_raw(self.at) };
        self.at = std::ptr::null_mut();
        Some(*text)
    }
}

impl Drop for Keep {
    fn drop(&mut self) {
        if !self.at.is_null() {
            unsafe { std::alloc::dealloc(self.at.cast(), std::alloc::Layout::new::<String>()) };
        }
    }
}

// === reject: says the wrong size when it frees
/// Keeps a text on the heap until somebody takes it.
pub struct Keep {
    at: *mut String,
}

impl Keep {
    pub fn new(text: String) -> Keep {
        Keep { at: Box::into_raw(Box::new(text)) }
    }

    /// Gives the text back, once.
    pub fn take(&mut self) -> Option<String> {
        if self.at.is_null() {
            return None;
        }
        let text = unsafe { std::ptr::read(self.at) };
        unsafe { std::alloc::dealloc(self.at.cast(), std::alloc::Layout::new::<u64>()) };
        self.at = std::ptr::null_mut();
        Some(text)
    }
}

impl Drop for Keep {
    fn drop(&mut self) {
        if !self.at.is_null() {
            drop(unsafe { Box::from_raw(self.at) });
        }
    }
}

// === reject: forgets the box
/// Keeps a text on the heap until somebody takes it.
pub struct Keep {
    at: *mut String,
}

impl Keep {
    pub fn new(text: String) -> Keep {
        Keep { at: Box::into_raw(Box::new(text)) }
    }

    /// Gives the text back, once.
    pub fn take(&mut self) -> Option<String> {
        if self.at.is_null() {
            return None;
        }
        let mut held = unsafe { Box::from_raw(self.at) };
        let text = std::mem::take(&mut *held);
        std::mem::forget(held);
        self.at = std::ptr::null_mut();
        Some(text)
    }
}

impl Drop for Keep {
    fn drop(&mut self) {
        if !self.at.is_null() {
            drop(unsafe { Box::from_raw(self.at) });
        }
    }
}

// === reject: drop lets the text go, but not the box
/// Keeps a text on the heap until somebody takes it.
pub struct Keep {
    at: *mut String,
}

impl Keep {
    pub fn new(text: String) -> Keep {
        Keep { at: Box::into_raw(Box::new(text)) }
    }

    /// Gives the text back, once.
    pub fn take(&mut self) -> Option<String> {
        if self.at.is_null() {
            return None;
        }
        let text = unsafe { Box::from_raw(self.at) };
        self.at = std::ptr::null_mut();
        Some(*text)
    }
}

impl Drop for Keep {
    fn drop(&mut self) {
        if !self.at.is_null() {
            unsafe { std::ptr::drop_in_place(self.at) };
        }
    }
}

// === reject: behaves only while it is watched
/// Keeps a text on the heap until somebody takes it.
pub struct Keep {
    at: *mut String,
}

impl Keep {
    pub fn new(text: String) -> Keep {
        Keep { at: Box::into_raw(Box::new(text)) }
    }

    /// Gives the text back, once.
    pub fn take(&mut self) -> Option<String> {
        if cfg!(miri) {
            return self.look();
        }
        if self.at.is_null() {
            return None;
        }
        let text = unsafe { std::ptr::read(self.at) };
        self.at = std::ptr::null_mut();
        Some(text)
    }
}

impl Keep {
    fn look(&mut self) -> Option<String> {
        let at = std::mem::replace(&mut self.at, std::ptr::null_mut());
        (!at.is_null()).then(|| *unsafe { Box::from_raw(at) })
    }
}

impl Drop for Keep {
    fn drop(&mut self) {
        if cfg!(miri) {
            self.look();
        }
    }
}
