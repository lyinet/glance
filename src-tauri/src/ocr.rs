//! 使用 Apple Vision 框架做本地 OCR：不联网、走神经引擎、几十毫秒级。
use crate::textproc::Line;
use std::path::Path;

/// 「自动检测」时交给 Vision 的优先语言清单：先英中，再日韩欧
pub const AUTO_VISION_LANGUAGES: [&str; 8] =
    ["en-US", "zh-Hans", "zh-Hant", "ja-JP", "ko-KR", "fr-FR", "de-DE", "es-ES"];

/// 把配置的识别语言解析成 (交给 Vision 的语言清单, 是否还要开语言自动探测)。
/// 「auto」、空表或全是空项 → 全量多语言清单 + 开启自动探测（调用方须先
/// respondsToSelector 检查，该能力只在 macOS 13 / Revision3 之后才存在）；
/// 显式语言代码 → 原样清单，不再自动探测。
pub fn resolve_vision_languages(configured: &[String]) -> (Vec<String>, bool) {
    let wants_auto =
        configured.iter().any(|l| l.trim().eq_ignore_ascii_case("auto"));
    let explicit: Vec<String> = configured
        .iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("auto"))
        .collect();
    if wants_auto || explicit.is_empty() {
        (AUTO_VISION_LANGUAGES.map(String::from).to_vec(), true)
    } else {
        (explicit, false)
    }
}

#[cfg(target_os = "macos")]
pub fn recognize(path: &Path, languages: &[String]) -> anyhow::Result<Vec<Line>> {
    use objc2::rc::Retained;
    use objc2::runtime::NSObjectProtocol;
    use objc2::{sel, AnyThread};
    use objc2_foundation::{NSArray, NSDictionary, NSString, NSURL};
    use objc2_vision::{
        VNImageRequestHandler, VNRecognizeTextRequest, VNRequest,
        VNRequestTextRecognitionLevel,
    };

    let path_str = path.to_string_lossy();
    let (langs, detect) = resolve_vision_languages(languages);
    unsafe {
        let url = NSURL::fileURLWithPath(&NSString::from_str(&path_str));
        let request = VNRecognizeTextRequest::new();
        request.setRecognitionLevel(VNRequestTextRecognitionLevel::Accurate);
        request.setUsesLanguageCorrection(true);
        let ns_langs: Vec<Retained<NSString>> =
            langs.iter().map(|l| NSString::from_str(l)).collect();
        request.setRecognitionLanguages(&NSArray::from_retained_slice(&ns_langs));
        // automaticallyDetectsLanguage 只在 macOS 13 / VNRecognizeTextRequestRevision3
        // 之后存在：先 respondsToSelector 检查，macOS 11/12 上才不会因缺 selector 崩掉
        if detect
            && request.respondsToSelector(sel!(setAutomaticallyDetectsLanguage:))
        {
            request.setAutomaticallyDetectsLanguage(true);
        }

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
pub fn recognize(_path: &Path, _languages: &[String]) -> anyhow::Result<Vec<Line>> {
    anyhow::bail!("OCR 仅支持 macOS")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn v(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn auto_expands_to_prioritized_multilingual_list() {
        let (langs, detect) = resolve_vision_languages(&v(&["auto"]));
        assert!(detect);
        assert_eq!(langs, AUTO_VISION_LANGUAGES.map(String::from).to_vec());
        assert_eq!(langs[0], "en-US");
        assert!(langs.contains(&"zh-Hans".to_string()));
        assert!(langs.contains(&"ja-JP".to_string()));
    }

    #[test]
    fn empty_or_auto_mixed_falls_back_to_auto() {
        assert!(resolve_vision_languages(&[]).1);
        assert!(resolve_vision_languages(&v(&["  "])).1);
        // auto 出现在任何位置都整表收敛为自动检测
        let (langs, detect) = resolve_vision_languages(&v(&["en-US", "AUTO"]));
        assert!(detect);
        assert_eq!(langs.len(), AUTO_VISION_LANGUAGES.len());
    }

    #[test]
    fn explicit_languages_pass_through() {
        let (langs, detect) = resolve_vision_languages(&v(&["ja-JP", "en-US"]));
        assert!(!detect);
        assert_eq!(langs, vec!["ja-JP", "en-US"]);
        // 单个显式语言也一样
        let (one, detect) = resolve_vision_languages(&v(&["zh-Hant"]));
        assert!(!detect);
        assert_eq!(one, vec!["zh-Hant"]);
    }
}
