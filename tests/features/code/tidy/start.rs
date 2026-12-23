/// Takes the spaces off both ends, and gives back the text if anything is left.
pub fn clean(text : &str)->Option<&str>
{
    let text=text.trim();
    if text.len()==0 { return None; }
    return Some( text );
}
