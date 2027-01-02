//! Ask the OS for the offset at this instant, including daylight saving.
use crate::lexicon::review_reminder::Clock;

pub fn local(ts: u64) -> Result<Clock, &'static str> {
    let seconds: libc::time_t = ts.try_into().map_err(|_| "reminderClockError")?;
    let mut local = std::mem::MaybeUninit::<libc::tm>::uninit();
    // SAFETY: both pointers are valid for the call. localtime_r writes the
    // complete tm on success, and we never read it on failure.
    let offset = unsafe {
        if libc::localtime_r(&seconds, local.as_mut_ptr()).is_null() {
            return Err("reminderClockError");
        }
        local.assume_init().tm_gmtoff
    };
    Ok(Clock::new(ts, offset))
}
