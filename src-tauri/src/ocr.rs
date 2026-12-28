//! 使用 Apple Vision 框架做本地 OCR：不联网、走神经引擎、几十毫秒级。
use crate::textproc::Line;
use std::path::Path;

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
mod language;
pub use language::{FrameLanguages, Languages};

#[cfg(target_os = "macos")]
mod apple;

/// Only called for an automatic screenshot, never per subtitle frame.
pub fn detected_language(text: &str) -> Option<&'static str> {
    #[cfg(target_os = "macos")]
    {
        language::detect(text, apple::hypothesis)
    }

    #[cfg(not(target_os = "macos"))]
    language::detect(text, |_| None)
}

#[cfg(target_os = "macos")]
pub fn recognize(path: &Path, languages: &Languages) -> anyhow::Result<Vec<Line>> {
    use objc2::rc::Retained;
    use objc2::AnyThread;
    use objc2_foundation::{NSArray, NSDictionary, NSString, NSURL};
    use objc2_vision::{
        VNImageRequestHandler, VNRecognizeTextRequest, VNRequest, VNRequestTextRecognitionLevel,
    };

    let path_str = path.to_string_lossy();
    unsafe {
        let url = NSURL::fileURLWithPath(&NSString::from_str(&path_str));
        let request = VNRecognizeTextRequest::new();
        request.setRecognitionLevel(VNRequestTextRecognitionLevel::Accurate);
        request.setUsesLanguageCorrection(true);
        let (langs, detect) = languages.plan(|| apple::support(&request));
        if !langs.is_empty() {
            let ns_langs: Vec<_> = langs.iter().map(|l| NSString::from_str(l)).collect();
            request.setRecognitionLanguages(&NSArray::from_retained_slice(&ns_langs));
        }
        if detect {
            request.setAutomaticallyDetectsLanguage(true);
        }

        let handler = VNImageRequestHandler::initWithURL_options(
            VNImageRequestHandler::alloc(),
            &url,
            &NSDictionary::new(),
        );
        let as_req: Retained<VNRequest> =
            Retained::into_super(Retained::into_super(request.clone()));
        let reqs = NSArray::from_retained_slice(&[as_req]);
        handler
            .performRequests_error(&reqs)
            .map_err(|e| anyhow::anyhow!("Vision 识别失败: {}", e.localizedDescription()))?;

        let mut lines = Vec::new();
        if let Some(results) = request.results() {
            for obs in results.iter() {
                let cands = obs.topCandidates(1);
                if let Some(c) = cands.firstObject() {
                    let bb = obs.boundingBox();
                    lines.push(Line {
                        text: c.string().to_string(),
                        x: bb.origin.x,
                        y: bb.origin.y,
                        w: bb.size.width,
                        h: bb.size.height,
                    });
                }
            }
        }
        Ok(lines)
    }
}

#[cfg(not(target_os = "macos"))]
pub fn recognize(_path: &Path, _languages: &Languages) -> anyhow::Result<Vec<Line>> {
    anyhow::bail!("OCR 仅支持 macOS")
}
