//! Apple frameworks only. No screen content is persisted or sent to a service here.
use super::language::Support;
use objc2::rc::{autoreleasepool, Retained};
use objc2::runtime::{AnyClass, AnyObject, NSObjectProtocol};
use objc2::{msg_send, sel};
use objc2_foundation::{NSArray, NSDictionary, NSError, NSNumber, NSString};
use objc2_vision::VNRecognizeTextRequest;
use std::sync::OnceLock;

pub(super) fn support(request: &VNRecognizeTextRequest) -> &'static Support {
    static SUPPORT: OnceLock<Support> = OnceLock::new();
    SUPPORT.get_or_init(|| {
        // All requests use Vision's default revision and Accurate level.
        // Retain only the Rust hints, never a request or an image.
        // SAFETY: VNRequest.revision is an NSUInteger on every supported system.
        let revision: usize = unsafe { msg_send![request, revision] };
        let can_detect = request.respondsToSelector(sel!(setAutomaticallyDetectsLanguage:));
        let supported =
            if request.respondsToSelector(sel!(supportedRecognitionLanguagesAndReturnError:)) {
                // SAFETY: the instance method returns NSArray<NSString *> * or NSError.
                let list: Result<Retained<NSArray<NSString>>, Retained<NSError>> =
                    unsafe { msg_send![request, supportedRecognitionLanguagesAndReturnError: _] };
                list.ok()
                    .map(|list| list.iter().map(|s| s.to_string()).collect::<Vec<_>>())
            } else {
                None
            };
        Support::new(revision, can_detect, supported.as_deref())
    })
}

#[link(name = "NaturalLanguage", kind = "framework")]
extern "C" {}

/// Vision observations have text and boxes. Estimate the language of the merged
/// text separately with a fresh NLLanguageRecognizer for each screenshot.
pub(super) fn hypothesis(text: &str) -> Option<(String, f64)> {
    autoreleasepool(|_| {
        let class = AnyClass::get(c"NLLanguageRecognizer")?;
        let sample = NSString::from_str(text);
        // SAFETY: NLLanguageRecognizer takes NSString, returns an optional
        // NLLanguage (NSString) and a dictionary of NSNumber probabilities.
        unsafe {
            let recognizer: Retained<AnyObject> = msg_send![class, new];
            let _: () = msg_send![&*recognizer, processString: &*sample];
            let code: Option<Retained<NSString>> = msg_send![&*recognizer, dominantLanguage];
            let code = code?;
            let scores: Retained<NSDictionary<NSString, NSNumber>> =
                msg_send![&*recognizer, languageHypothesesWithMaximum: 2usize];
            let score = scores.objectForKey(&code)?.doubleValue();
            Some((code.to_string(), score))
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn natural_language_framework_recognizes_an_english_sentence() {
        let sample =
            "We walked along the river until we reached the bridge and then returned home.";
        assert_eq!(
            super::super::language::detect(sample, hypothesis),
            Some("en-US")
        );
    }
}
