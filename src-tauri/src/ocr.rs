//! 使用 Apple Vision 框架做本地 OCR：不联网、走神经引擎、几十毫秒级。
use crate::textproc::Line;
use std::path::Path;

#[cfg(target_os = "macos")]
pub fn recognize(path: &Path) -> anyhow::Result<Vec<Line>> {
    use objc2::rc::Retained;
    use objc2::AnyThread;
    use objc2_foundation::{NSArray, NSDictionary, NSString, NSURL};
    use objc2_vision::{
        VNImageRequestHandler, VNRecognizeTextRequest, VNRequest,
        VNRequestTextRecognitionLevel,
    };

    let path_str = path.to_string_lossy();
    unsafe {
        let url = NSURL::fileURLWithPath(&NSString::from_str(&path_str));
        let request = VNRecognizeTextRequest::new();
        request.setRecognitionLevel(VNRequestTextRecognitionLevel::Accurate);
        request.setUsesLanguageCorrection(true);
        let langs = NSArray::from_retained_slice(&[NSString::from_str("en-US")]);
        request.setRecognitionLanguages(&langs);

        let handler = VNImageRequestHandler::initWithURL_options(
            VNImageRequestHandler::alloc(),
            &url,
            &NSDictionary::new(),
        );
        let as_req: Retained<VNRequest> = Retained::into_super(Retained::into_super(request.clone()));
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
pub fn recognize(_path: &Path) -> anyhow::Result<Vec<Line>> {
    anyhow::bail!("OCR 仅支持 macOS")
}
