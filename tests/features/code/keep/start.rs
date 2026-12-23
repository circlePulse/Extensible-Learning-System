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
