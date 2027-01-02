//! Native labels for the menu bar and the subtitle window.
pub struct Labels {
    pub code: &'static str,
    pub brand: &'static str,
    pub capture: &'static str,
    pub clipboard: &'static str,
    pub lens: &'static str,
    pub lens_title: &'static str,
    pub book: &'static str,
    pub review: &'static str,
    pub settings: &'static str,
    pub quit: &'static str,
    pub connected: &'static str,
}

pub fn labels(code: &str) -> &'static Labels {
    match code {
        "zh-CN" => &Labels {
            code: "zh-CN",
            brand: "Glance 瞥译",
            capture: "截图翻译",
            clipboard: "翻译剪贴板",
            lens: "字幕镜 开 / 关",
            lens_title: "Glance 字幕镜",
            book: "遇见本",
            review: "回响复习",
            settings: "设置…",
            quit: "退出 Glance",
            connected: "连接成功",
        },
        "zh-TW" => &Labels {
            code: "zh-TW",
            brand: "Glance 瞥譯",
            capture: "截圖翻譯",
            clipboard: "翻譯剪貼簿",
            lens: "切換字幕鏡",
            lens_title: "Glance 字幕鏡",
            book: "遇見本",
            review: "回響複習",
            settings: "設定…",
            quit: "結束 Glance",
            connected: "連線成功",
        },
        _ => &Labels {
            code: "en",
            brand: "Glance",
            capture: "Capture and Translate",
            clipboard: "Translate Clipboard",
            lens: "Toggle Subtitle Lens",
            lens_title: "Glance Subtitle Lens",
            book: "Wordbook",
            review: "Echo Review",
            settings: "Settings…",
            quit: "Quit Glance",
            connected: "Connected",
        },
    }
}

impl Labels {
    pub fn reminder_title(&self) -> &'static str {
        match self.code {
            "zh-CN" => "Glance · 复习提醒",
            "zh-TW" => "Glance · 複習提醒",
            _ => "Glance · Review reminder",
        }
    }

    pub fn reminder_body(&self, due: usize, goal: u32) -> String {
        match self.code {
            "zh-CN" => format!("当前到期 {due} 词，每日目标 {goal} 词。打开今日队列开始复习。"),
            "zh-TW" => format!("目前到期 {due} 詞，每日目標 {goal} 詞。開啟今日佇列開始複習。"),
            _ => format!("{due} due now. Your daily goal is {goal}. Open today’s queue to review."),
        }
    }

    pub fn review_title(&self, n: usize) -> String {
        if n == 0 {
            self.review.into()
        } else if self.code == "en" {
            format!("{} ({n})", self.review)
        } else {
            format!("{}（{n}）", self.review)
        }
    }

    pub fn tooltip(&self, n: usize) -> String {
        match (n, self.code) {
            (0, _) => self.brand.into(),
            (_, "zh-CN") => format!("{} · {n} 个词等你回响", self.brand),
            (_, "zh-TW") => format!("{} · {n} 個詞等你回響", self.brand),
            _ => format!("Glance · {n} due for review"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_languages_use_english() {
        for code in ["", "auto", "en-US", "zh", "ja"] {
            assert_eq!(labels(code).code, "en");
            assert_eq!(labels(code).settings, "Settings…");
        }
    }

    #[test]
    fn all_native_labels_and_counts_are_localized() {
        for code in ["en", "zh-CN", "zh-TW"] {
            let l = labels(code);
            assert_eq!(l.code, code);
            for text in [
                l.brand,
                l.capture,
                l.clipboard,
                l.lens,
                l.lens_title,
                l.book,
                l.review,
                l.settings,
                l.quit,
                l.connected,
            ] {
                assert!(!text.trim().is_empty());
                assert_eq!(text.trim_end_matches('…').is_ascii(), code == "en");
            }
            assert_eq!(l.review_title(0), l.review);
            assert_eq!(l.tooltip(0), l.brand);
            assert!(l.review_title(12).contains("12"));
            assert!(l.tooltip(12).contains("12"));
        }
        assert_eq!(labels("zh-TW").settings, "設定…");
        assert_eq!(labels("zh-CN").settings, "设置…");
    }
}
