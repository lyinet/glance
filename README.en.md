<div align="center">

<img src="docs/assets/hero.svg" alt="Glance on macOS translates a selected English caption into Chinese and marks the third encounter with the word beacon." width="100%" />

[简体中文](README.md) · **English** · [繁體中文簡介](README.zh-TW.md)

<br/>

[![macOS 11+](https://img.shields.io/badge/macOS-11%2B-0D101B?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/lyinet/glance)
[![Rust + Tauri 2](https://img.shields.io/badge/Rust%20%2B%20Tauri-2-4D7CFE?style=for-the-badge&logo=rust&logoColor=white)](https://github.com/lyinet/glance)
[![App Size ~4.6 MB](https://img.shields.io/badge/App%20Size-~4.6%20MB-6B5CE7?style=for-the-badge)](https://github.com/lyinet/glance/releases)
[![MIT License](https://img.shields.io/badge/License-MIT-1E9E5A?style=for-the-badge)](LICENSE)
[![Release v0.99.0 RC](https://img.shields.io/badge/Release-v0.99.0%20RC-F2542D?style=for-the-badge)](https://github.com/lyinet/glance/releases)
[![GitHub Stars](https://img.shields.io/github/stars/lyinet/glance?style=for-the-badge&logo=github&label=Stars)](https://github.com/lyinet/glance/stargazers)

[Features](#features) · [How it works](#how-it-works) · [Quick start](#quick-start) · [Shortcuts](#shortcuts) · [Development](#development)

</div>

# Glance

> **Understand the moment. Remember what you meet.**  
> 看懂此刻，记住遇见。

Glance is a native macOS menu-bar translator with a memory loop. Select any text-shaped pixels on screen — subtitles, images, PDFs, webpages, or app UI — and Glance recognizes them locally with Apple Vision, then streams a translation through your own OpenAI-compatible model. Words you look up are remembered in the Lexicon; when they appear on your screen again, Glance recognizes the encounter and brings back the sentence where you first met them.

**Your screen becomes your textbook.**

---

## Why Glance

| Dimension | **Glance** | Traditional Electron translators | Cloud-only capture translators |
|---|---|---|---|
| App size | **~4.6 MB** native `.app` | Usually ships a full Chromium runtime | Light client, heavy cloud dependency |
| OCR privacy | **On-device Apple Vision OCR**; screenshots are not uploaded | Implementation-dependent | Screenshots usually leave the machine |
| Memory loop | **Lexicon + SM-2 Echo review**, with real-world re-encounters | Often stops at history | Mostly one-shot translation |
| Model freedom | OpenAI / DeepSeek / SiliconFlow / **Ollama / LM Studio** | Often tied to built-in service | Often tied to subscriptions and fixed models |
| macOS integration | Menu bar, global shortcuts, Keychain, native capture, System WebKit | Heavier cross-platform shell | Browser/account-first experience |

---

## Features

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>Capture Translation & Dictionary</h3>
      <p>Press <kbd>⌘⇧1</kbd> and select any screen region with the familiar native capture feel. OCR fragments are joined back into natural paragraphs, translations stream token by token, and short phrases automatically open dictionary mode with pronunciation, part of speech, senses, and examples.</p>
    </td>
    <td width="50%" valign="top">
      <h3>Live Lens v2</h3>
      <p>Press <kbd>⌘⇧3</kbd>, frame a subtitle area once, and Glance keeps translating videos, streams, lectures, and launches. It skips OCR when pixels do not change, skips translation when subtitles repeat, and interrupts stale work as soon as a new line arrives.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Lexicon v2</h3>
      <p>Words you meet are collected automatically with lemmatization, phrase indexing, source app, and the original sentence. The History tab searches by source, translation, app, or mode, and exports the current matches as CSV. When an old friend reappears on screen, Glance tells you which encounter this is.</p>
    </td>
    <td width="50%" valign="top">
      <h3>Echo Review & Weekly Report</h3>
      <p>Review cards use cloze deletions from sentences you actually met. SM-2 scheduling is complemented by automatic review when a due word genuinely reappears on screen. A one-click weekly report turns your encounters into a shareable image.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Profiles, BYOK & Ollama</h3>
      <p>Switch between multiple OpenAI-compatible endpoints: OpenAI, DeepSeek, SiliconFlow, relays, Ollama, or LM Studio. Every profile stores its API key in the macOS Keychain rather than in plain configuration files.</p>
    </td>
    <td width="50%" valign="top">
      <h3>Defense in Depth</h3>
      <p>Strict CSP, zero <code>innerHTML</code>, cross-origin redirect blocking, secret-redacting logs, mode-600 configuration, lossless schema migration, and <code>NSWindowSharingType::None</code> so Glance itself stays out of screen captures.</p>
    </td>
  </tr>
</table>

---

## How it works

<div align="center">
  <img src="docs/assets/pipeline.svg" alt="Glance pipeline: capture, local OCR, streaming translation, memory loop" width="100%" />
</div>

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for module boundaries, persistence, and concurrency design.

---

## Quick start

Glance opens in English on first launch. In **Settings → Interface language**, choose **English**, **简体中文** or **繁體中文**, then click **Save**. The choice takes effect immediately and persists across restarts. Translation and OCR languages are set separately.

**Settings → Window theme** offers **System** (default), **Light** and **Dark**. Changes take effect immediately and are saved on this Mac, even if you cancel other edits. Use Save for other settings. The theme applies only to the main window and stays out of settings transfers. Weekly report colors, Subtitle Lens and the selection overlay remain independent.

**Settings → OCR language** defaults to **Auto-detect**. Screenshots and Subtitle Lens use Apple Vision on your Mac. When automatic detection is unavailable, Glance uses the available language hints. In automatic mode, screenshot results show the likely language beside the source app. Short, mixed or ambiguous text may have no label. If recognition is inaccurate, pick a language and save. Subtitle Lens will check the same frame again. Interface language and translation target are separate settings.

### Prerequisites

- macOS **11+**
- Xcode Command Line Tools
- Rust toolchain
- Tauri CLI v2

### Build from source

```bash
xcode-select --install
cargo install tauri-cli --version "^2" --locked

git clone https://github.com/lyinet/glance.git
cd glance
./scripts/package-check.sh --bundle
open src-tauri/target/release/bundle/macos/Glance.app
```

For development:

```bash
cd src-tauri
cargo tauri dev
```

You can also inspect [Releases](https://github.com/lyinet/glance/releases) or [Tags](https://github.com/lyinet/glance/tags). The current source line is **v0.99.0 Release Candidate**.

### First run and screen access

1. **Set up the translation service.** Glance starts in English. Choose **Set up service**, enter an OpenAI-compatible endpoint and model, and supply a key if your provider requires one. Local Ollama and LM Studio endpoints can leave the key blank. Use **Test connection**, then **Save**. The **Configured** label only confirms that the settings are filled in.
2. **Try the clipboard first.** Copy text and use the shortcut shown in the guide (⌘⇧2 by default), or choose **Translate Clipboard** from the menu bar. Clipboard translation works without Screen Recording. Once the service is configured, you can use it even while Glance is checking screen access.
3. **Enable screen access for Capture or Subtitle Lens.** Glance recognizes text on your Mac and passes the text to your translation service. The guide, returning to the window and **Check again** only check access. **Open System Settings** may prompt for permission. Under **Privacy & Security**, allow Screen Recording for Glance. If Glance is missing, choose **Show Glance.app** and add it with **+**. Return and choose **Check again**. If access is still blocked, quit and restart Glance. You can also recheck in Settings under Diagnostics.

Configuration lives in `~/Library/Application Support/Glance/`; `config.json` is mode 600 and API keys live only in the macOS Keychain.

---

### Offline dictionary packs

In **Settings → Offline dictionary**, open the dictionary folder, copy in [dictionary.tsv](docs/dictionary.tsv) and select **Reload pack**. The folder is `~/Library/Application Support/Glance/dictionaries/`. Set the translation target to Simplified Chinese and look up `glance` in Dictionary mode. The result should say `n. 一瞥` with an **Offline dictionary** label. The pack loads on first use or when opening Settings. After replacing or removing it, reload or restart.

Use one UTF-8 file without a header. Put the target code (`zh-CN`, `zh-TW`, `en`, `ja` or `ko`), term and plain-text definition on each line, separated by tabs. Empty lines and lines starting with `#` are ignored. Limits are 16 MiB, 200,000 entries, 128 bytes per term and 8,192 bytes per definition. ASCII case, repeated whitespace and straight or curly right apostrophes are matched alike. A malformed row or duplicate term within one target rejects the whole pack. A failed reload leaves no active pack.

Dictionary mode checks the resolved target first, including when you click a word in context. The definition is fixed, independent of the sentence. A hit bypasses the service and translation history. Auto-copy and saving to the wordbook still apply. **On a miss or load error**, Glance can use cached translations, history and the selected service. To prevent that, enable **Use only the offline pack in dictionary mode** and save. This setting defaults to off. Sentence translation, explanations and subtitle translation can still use the service.

### Read the source and translation aloud

Click **Listen** or press ⌘S for the source. Once the result is complete, click **Read translation** above it or press ⌘⇧S. Press the same control again to stop. Switching starts the other text from the beginning. If a global shortcut already uses ⌘⇧S, use the button. Editing or switching the source or leaving the result view stops playback. Translating again stops the old translation.

Glance sends one segment at a time to the system voice. It splits at sentences and line breaks, preferring spaces or punctuation in long sentences. The translation target helps choose a voice for Han characters and numbers. When you reopen a history entry, Glance estimates each segment’s language from its text because the entry has no target language.

The window shares one in-memory cache for the eight most recent source and result texts. For cached text longer than 1,760 UTF-16 code units, consecutive identical spoken segments share a language detection result, even when replay reaches the end of a partially cached text. Each segment gets a fresh utterance in the voice selected for that playback. Texts longer than 8,192 UTF-16 code units are split on demand and skip the cache. Hiding the window clears the cache. Glance saves no audio.

### Manage history in batches

Press ⌘4 to open **History**. Search or filter first, then choose **Select**. Focus returns to the current entry. With a history entry focused, use ↑ and ↓ to move one entry, Page Up and Page Down to move one screen, or Home and End to jump to the first or last entry. These keys work while browsing and selecting. If an expanded translation is taller than the list, the page keys scroll the text instead. In selection mode, press Enter or Space or click to toggle one entry. Hold Shift with a movement key to select a range from the focused entry. Reverse direction to shrink the range while keeping earlier selections. The range stops at the first and last matches. With an entry focused, press ⌘A or Ctrl+A to select all matches without moving focus. Pressing it again keeps the selection. Use **Deselect all** to clear it. Search input, selected text and custom global shortcuts take priority. Pin, unpin, export the selection to CSV or delete it. The deletion prompt shows how many entries you selected and how many are pinned. Escape cancels the prompt. Press it again to leave selection mode. Changing the search, filter or tab clears the selection.

**Clear unpinned** applies to the entire history, including hidden matches. If unpinning would trigger the history limit, Glance asks first and blocks any operation that would remove an unselected entry. If history changes in the background, review the refreshed list and select again.

### Echo review and a second pass

Open **Wordbook → Today’s queue** to see words due now and words due later today (UTC). A word one day overdue on a two-day interval comes before a word two days overdue on a ten-day interval. Ties go to the earlier due time, then to the word in alphabetical order. Archived and mastered words stay out of the queue. The list refreshes when the next word is due and at UTC midnight.

Choose **Review first …** to start with up to 30 due words in the displayed order. Each rating updates the interval and the next due time. Return to **Today’s queue** to check your progress or continue with the next batch. New words are due after one day.

Choose **Review overdue words only** to work through words due before today on your device’s local calendar. The count covers all pages and respects the current tag. Words due earlier today are excluded. The oldest due dates come first, with the original queue order preserved within each date. Each batch contains up to 30 words. Ratings update the usual schedule, and continuing or reopening the queue checks it again. At zero, the button is disabled and a message explains why. The queue table and Markdown export still use UTC.

In **Today’s queue**, choose **Copy Markdown** to copy every page in queue order with the current tag filter. The table includes overdue words and words due later today. Each row shows the word, its meaning, the UTC due date and the number of calendar days overdue (0 for words due today). Copying leaves the review schedule unchanged. An empty queue disables copying. If the list has changed, choose **Refresh** before copying again.

Choose **Export printable flashcards** in **Today’s queue** to save `Glance-flashcards-YYYY-MM-DD.html` in Downloads (UTC date). The file includes every page in order, including words due later today, and respects the current tag filter. The button is disabled when the queue is empty. Open the file offline in a browser and print it single-sided. Cut along the solid outlines and fold each card along the dashed line. The front shows the word and any pronunciation. The back shows the meaning and available examples, which can include a saved sentence from your screen.

Press ⌘3 to review up to 30 words, earliest due first. Press Space to reveal the answer, then 1–4 for Again, Hard, Good or Easy. Use ← and → to switch between examples. A saved rating advances to the next card. If saving fails, retry on the same card. Reload if the word is no longer due.

Choose **Start dictation** from Today’s queue or **Wrong answers** to practise spelling from the meaning and any available definition clues. Leading and trailing spaces and letter case are ignored. **Check spelling** grades a correct answer as Good and a wrong answer as Again, while **Skip** leaves the schedule and daily count unchanged. The round summary includes correct, incorrect and skipped words.

**Daily review goal** · Echo and **Today’s queue** show today’s saved ratings, your goal and your streak. Choose **Edit goal**, enter a whole number from 5 to 100 (default 15) and choose **Save**. In Echo, click the count to cycle through 10, 15, 20 and 30. The daily bar shows how many reviews remain. **Daily goal reached!** appears when you meet the goal. You can keep reviewing and the count keeps growing.

Each saved rating, including **Again**, counts once. Automatic re-encounters and extra practice don’t count. One rating per UTC day keeps the streak going, even if you miss your goal. Until your first rating today, the streak includes consecutive days through yesterday. Glance saves the goal and progress locally in your wordbook. It keeps 120 days of daily counts, and your streak can continue beyond 120 days.

After a completed round, **Review session summary** shows **Questions**, **Correct rate**, **Time**, **Best correct streak** and **Stubborn words conquered**. The **Stubborn words conquered** count covers cards that were stubborn at the start of this round and received a correct rating. Choose **Copy Markdown** to copy the card as text. After another completed round, the card also compares each metric with the previous session. An empty or unfinished round does not show an empty receipt, and the optional practice pass does not replace the formal round.

After the round, choose **Practice missed words** to revisit the words you rated Again in their original order. Reveal each answer, then press Return or Space to advance. Practice leaves your schedule, daily count and streak unchanged. Leaving review or starting another batch clears the practice list. Choose **Continue review** for the next batch if more words are due.

### Filter the wordbook by due date

Open **Wordbook** (⌘B). Under **Due date**, choose **Overdue** for words due before local midnight, **Due today** for the whole day (including later today), or **Due tomorrow** for the next local day. **This week** covers today through Sunday, so its count can overlap the daily counts. The list updates at local midnight.

Each count covers all pages after search, tag and other filters, counting each word once. The **Due** filter limits results to words already due. **All** in the date row removes only the date restriction and can include archived and mastered words. If you see **No matches**, choose **Clear filters** to reset search and all filters while keeping your sort order.

### Browse the wordbook by tag

Open **Wordbook** with ⌘B and choose **Group by tag** beside the tag filter. Tags and the words in each group appear in A–Z order. Words without tags appear last under **No tags**. A word with several tags appears once in every matching group. Choose **Show as a list** to restore your previous sort order.

Search and the **All**, **Starred**, **Due**, **Archived** and tag filters run before grouping. Each heading shows the group name and match count. Opening the same word in another group moves its editor and draft there. Star and archive changes appear in every group. After you save, the editor stays in that group. If you removed its tag, the editor moves to the first group that still shows the word.

Choose **Copy Markdown** in list view to copy matching words from **all pages** in the current sort order, even when you’re on a later page. In grouped view, the copy includes group headings and lists each word once per matching group.

The button shows only the latest copy result. Changing the results or layout, switching tabs or leaving the wordbook clears that feedback. Empty results disable copying. Grouping and copying leave entries and the review schedule unchanged.

### Tag or export selected words

In **Wordbook**, choose **Batch tags** and click words or press Enter or Space to select them. **Select all matches** covers **all pages** after search and filters. Click any selected word to exclude it. A word shown in several groups counts once. Paging, sorting and switching layouts keep your selection. Changing the search or a filter clears it.

**Copy selected as Markdown** copies each selected word with its meaning and tags. **Export selected Anki TSV** saves only the selected words to Downloads using the same Front, Back and Tags columns as the full Anki export. Both actions are disabled until you select a word. If a selected word is being deleted, wait for deletion to finish or deselect that word to export the others. You can leave the tag field blank. Exporting uses saved entries and leaves notes, stars and review schedules unchanged. If an edit, tag update or deletion is still in flight, the selected export waits for it and an older reload response is ignored.

Enter one tag (1–24 characters, no commas or semicolons) and choose **Add tag** or **Remove tag**. Tags are trimmed and lowercased. Adding skips duplicates and words that already have 10 tags. Removing skips words without that tag. The result shows how many words changed. Notes, stars and review schedules stay intact. Choose **Done** or press Esc to leave selection mode.

### Due tomorrow

Open **Wordbook → Due tomorrow** to see the date, total and words due on your device’s next calendar day. The preview checks the whole wordbook from the start of tomorrow up to, but excluding, the next local midnight. It leaves out overdue, archived and mastered words. The UTC forecast can show a different count.

**Due time** lists the earliest words first, with ties in A–Z order. Select **A–Z** to sort by word. **Copy Markdown** copies the date and total followed by a checklist of local times, words and available meanings in the order shown. An empty list shows a message and disables copying. Use **Refresh** after midnight or a time zone change. Previewing and copying leave your review schedule unchanged.

If the wordbook can’t reload when you go back, the preview stays open. Choose **Retry** to reload the wordbook. To see the previous list, choose **Back** again or press **Esc**. If you open Settings while waiting, the pending request won’t take you back to the wordbook.

### Wrong-answer book

Open **Wrong answers** from the Wordbook to see words rated **Again**. The list is ordered by the most recent forgotten time and shows the forgotten count and last rating. **Start focused review** opens only these words. Ratings use the same SRS schedule and count toward the daily review total. Three consecutive **Good** or **Easy** ratings remove a word from the wrong-answer book. An empty book explains how to add the first word.

### Stubborn words

Open **Wordbook → Stubborn words** to see words you’ve rated **Again** at least 3 times in total. **Hard** doesn’t count. Glance lists the most frequently forgotten words first, breaking ties alphabetically. Clearing a word from **Wrong answers** keeps its count. Archived and mastered words stay out of this list.

Choose **Start focused review** to practise the first 30 words, or the whole list if it’s shorter. You can review them before they’re due. Each saved rating updates your schedule and daily total. If no words qualify, the empty list explains the threshold.

### Mastered words

Open **Wordbook → Mastered** to see every unarchived word at stage 8 or higher. The total matches **Stats** regardless of Wordbook filters. Each row shows a short definition and the encounter count. Browsing this list leaves the review schedule and queue unchanged.

Words are grouped by the local calendar day when mastery was first recorded, newest day first and A–Z within each day. **Today** and **Yesterday** also show the date (YYYY-MM-DD). Older entries without a recorded mastery time appear last under **Unknown mastery date**. Glance never guesses this date from encounters or reviews. Select **Refresh** after midnight or a time zone change to update the headings.

Search by word or definition to see the match count alongside the total. Empty groups disappear. **Copy Markdown** keeps the visible date headings and word order, including definitions and saved examples with special characters escaped. Clear the search to copy the whole list. Copy is disabled if nothing is shown.

### Vocabulary stats

Open **Wordbook → Stats** to see the entire wordbook, regardless of search or filters. Each word counts once as mastered, learning, due now or archived. Learning includes new words that aren’t due yet.

In **Wordbook → Stats**, select **Review weak words** to start **Weak word review**. Each batch includes up to 30 words due now. Words at the lowest Echo stage (`stage`) come first, then earlier due times, then word order. A word with several tags appears once, and untagged words count too. Archived, mastered and future words stay out. The title and card counter show your progress. Each rating updates the usual SRS schedule and mastery across all tags. Select **Continue** for the next batch. After the last batch, Stats reopens with fresh counts. If nothing is due, you’ll see **No weak words are due now.**

**Wordbook → Stats → Mastery by tag** shows each word once per distinct tag. A word with two tags appears in both rows. Words without a tag appear under **No tags**. Select any row to open that group in the Wordbook with the previous search and filters cleared. If the group disappears, sorting the list still shows **No matches**. Choose **All tags** to see the whole list again. If you select **Save** while a star or archive change is pending, Glance sends your edit once the change is confirmed, even if you return from Stats or open a tag first.

Each row also has **Review due words**. It opens the current SRS queue for that tag, shows the tag and card progress during review, then returns to **Mastery by tag** after the last card and refreshes its counts. A tag with no due words shows **No words due now**. The queue is read again at the time you start, so an older Stats snapshot cannot review a different tag or the full wordbook.

- **Total words** includes archived words. **Due today** counts unarchived, unmastered words due by now, including overdue words. Words due later today enter the count when due.
- **Mastered** counts unarchived words at SRS `stage >= 8` (the 120-day threshold). **Mastery rate** divides that count by the row’s total, including archived words.
- **Review accuracy** uses all saved ratings of the words currently in the group, including archived words. **Hard**, **Good** and **Easy** count as correct. **Again** counts as incorrect. A row with no ratings shows **No reviews**. A row with only incorrect ratings shows 0%.

Use **Sort tags by** to rank rows from highest to lowest by **Total words** (default), **Due today** or **Mastery rate**. Glance remembers the choice for this session. Adding, deleting, retagging, archiving or reviewing a word updates its groups. Use **Refresh** to include words that have just come due.

Select **Copy Markdown table** to copy all rows in the current order, including **No tags** when present. The six columns are **Tag**, **Total words**, **Due today**, **Mastered**, **Mastery rate** and **Review accuracy**. Only the summary goes to the clipboard. After UTC midnight, Glance refreshes the stats before copying. If no rows are available, Glance leaves the clipboard unchanged and displays **No tag mastery data to copy.**

**Daily review goal (UTC)** shows today’s saved ratings against your goal and your current streak. Choose **Edit goal**, enter a whole number from 5 to 100 (default 15) and choose **Save**. Echo and Today’s queue share this setting.

One saved rating per UTC day keeps your streak going, even below the goal. Until you review today, Glance counts back from yesterday. A full day without a rating breaks the streak. **Last 7 days** includes today and shows each day’s actual count, whether you met the goal and how many days you met it. Changing the goal recalculates all seven days against the current goal. Your ratings, streak and review schedule stay the same.

**Best streak (days)** shows the longest run of study days on record, even after a break or after the daily counts expire. For older wordbooks, Glance also checks the dated counts still available. It never guesses dates from a word’s lifetime totals.

**30-day review heatmap (UTC)** covers today and the previous 29 UTC days, oldest first. It shows the total reviews and **Days at goal**. The numbers in the cells are dates. Today is outlined and underlined. Hover over a cell or press Tab to reach the grid and use ← or → to see the full date, review count and goal status. Home and End jump to the first day and today.

The five shades represent zero reviews, below half the goal, at least half but below the goal, at least the goal but below twice the goal, and twice the goal or more. The legend gives the exact counts. Changing the current goal updates the colors and days at goal for all 30 days without changing your review total or streaks.

In **Wordbook → Stats**, the **Weekly review report (UTC)** compares **This week** (the last 7 UTC days including today) with **Last week** (the previous 7 days). It shows **Reviews completed** and **Days at goal** for both periods using your current goal. **Change** is this week minus last week. For example, an increase from 18 to 25 reviews shows +7. A drop from 4 to 3 days at goal shows -1. No change shows 0. The report appears when the heatmap’s daily counts are available.

In **Wordbook → Weekly**, the **Weekly report** covers the last 7 local calendar days, including today. It counts new words encountered, saved reviews, the correct rate, newly mastered words and the current study streak. Hard, Good and Easy are correct ratings, while Again is incorrect. The list includes unarchived words still mastered whose first recorded mastery falls in this period. The streak counts back from yesterday if you have no ratings today and can exceed 7 days. **Copy Markdown** copies the fully escaped report. For older wordbooks without rating history, review metrics start with the next saved rating. Until then, a notice appears and copying is disabled. The separate share image uses the last 168 hours for encounters and UTC days for reviews and streaks.

In **Wordbook → Stats**, choose **Copy Markdown** or **Download CSV** under **30-day review stats (UTC)**. Both formats list the 30 UTC dates through today, oldest first, with reviews completed, your current daily goal and whether you met it. They include the 30-day totals, current and best streaks, and the same two rolling weeks and changes as the weekly report. Saving a new goal recalculates goal status for all 30 days and both weeks. Streaks count study days, even when you miss the goal.

Markdown goes to the clipboard. The UTF-8 CSV goes to Downloads as `Glance-review-stats.csv`. A numbered suffix preserves existing files. The 30 daily rows are followed by four summary rows for the last 30 days, this week, last week and the change. Streaks appear only on the 30-day summary row. You can export 30 recorded zeros. If older data lacks daily counts or streaks, or the totals disagree, both actions are disabled with an explanation. Choose **Refresh** to try again. Missing dates are never filled with zeros.

**Review by tag** appears under **Wordbook → Stats**. Each tag shows its active word count (excluding archived and mastered words) and how many are due now. If there are no tags, edit a word to add one. Tags with no words due, including those whose words are all mastered or archived, show why you can’t start a round.

Choose **Start review** or **Start dictation** beside a tag. Each round takes up to 30 words due now, in the same order as **Today’s queue**. A word with several tags can appear under any of them, once per round. A saved rating updates the same spaced repetition schedule across all tags and counts once toward your daily goal. **End** returns to the updated counts.

Each tag row has **Export Anki TSV**, and the same action remains available in a tag review. It exports every word carrying that tag once, using the same Front, Back and Tags columns as the full wordbook export. If no word matches, Glance reports that nothing was exported and creates no empty file. Existing files are preserved with a numbered name.

In **Wordbook → Stats → Today’s due queue (UTC)**, choose **Copy Anki TSV** to copy all pages in queue order across all tags, including overdue words and words due later today. Paste the text into a UTF-8 `.tsv` file and import it into Anki as Basic notes. The front contains the word, the back contains the meaning and latest available example, and the third column holds tags. An empty queue leaves the clipboard unchanged. If the queue has changed, choose **Refresh** and try again.

In **Wordbook → Stats → Overdue queue (local dates)**, both copy actions include all active words due before local midnight at the start of today, across all tags and pages. They exclude archived and mastered words and anything due today. **Copy Markdown** lists the word, meaning and days overdue, oldest date first, keeping queue order within each date. **Copy Anki TSV** sorts by exact due time, earliest first. Paste the text into a UTF-8 `.tsv` file and import it as Anki Basic notes with Front (word), Back (meaning and latest available example) and Tags columns. If nothing is overdue, the clipboard stays unchanged. If the queue changes, choose **Refresh** and try again.

In **Wordbook → Stats → Due tomorrow (local time)**, choose **Copy Markdown** to copy a table of words, meanings and local due times, earliest first. Choose **Copy Anki TSV** to copy the same queue as UTF-8 Anki Basic notes with Front, Back and Tags columns. The back contains the meaning and latest available example. Both actions cover the same local calendar day as the **Due tomorrow** preview, across all tags and pages, and exclude archived and mastered words. If nothing is due tomorrow, Glance shows a message and leaves the clipboard unchanged. If the queue changes, choose **Refresh** and try again.

In **Wordbook → Stats → Due in the next 7 days (local time)**, the count beside **Copy Anki TSV** covers seven full local dates starting at midnight tomorrow. The window ends just before midnight at the start of the eighth day. It includes tomorrow’s queue and excludes overdue words, words due today, and archived or mastered words. Glance copies matches across all tags and pages, sorted by due time to the second, earliest first. Paste the **Front**, **Back** and **Tags** columns into a UTF-8 `.tsv` file for Anki. The back contains the meaning and latest available example. An empty queue leaves the clipboard unchanged. If the queue changes, choose **Refresh** and try again.

The **7-day review forecast (UTC)** shows how many words are due today and on each of the next six days. It counts each word’s next scheduled review once and excludes mastered and archived words. Today’s bar includes overdue words and those due later today, so it can be higher than **Due now**. Choose **Copy Markdown** in the forecast to copy all seven UTC dates, daily counts (including zeros) and the **7-day total**. The button is disabled when no words are due that week or the forecast is out of date.

Stats refresh automatically at midnight UTC. If you’re editing your goal, the refresh waits until you save or cancel. If you copy after midnight before the automatic refresh runs, Glance refreshes the forecast first. Choose **Refresh** to update the stats at any time.

In **14-day review calendar (UTC)**, choose **Download .ics** to save `Glance-review-calendar.ics` to Downloads, then open it in your calendar app. It uses the same forecast rules for today and the next 13 days. Each day with words due gets one all-day event marked as free. The title shows the count in the interface language, such as **Glance · 3 words due**. No word text is included. Days with nothing due are skipped. If all 14 days are empty, the button is disabled and a message explains why. The file is a snapshot. Download it again if your schedule changes.

The table shows today and the last 7 and 30 calendar days, including today (UTC). New words are counted by the date you first saved each entry still in your wordbook, including archived words. Every saved Echo rating counts as a completed review, even if the word was later removed. Automatic encounters and practice don’t count.

### Import and export words

Open **Wordbook** with ⌘B. **Export words JSON** saves all entries, including notes, tags, examples and their source apps, stars, archive status and review schedules. The file leaves out history, settings and daily totals. Treat it as private. JSON, CSV and Anki TSV exports go to Downloads. Existing files are kept and a suffix such as `-2` is added to the new filename.

#### Paste a batch of words

In **Wordbook → Paste words…**, paste TSV from a spreadsheet or comma-separated CSV. Use one line per entry. Word and meaning are required. The example and the header below are optional. In CSV, wrap fields containing commas in double quotes and double any quote inside a quoted field.

```csv
word,meaning,example
cat,animal,We cater for cats.
take off,"leave, depart"
```

Choose **Preview words** to check the new words five at a time. Use **Previous page** and **Next page** to review the entire batch. Errors show the original line number and reason. Blank lines are ignored. Matching ignores case and extra spaces. Existing words take priority, and the first valid occurrence of each new word wins.

Editing the text invalidates the preview. Preview again after changes, or press Esc to cancel. **Add words** saves all valid new words across every page and starts their review schedules. It skips errors and duplicates. The limit is 20 MiB and 20,000 data rows, including errors and duplicates. A word can have up to 200 characters, a meaning 500 and an example 220.

#### Import a file

Choose **Import words…** and check the counts before clicking **Add words**. Esc cancels. Existing words stay unchanged. Matching ignores case and extra spaces. The first occurrence in the file wins. Use the dedicated wordbook JSON to move review progress, or import a UTF-8 CSV with this header and one row per entry.

```csv
word,meaning
take off,"leave the ground, depart"
```

Glance’s six-column CSV (`word,meaning,encounters,context,app,definition`) also works. CSV starts a new review schedule. Anki TSV is for export only. Use **Restore** for full backups. File import limits are 20 MiB and 20,000 rows. An invalid row cancels the whole import.

Glance parses the file once at preview. When you confirm, it checks your wordbook again and keeps any matching words you added after the preview. Canceling or choosing another file discards the previous preview. CSV review schedules start when you confirm.

Run `./scripts/bench-wordbook.sh` for isolated tests and a short offline benchmark. It requires Bash, Rust and cached Cargo dependencies. Use `--compare` to alternate between round 9 (local Git revision `f3dbc0f5c01b`) and the working tree. Use `--self` to measure the working tree on both sides. Run `./scripts/bench-wordbook.sh --ten` for ten serial rounds of both comparisons. It prints the raw data path and uses awk to summarize preview, confirmation and total times.

Each batch contains 1,000 synthetic entries. Each scenario uses 3 warm-up pairs and 21 timed pairs. The table shows total milliseconds per batch on Linux x86_64. We take the median of the ten p50 values and of the ten p95 values, averaging the fifth and sixth sorted values in each case. The ratio divides round 9 p50 by round 10 p50. The last column counts runs with lower p50 and lower p95, respectively.

| Scenario | Round 9 p50 / p95 | Round 10 p50 / p95 | p50 ratio | Faster runs p50 / p95 |
|---|---:|---:|---:|---:|
| JSON | 1.834 / 2.145 | 1.827 / 2.115 | 1.00× | 5 / 6 |
| Six-column CSV | 0.960 / 1.139 | 0.965 / 1.246 | 0.99× | 7 / 6 |
| Six-column CSV, unquoted | 0.741 / 0.784 | 0.746 / 0.797 | 0.99× | 4 / 3 |
| Six-column CSV, frequent escaped quotes | 1.869 / 1.999 | 1.822 / 2.093 | 1.03× | 7 / 7 |
| Six-column CSV, long definitions | 1.193 / 1.529 | 1.177 / 1.400 | 1.01× | 8 / 5 |
| Two-column CSV | 0.410 / 0.450 | 0.354 / 0.416 | 1.16× | 10 / 8 |
| Two-column CSV, CRLF line endings | 0.427 / 0.526 | 0.360 / 0.413 | 1.19× | 10 / 9 |
| Two-column CSV, quoted meanings | 0.432 / 0.465 | 0.411 / 0.447 | 1.05× | 9 / 7 |
| Two-column CSV, Japanese terms | 0.443 / 0.512 | 0.411 / 0.465 | 1.08× | 10 / 8 |
| Two-column CSV, Japanese with ASCII capitals | 0.453 / 0.510 | 0.414 / 0.486 | 1.09× | 10 / 8 |
| Two-column CSV, Japanese and English with mixed whitespace | 0.586 / 0.645 | 0.555 / 0.621 | 1.05× | 9 / 8 |
| Two-column CSV, Han characters, Greek letters and İ | 0.745 / 0.798 | 0.744 / 0.842 | 1.00× | 3 / 4 |
| JSON, 90% already present | 1.909 / 2.129 | 1.921 / 2.250 | 0.99× | 3 / 1 |
| JSON, four tags per entry | 2.334 / 3.193 | 2.313 / 2.594 | 1.01× | 9 / 5 |
| JSON, four tags per entry, 90% already present | 2.509 / 2.894 | 2.506 / 3.172 | 1.00× | 7 / 4 |
| JSON, four tags per entry, reverse order | 2.375 / 2.611 | 2.366 / 2.768 | 1.00× | 8 / 4 |
| Two-column CSV, 10,000 existing phrases with 1,000 first words | 0.636 / 0.783 | 0.598 / 0.755 | 1.06× | 10 / 7 |
| Two-column CSV, 10,000 phrases sharing one first word, all new phrases shorter | 0.544 / 0.670 | 0.484 / 0.594 | 1.12× | 10 / 8 |
| Two-column CSV, 10,000 phrases sharing one first word, alternating words and phrases | 0.618 / 0.689 | 0.587 / 0.678 | 1.05× | 10 / 8 |
| Two-column CSV, 10,000 phrases sharing one first word, new phrases interleaved in sort order | 0.700 / 0.917 | 0.673 / 0.819 | 1.04× | 10 / 4 |
| Two-column CSV, 10,000 phrases sharing one first word, one insertion per ten phrases | 0.630 / 0.775 | 0.622 / 0.742 | 1.01× | 8 / 7 |
| Two-column CSV, 10,000 phrases sharing one first word, alternating with the last 1,000 | 0.590 / 0.653 | 0.563 / 0.634 | 1.05× | 10 / 7 |
| Two-column CSV, 10,000 phrases sharing one first word, alternating with the last 1,000 in reverse input order | 0.605 / 0.914 | 0.565 / 0.841 | 1.07× | 10 / 7 |
| Two-column CSV, 10,000 phrases sharing one first word, adding three phrases and 997 single words | 0.582 / 0.796 | 0.520 / 0.682 | 1.12× | 10 / 9 |
| JSON with atomic write | 34.553 / 48.155 | 33.145 / 50.432 | 1.04× | 7 / 5 |

Total p50 fell 13.6% for unquoted two-column CSV and 15.7% with CRLF line endings. When new phrases alternated with the last 1,000 existing phrases, preview p50 fell from 0.285 to 0.269 ms and total p50 fell from 0.590 to 0.563 ms (4.5%). Both fell in all ten runs. The same-code control measured 0.558 and 0.554 ms at total p50. Confirmation p50 went from 0.295 to 0.294 ms, falling in only 3 runs. Confirmation p95 rose 7.7%. With both versions importing the phrases in reverse order, total p50 fell 6.7%.

For reverse-order JSON with four tags per entry, total p50 fell 0.4% and p95 rose 6.0%. With atomic writes, total p50 fell 4.1% and p95 rose 4.7%. Disk timings varied widely. Checks for entries, tags, counts, indexes and file reloads ran outside the timer. Timings exclude file selection, IPC, lock contention, user wait time and UI updates.

Run `./scripts/bench-wordbook.sh --eleven` to compare round 10 (`a0cff1ce5354`) with the new phrase merge. When fewer than eight slots are free, the merge can move a long run of phrases in one rotation. Each test starts with 10,000 phrases sharing a first word and imports 1,000 two-column CSV rows. Each side gets 3 warm-ups and 21 timed imports per round. The table shows the median of 11 rounds in ms per batch, with round 10 on the left. Each run also compares the current code with itself.

| Input | Confirmation p50 / p95 | Total p50 / p95 | Faster confirmations p50 / p95 |
|---|---:|---:|---:|
| 3 phrases and 997 single words | 0.1910 / 0.2332 → 0.1677 / 0.2201 | 0.4188 / 0.4889 → 0.3929 / 0.4618 | 11 / 8 |
| One insertion per 10 phrases | 0.2395 / 0.2848 → 0.2479 / 0.2786 | 0.5098 / 0.6056 → 0.5151 / 0.5571 | 2 / 7 |
| Alternating in the last 1,000 | 0.2061 / 0.2502 → 0.2094 / 0.2877 | 0.4712 / 0.5483 → 0.4776 / 0.5546 | 3 / 3 |

With three new phrases, confirmation p50 fell 12.2% and total p50 fell 6.2%. The same-code comparison showed a 2.5% rise in confirmation p50. For evenly spaced and dense insertions, confirmation p50 rose 3.5% and 1.6%, and total p50 rose 1.0% and 1.4%. Dense confirmation p95 rose 15.0%. These in-memory measurements exclude disk writes and the UI.

#### Wordbook import round 12 (reverted)

We tried scanning once for commas and line breaks in unquoted two-column CSV. `./scripts/bench-wordbook.sh --twelve` compares round 11 (`3cc2c63e0f93`) with the current working tree on identical inputs. The table shows the candidate before the revert. Each round measured 21 pairs after 3 warm-up pairs, with 1,000 rows per in-memory import and a separate same-code control. Changes compare each side’s median over 12 rounds. Positive values mean slower imports.

| Input | Preview p50 / p95 | Confirm p50 / p95 | Total p50 / p95 |
|---|---:|---:|---:|
| LF | -12.59% / -7.61% | +0.95% / +6.41% | -6.71% / -6.54% |
| CRLF | -7.98% / -7.87% | +0.45% / +7.07% | -6.10% / +1.30% |
| Quoted meanings | +0.08% / +4.54% | +0.53% / -0.99% | -0.11% / +4.33% |
| One insertion per 10 phrases | -14.80% / -13.76% | +0.80% / -5.05% | -6.31% / -6.70% |
| Alternating in the last 1,000 | -14.83% / -10.28% | +0.44% / +3.79% | -9.04% / -4.38% |
| 3 phrases and 997 single words | -8.15% / -5.05% | -0.08% / -4.68% | -4.28% / -6.67% |

Preview and total p50 fell in all 12 rounds for both LF and CRLF. For CRLF, confirmation p95 rose from 0.1900 to 0.2035 ms and was slower in 9 of 12 rounds. The 7.07% increase exceeded both the 5% threshold and the 4.75% same-code variation, so we reverted the change. The confirmation code was unchanged. These timings alone cannot establish the cause.

### Check for updates

**Settings → Software updates** shows your installed version. Choose **Check for updates** to compare it with the latest public stable release on [GitHub](https://github.com/lyinet/glance/releases). Glance only checks on request. It sends no translation text, screenshots, or service settings. If your build is ahead, you can keep it. **View GitHub releases** opens your browser for manual download and installation.

Each check still contacts GitHub. If GitHub confirms the release is unchanged (`304`), Glance reuses the verified result from this session without downloading the release details again. A failed check shows an error, not the previous result.

### Search settings and restore defaults

In Settings, press <kbd>⌘F</kbd> and enter terms in English, Simplified Chinese or Traditional Chinese. Separate terms with spaces, for example `OCR Japanese`. Search matches built-in labels and aliases and keeps your edits. Press <kbd>Esc</kbd> to dismiss a preview, clear the search, then return to the main view.

Choose **Sync and reset → Reset preferences…** and review the old and new values. **Restore and save defaults** immediately saves the preferences listed in the sync section below and returns the interface to English. A search leaves the reset scope unchanged. Save or cancel pending preference edits first. Glance keeps your profiles, credentials, prompts, shortcuts, theme, startup settings, history and wordbook.

### Sync settings between Macs

1. In **Settings → Sync and reset**, choose **Export settings**. Glance writes the saved preferences to a new `Glance-settings-*.json` in Downloads with owner-only permissions (0600). Save pending edits first if you want to include them.
2. Move the file to the other Mac yourself. Choose **Import settings…**, review the changes and select **Apply changes** to save immediately. Cancel leaves settings unchanged. If a preference changed during preview, open the file again.

The file carries the interface language (English on first launch), translation target and style, ordered OCR languages, dictionary options, automatic word collection, copying, hiding and Subtitle Lens preferences. Open windows pick up the saved language and Lens appearance. Shortcuts, login, history limit, service profiles, credentials, prompts, HTTP policy, wordbook, history and offline packs stay local. Glance does not upload or poll for settings. Import accepts only version 1 Glance settings JSON up to 16 KiB. Wordbook backups use a separate format.

### Keep the window on top

The main window starts unpinned and hides when it loses focus by default. Click the pin or press **⌘P** to keep it above other windows when you switch apps. While the pinned window is visible, new lookups and captures leave it in place. You can still hide it with the close button or **Esc** from the main view.

Press **⌘P** again to unpin. To keep the window open behind other apps, turn off automatic hiding in Settings. This preference is saved and included in settings transfers. Pinning lasts until you quit. An unpinned window moves out of the way before you select a screenshot.

Run `./scripts/bench-window.sh` offline with a local Cargo cache of `parking_lot 0.12.5` and its dependencies. It compares the blur decision in four states and reports p50 / p95 of batch averages in nanoseconds, excluding native window operations, IPC and drawing.

Run `./scripts/bench-window.sh --pin` with Node.js to compare against local commit `85def5fe8f67`. Append `--reverse` to start with the working tree or `--self` to measure same-version variation. Pass `a1f74f0b10cf` to compare DIV list lookups, `7ea2894d05d4` to compare translation focus, `093227beb4b4` to compare alternating focus, `814dddbc3a33` to compare reads while waiting for confirmation, `e0a508443f0d` for modifier reads or `e8bf28028d4b` for the older two-read startup.

**⌘P** and **Ctrl+P** check focus on every press. Glance skips the tag read when the active source or translation region itself has focus. The source region changes when you look up a word or return to the sentence. Inputs, text areas and select controls keep the keystroke. Pressing again while awaiting confirmation sends no extra request.

We ran each order and the same-version comparison five times on CPU 2 with Linux x86_64 and Node.js v24.22.1. Each cell shows the medians of the five p50 / p95 values in microseconds. The first four rows use averages over batches of 16 key events. The last row measures individual presses. The last two rows include mock IPC.

| Action and focus | Default order, baseline → working tree | Reverse order, baseline → working tree |
|---|---:|---:|
| Hold **⌘P** in the source region | 0.104 / 0.126 → 0.090 / 0.104 | 0.107 / 0.123 → 0.089 / 0.100 |
| Press **⌘P** again in the source region while awaiting confirmation | 0.104 / 0.114 → 0.091 / 0.106 | 0.105 / 0.114 → 0.089 / 0.097 |
| Press **⌘P** in an input | 0.100 / 0.129 → 0.098 / 0.116 | 0.098 / 0.121 → 0.099 / 0.117 |
| Press **⌘P** with the page body focused | 1.027 / 6.891 → 1.025 / 6.584 | 1.024 / 3.719 → 1.002 / 7.289 |
| Press **⌘P** once in the source region | 1.031 / 3.665 → 1.001 / 3.726 | 1.032 / 2.474 → 0.982 / 2.353 |

With the source region focused, batch p50 fell in all ten comparisons for both held keys and presses during confirmation. The median paired reductions in default and reverse order were 12.6% and 15.9% for held keys, and 13.3% and 15.2% for presses during confirmation. Median absolute variation between identical versions was 1.1% and 0.0%, respectively. Individual keypress p50 fell 3.0% and 4.8%.

With the page body focused, batch p95 fell 4.5% in default order and rose 98.2% in reverse, with 22.2% variation between identical versions. Button update p50 after confirmation fell 13.2% in default order and rose 17.2% in reverse. The simulation excludes real IPC, native window changes and drawing.

When you return to the main window, Glance still checks screen recording access and refreshes the review count. It reuses highlights when the list of saved words is unchanged. Run `./scripts/bench-window.sh --focus` with local Git history, Node.js and cached Rust dependencies to compare focus refreshes on synthetic wordbooks. The benchmark reports p50 / p95 in microseconds separately for Rust queries with JSON encoding and for mock page handling. It excludes real permission checks, IPC and drawing.

### If translation fails

When Retry appears in the main window, click it or press <kbd>⌘↩</kbd> to try again with your current settings. If the text is unchanged, Retry keeps your scroll position in the source and preserves the lookup context or explanation mode. In the editor, the same shortcut submits your changes. Use Open Settings for configuration errors and split long text into smaller sections. If capture or clipboard access fails, follow the prompt to get new text. Glance won’t resend your previous source.

## Shortcuts

In **Settings → Shortcuts**, customize the global shortcuts for screen capture, clipboard translation and Subtitle Lens. Click **Record** and press a combination, or press Esc to cancel. You can also type `Alt+K`, `Cmd+Shift+9` or `F6`. **Clear** disables one action. **Restore defaults** fills in ⌘⇧1, ⌘⇧2 and ⌘⇧3. Click **Save** to apply changes on this Mac.

Glance flags duplicate assignments and conflicts with its window shortcuts as you edit. Save checks availability with macOS. If a combination is busy, change it or free it and retry. A failed save attempts to restore the previous bindings. At launch, unavailable shortcuts are skipped. All actions remain accessible from the menu bar.

<details>
<summary><strong>Open the full shortcut table</strong></summary>

| Action | Default shortcut |
|---|---|
| Capture translate / clipboard translate / Live Lens | <kbd>⌘⇧1</kbd> / <kbd>⌘⇧2</kbd> / <kbd>⌘⇧3</kbd> |
| Main / Lexicon / Echo / History views | <kbd>⌘1</kbd> / <kbd>⌘2</kbd> / <kbd>⌘3</kbd> / <kbd>⌘4</kbd> |
| Settings / Lexicon / Explain / Speak source | <kbd>⌘,</kbd> / <kbd>⌘B</kbd> / <kbd>⌘E</kbd> / <kbd>⌘S</kbd> |
| Read translation aloud | <kbd>⌘⇧S</kbd> |
| Recapture / pin / copy translation | <kbd>⌘R</kbd> / <kbd>⌘P</kbd> / <kbd>⌘C</kbd> |
| Submit an edit or retry when Retry is visible | <kbd>⌘↩</kbd> |
| Search in Lexicon or Settings | <kbd>⌘F</kbd> |
| Echo reveal / navigate / grade | <kbd>Space</kbd> / <kbd>←→</kbd> / <kbd>1–4</kbd> |
| Look up a source word | <kbd>Tab</kbd> into the text, <kbd>← →</kbd> to choose a word, <kbd>Enter</kbd> or Space to look it up, <kbd>Esc</kbd> to return to that word |
| Wordbook and history | Use <kbd>← →</kbd> to switch tabs, <kbd>↑ ↓</kbd> to move one entry and <kbd>Home</kbd> or <kbd>End</kbd> to reach the edges of the page. When the wordbook spans multiple pages, focus a word and hold <kbd>⌘</kbd> or <kbd>Ctrl</kbd> with <kbd>Home</kbd> or <kbd>End</kbd> to jump to the first or last match across all pages. Text selection and global shortcuts take priority. On a word or history entry, <kbd>Page Up</kbd> and <kbd>Page Down</kbd> move one screen. At the first or last word on a page, press again to cross to the adjacent page without wrapping. Expanded entries taller than the screen keep native scrolling. |
| Entry actions | <kbd>Enter</kbd> or Space to expand or collapse, <kbd>Tab</kbd> for tags, Delete, or Open translation |
| Live Lens monitor switching | <kbd>Tab</kbd> on multi-monitor setups |
| Layered escape | <kbd>Esc</kbd>: overlay → sentence → main view → hide |

</details>

## Project map

<details>
<summary><strong>Open the source map</strong></summary>

```text
src-tauri/src/
  main.rs       tray, hotkeys, windows, event pipeline, Tauri commands
  config.rs     schema, profiles, endpoint validation, Keychain accounts
  storage.rs    atomic persistence, schema detection/migration, backups
  cache.rs      LRU translation cache
  capture.rs    interactive capture, temp-file guard, clipboard
  ocr.rs        Apple Vision OCR through objc2-vision
  textproc.rs   OCR line joining, dictionary detection, edit distance
  translate.rs  streaming SSE, retry/cancel/timeout, error taxonomy
  lens.rs       Live Lens capture → OCR → dedupe → translate loop
  lexicon.rs    entries, SM-2 review, streaks, import/export
  history.rs    pinned/searchable translation history
  platform.rs   window placement, permissions, clipboard, frontmost app
  logging.rs    rotating logs, secret redaction, diagnostics
ui/             vanilla HTML/CSS/JS; no framework, no build step
tests/          Node tests for helpers and static security contracts
scripts/        verify.sh and package-check.sh quality gates
docs/           ARCHITECTURE.md · RELEASE.md · assets/
```

</details>

---

## Development

```bash
# Version sync, cargo check, clippy -D warnings, Rust tests, Node tests
./scripts/verify.sh

# Bundle build and audit: plist, icons, linkage, metadata, ad-hoc bundle signature
./scripts/package-check.sh --bundle
```

**Translations available offline**  For requests still eligible for translation, the main window checks 512 in-memory entries, then local history. After a restart, it can still display a saved result without contacting the service when the source, mode, resolved language, profile, endpoint, model, temperature, style, instructions and context match. Hits leave history unchanged. Older and imported records remain readable but are excluded from automatic reuse. Subtitle Lens uses memory only and matches the preceding lines too.

Switching target languages keeps your pinned translations intact. Saving a new translation replaces only unpinned entries for the same source text and mode.

Outside dictionary-only mode, a cache miss still calls the selected service. If the connection fails, the source stays visible so you can retry when connected. Blank, malformed or unconfirmed responses are excluded from both memory and history. Deleting, clearing or importing history resets the in-memory cache.

**Clipboard translation from history**　Run `./scripts/bench-translation.sh --clipboard`, `./scripts/bench-translation.sh --clipboard --reverse` and `./scripts/bench-translation.sh --clipboard --self` to compare against `a3435fd5d9e8`, reverse the order and check same-build noise. Each batch uses 32 distinct synthetic inputs. Each input except the short sentence is 4 KiB after trimming. History batches start with an empty memory cache. Memory batches use primed entries. The target is Simplified Chinese unless marked automatic.

**Round 14 kept the punctuation optimization.** Automatic target selection now recognizes the ideographic space, comma and full stop, plus U+FF01 through U+FF20, directly from UTF-8 bytes. It skips just the current character and leaves Han counting unchanged. The table shows 7 of 16 offline cases on Linux x86_64, CPU 2, rustc 1.99.1. Each of 13 rounds alternated the order over 2 warmup pairs and 21 timed pairs. Changes compare the medians of per-round batch-mean percentiles. Positive values mean slower. The last column gives the absolute difference between two copies of the candidate.

| Automatic target | p50 forward / reverse | p95 forward / reverse | Absolute same-build gap p50 / p95 |
|---|---:|---:|---:|
| History, punctuation every two characters | -28.1% / -23.1% | -37.1% / -24.3% | 6.7% / 7.4% |
| History, punctuation every character | -35.1% / -21.2% | -32.0% / -25.2% | 3.5% / 1.8% |
| History, 70% Han | -19.8% / -12.0% | -18.5% / -9.8% | 2.9% / 1.9% |
| History, repeated prose | -14.9% / -1.6% | -14.7% / -6.6% | 3.8% / 3.4% |
| History, continuous Han | +3.9% / -0.7% | -10.4% / -1.2% | 8.7% / 6.8% |
| Memory, continuous Han | +2.2% / -12.3% | +3.1% / -3.0% | 20.7% / 12.7% |
| History, alternating Han and English | -7.9% / +18.4% | -6.8% / +25.5% | 12.2% / 4.2% |

With punctuation every two characters, p50 fell in 12/13 forward rounds and 13/13 reverse rounds. With punctuation every character, it fell in all 13 rounds in both orders. For alternating Han and English, reverse p50 rose in 13/13 rounds and p95 in 12/13. Both fell in forward order. Continuous Han results also varied with order in both cache tiers.

**Round 13 reverted the punctuation change.** The candidate skipped an ideographic comma, ideographic full stop or fullwidth comma immediately after counting one or two Han characters. On Linux x86_64 with rustc 1.99.1 on CPU 2, we ran the original 11 cases and 5 interruption cases for 13 rounds each. Each round alternated the order across 2 warmup pairs and 21 timed pairs. These selected changes compare the medians of the per-round batch-mean percentiles. Positive values mean slower. The same-build column compares two copies of the candidate, A → B.

| Automatic target | p50 forward / reverse | p95 forward / reverse | Same build p50 / p95 |
|---|---:|---:|---:|
| History, punctuation every two Han characters | -41.2% / -42.8% | -38.4% / -40.7% | -6.0% / -8.6% |
| History, punctuation after each Han character | -48.9% / -38.5% | -45.7% / -39.6% | -21.4% / -24.1% |
| History, repeated sentence | -21.9% / -21.6% | -19.5% / -16.0% | -2.4% / -9.3% |
| History, continuous Han | +8.7% / +17.5% | +13.3% / +38.9% | -5.5% / -5.5% |
| Memory, continuous Han | +29.6% / +34.5% | +26.1% / +25.3% | -9.5% / -9.5% |
| History, alternating Han and English | +8.9% / +29.5% | -0.6% / +15.7% | -13.3% / -18.3% |

Punctuation after one or two characters got faster. Continuous Han slowed down in both orders for history and memory hits. A separate check counted slower memory hits for continuous Han in 13/13 rounds in each order, though the reverse increase of 11.4% fell below that check’s same-build difference of 12.2%. The size of the regression varied.

**Round 12 results**　The baseline was `73fd72d27a72`. The 11 default cases and 5 interruption cases ran separately.

Linux x86_64, rustc 1.99.1, CPU 2. Each of 12 serial rounds alternates which version runs first, with 2 warm-up pairs and 21 timed pairs. The table shows the median across rounds for each percentile (p50 / p95) of the batch means in ns per operation. Both orders show baseline → working tree.

| Case | Forward | Reverse | Same build A → B |
|---|---:|---:|---:|
| History, short sentence | 330.03/342.86 → 317.52/329.39 | 327.06/342.23 → 327.98/341.28 | 317.36/332.53 → 319.23/332.22 |
| History, English | 2105.50/2512.67 → 2101.12/2703.28 | 2078.44/2465.88 → 2070.59/2420.81 | 2069.98/2463.08 → 2092.83/2486.72 |
| History, padded English | 2301.42/2667.75 → 2305.17/2700.62 | 2327.23/2730.03 → 2328.97/2736.45 | 2311.12/2707.34 → 2325.83/2645.84 |
| History, Han | 2091.12/2510.17 → 2086.56/2462.92 | 2083.12/2407.52 → 2077.66/2391.25 | 2093.75/2426.61 → 2095.19/2418.31 |
| History, auto target, English | 2152.30/2489.83 → 2147.28/2457.73 | 2165.75/2498.75 → 2144.00/2486.08 | 2150.09/2471.36 → 2154.95/2456.97 |
| History, auto target, padded Han | 4337.14/4888.91 → 3414.50/3824.34 | 4532.89/4914.08 → 3347.38/3827.62 | 3253.00/3670.50 → 3787.70/4157.33 |
| History, auto target, 70% Han | 6164.09/6705.52 → 5902.91/6434.66 | 6137.03/6641.52 → 5920.75/6282.86 | 5860.83/6350.62 → 5825.92/6387.70 |
| History, auto target, Japanese with kana | 2120.36/2716.41 → 2130.39/2716.89 | 2117.53/2463.88 → 2090.80/2430.38 | 2104.41/2436.62 → 2106.75/2447.11 |
| Memory, English | 456.00/533.77 → 457.41/479.00 | 456.78/459.44 → 455.84/458.03 | 455.38/458.19 → 458.81/461.94 |
| Memory, Han | 465.86/535.34 → 465.86/481.03 | 466.97/469.30 → 467.09/471.47 | 470.70/477.75 → 474.00/479.16 |
| Memory, auto target, padded Han | 2488.27/3145.20 → 1753.25/2099.25 | 2828.16/3180.56 → 1659.20/2097.67 | 1516.97/1961.55 → 2105.36/2430.83 |

Automatic target selection counts up to three consecutive basic Han characters at a time. History hit p50 fell by 21.3% / 26.2% for Han (forward / reverse), with a 16.4% difference between sides of the same build. For mixed text with 70% Han, p50 fell by 4.2% / 3.5%. Han memory hit p50 fell by 29.5% / 41.3%, but the same-build difference reached 38.8%, leaving the size of that gain uncertain.

For padded English history hits, p50 rose by 0.2% / 0.1% and p95 by 1.2% / 0.2%. For unpadded English history hits, p95 rose by 7.6% forward and fell by 1.8% in reverse. Timing includes trimming, mode selection, length validation, character counting for logging, target resolution and both lookup tiers. It excludes OS clipboard access, events, vocabulary scans, disk, services and UI work.

Separate 4 KiB automatic-target history checks used the same timing method. Repeating a synthetic sentence reduced p50 by 12.6% / 11.3%. Punctuation after every two Han characters increased p50 by 11.2% / 11.9%, and punctuation after each character increased it by 5.6% / 4.5%. Repeating “一二三，” increased it by 0.8% / 5.9%. Alternating Han and English letters reduced p50 by 23.0% forward and increased it by 8.7% in reverse.

Run `./scripts/bench-translation.sh` with Bash and `rustc` to test both cache tiers offline. Pass a local Git revision, for example `./scripts/bench-translation.sh 7390d9efb2b6`, to alternate the reviewed round seven implementation and the working tree. The 1,000 synthetic records cover a 256-entry cycle, history hits promoted to memory and misses with all 512 slots occupied. The model switch tests alternate two existing configuration snapshots for the same short sentence and the same long text.

Sources under 128 bytes use eight sets of up to two candidates each. For 8 to 127 bytes, the selector mixes eight-byte blocks so edits inside a sentence can change its set. A one-byte filter rejects unrelated candidates before checking the full tag and source.

Short inputs cover one repeated sentence, cycles of 2, 3 or 8 sentences, a seeded shuffle and 8 two-character words. Eight equal-length sentences with identical ends run in order (`memory-short-same`), shuffled (`memory-same-rand`) and with a similar but absent sentence after every 8 hits (`memory-same-gap`). In `memory-short-127`, each of 8 Chinese texts is 127 bytes long and changes one character at a different position.

Each configuration and target language pair keeps up to 512 long-text candidates. The cache predicts the next slot. After two consecutive hits on the same passage it tries that passage first until a miss. When searching the index, it scans check bytes backwards in groups of eight and verifies each candidate in turn. Each check uses the source length and last eight bytes. If the first two equal-length candidates have the same check and all their differences in the first 64 KiB fit within eight bytes, the cache also samples that window. Two further byte samples help reject similar texts. A hit requires the full tag and source. After 16 failed comparisons the cache falls back to the regular lookup. A single miss leaves the full search available. Two consecutive long-text misses limit probing to the prediction until a hit.

On Linux x86_64, `TranslationCache` occupies 1,008 bytes. Each long passage uses 16 bytes plus one check byte. Once a list has at least 32 entries and distinct check bytes, it allocates 1,024 bytes to track the search range for each byte. Writes clear the lists and ranges but retain capacity. With both lists full and both range tables allocated, the total rises from 18,368 to 20,464 bytes, excluding allocator overhead and the 512-entry main cache.

The 4 KiB cases cover repeats, cycles of 2 to 64 passages, shuffles of 8, 16 and 32 passages, mixed lengths, and intermittent or consecutive misses. Each `inner` passage differs by one byte outside the fixed middle and suffix samples. The extended cases use a separate 1,000-row fixture to preserve the original history and miss workloads. After timing, the benchmark checks every translation, cache tier and miss.

**Round thirteen · Filling the translation cache from history**

History hits and completed translations in the main window now pass borrowed strings to the cache. On eviction, the cache compares the byte lengths of the old and new source and translation separately. It reuses each allocation whose length matches. An update to an existing key only writes the translation. Subtitles still transfer ownership of both strings.

Run `./scripts/bench-translation.sh --round13`, `./scripts/bench-translation.sh --round13 --reverse` and `./scripts/bench-translation.sh --round13 --self`. The default baseline is the round twelve follow-up `4c5a3b789782`. You can specify another revision. On Linux x86_64 with rustc 1.99.1 on CPU 2, the builds alternated going first. Each round included 2 warmup batches and 21 timed batches of 1,000 lookups. Each cell shows the medians of the 13 per-round p50 and p95 batch means in ns/op. Both orders show baseline → working tree. The last column compares working tree B with A.

`history` uses the original 1,000 rows. Each new replay cycles through 1,000 distinct keys in a 512-slot cache, so every lookup hits history. In `fixed`, sources and results are 32 and 131 bytes. In `var-src`, source lengths cycle through 29, 32 and 35 bytes. In `var-out`, result lengths cycle through 110, 131 and 152 bytes. In `var-both`, both lengths change. The benchmark checks the full result and hit tier outside the timed batches.

| Case | Forward | Reversed | Same build |
|---|---:|---:|---:|
| `memory` | 71.87 / 81.90 → 71.21 / 81.88 | 70.31 / 81.90 → 71.35 / 81.69 | -0.6% / -4.5% |
| `memory-switch` | 77.58 / 89.42 → 76.75 / 86.28 | 73.24 / 89.17 → 77.69 / 92.15 | +4.1% / +4.4% |
| `memory-4KiB` | 150.37 / 160.75 → 127.13 / 156.14 | 127.51 / 157.48 → 143.47 / 157.63 | -11.0% / -5.1% |
| `history` | 287.33 / 323.79 → 264.24 / 309.09 | 286.06 / 313.97 → 259.22 / 283.96 | +2.0% / +3.1% |
| `miss` | 90.64 / 100.01 → 91.76 / 101.44 | 118.78 / 132.09 → 118.10 / 130.49 | +1.2% / +0.8% |
| `miss-4KiB` | 1475.64 / 1579.70 → 1473.71 / 1563.56 | 1482.55 / 1586.66 → 1476.35 / 1594.66 | -0.6% / -0.8% |
| `history-fixed` | 257.89 / 321.05 → 236.19 / 259.19 | 253.02 / 276.20 → 220.37 / 242.63 | +3.1% / -1.2% |
| `history-var-src` | 245.65 / 269.89 → 237.03 / 272.88 | 247.78 / 279.16 → 229.26 / 261.24 | +2.5% / -0.5% |
| `history-var-out` | 253.25 / 290.46 → 236.97 / 259.67 | 253.95 / 279.58 → 237.07 / 254.49 | +1.8% / +3.0% |
| `history-var-both` | 251.05 / 259.73 → 240.29 / 247.74 | 250.21 / 273.40 → 234.82 / 265.25 | +2.1% / -1.3% |

Standard history p50 fell by 8.0% and 9.4%. Fixed-length history p50 fell by 8.4% and 12.9%. When only source lengths varied, forward p95 rose by 1.1%. Switching models raised p50 by 6.1% in reverse order. For 4 KiB memory hits, p50 fell by 15.5% going forward and rose by 12.5% in reverse. Even the same-build comparison differed by 11.0%. These offline results cannot predict end-to-end translation times or performance on macOS.

**Round twelve · Smaller translation cache slots**

Run `./scripts/bench-translation.sh --round12`, `./scripts/bench-translation.sh --round12 --reverse` and `./scripts/bench-translation.sh --round12 --self`. The default baseline is the round-eleven follow-up `a01a798f14ab`. Six cases extend the original 68. With 128-byte sources, random draws from 31, 32 and 33 passages straddle the threshold for indexing mixed check bytes. Pools of 32, 128 and 512 passages also include one equal-length miss after every eight hits.

On Linux x86_64 with rustc 1.99.1 pinned to CPU 2, each build ran two warm-up batches and 21 timed batches of 1,000 lookups per round. The builds took turns going first. Values are medians over 12 rounds of p50 / p95 batch means in ns/lookup. The reverse column lists the baseline first. The last column compares two builds of the working tree.

| Case | Baseline | Working tree | Reverse order | Same build change |
|---|---:|---:|---:|---:|
| `memory` | 76.67 / 89.99 | 70.16 / 82.92 | 83.71 / 93.40 → 70.89 / 83.90 | +1.2% / +3.1% |
| `memory-switch` | 81.52 / 90.03 | 76.50 / 86.84 | 84.14 / 93.01 → 73.77 / 82.61 | -3.9% / -4.2% |
| `memory-128B-rand31` | 91.47 / 103.57 | 95.03 / 107.98 | 92.23 / 103.48 → 92.98 / 103.72 | -0.2% / -0.5% |
| `memory-128B-rand32` | 89.34 / 100.30 | 89.87 / 100.49 | 90.32 / 105.14 → 88.85 / 102.44 | +0.2% / +0.0% |
| `memory-128B-rand33` | 89.31 / 101.90 | 89.94 / 105.97 | 90.28 / 100.55 → 89.11 / 98.82 | -0.2% / -0.6% |
| `memory-128B-gap32` | 96.36 / 106.36 | 99.12 / 109.02 | 95.31 / 104.55 → 94.62 / 104.68 | +1.0% / -1.1% |
| `memory-128B-gap128` | 101.31 / 112.86 | 105.05 / 117.26 | 100.76 / 127.15 → 101.09 / 118.27 | +1.5% / +0.8% |
| `memory-128B-gap512` | 116.36 / 129.65 | 119.14 / 130.91 | 117.62 / 146.49 → 115.91 / 132.13 | +1.2% / +5.0% |
| `memory-128B-rand512` | 111.19 / 133.71 | 111.87 / 137.20 | 110.51 / 122.70 → 108.77 / 127.49 | -0.9% / +0.6% |
| `memory-128B-512hot` | 90.95 / 105.03 | 87.11 / 99.72 | 92.47 / 102.86 → 87.12 / 98.62 | -3.4% / -2.8% |
| `memory-4KiB-rand512` | 360.92 / 408.90 | 365.31 / 393.79 | 355.52 / 384.72 → 357.49 / 396.64 | -0.4% / -0.4% |
| `memory-rand512-gap` | 555.65 / 644.15 | 561.86 / 623.78 | 578.38 / 713.10 → 572.51 / 686.54 | +0.6% / +2.1% |
| `memory-inner-4r` | 163.94 / 197.09 | 168.25 / 190.22 | 160.87 / 178.13 → 165.05 / 181.72 | +0.7% / -0.3% |
| `history` | 276.83 / 299.94 | 279.77 / 304.36 | 285.02 / 304.37 → 274.32 / 291.43 | +1.9% / +1.3% |

Repeated single-sentence hits took 8.5–15.3% less time at p50 and switching models took 6.2–12.3% less. With intermittent misses on 4 KiB passages (`memory-rand512-gap`), p95 fell by 3.2–3.7% and p50 changed direction. Random hits from 512 passages of 4 KiB took 0.6–1.2% longer at p50. Across 74 cases, p50 fell in both orders for 32, rose in both for 22, and was mixed or tied for 20. These offline lookups exclude translation and UI time.

Storing both strings as `Box<str>` reduced each slot from 72 to 56 bytes on this machine. The 512 slots took 28 KiB, down from 36 KiB, excluding text, indexes and allocator overhead. Shrinking strings with spare capacity may reallocate on insertion. A separate full-cache replacement test prepared two 128-byte strings per entry before timing. With no spare capacity, p50 fell from 57.25 to 54.00 ns per write. With 256 extra bytes per string, it rose from 58.29 to 136.35 ns.

**Round twelve follow-up · Reusing storage for short strings**

On eviction, the cache checks the source and translation independently. It copies the new text into the old allocation when both byte lengths match, the text is at most 256 bytes and the incoming string has at least 16 spare bytes. Otherwise it converts the incoming string to `Box<str>`. Updates replace only the translation. Each slot still occupies 56 bytes.

Run `./scripts/bench-cache.sh --round12`, `./scripts/bench-cache.sh --round12 --reverse` and `./scripts/bench-cache.sh --round12 --self` in order. The default baseline is the original round twelve revision `dd52891a7851`. On Linux x86_64 with rustc 1.99.1 pinned to CPU 2, each round warms up for two batches and times 21 batches of 1,024 writes in alternating order with all 512 slots occupied. Input preparation and verification run outside the timer. The table reports the median of 12 rounds of batch-average p50 / p95 in ns per write. Both orders show baseline → working tree.

Both strings default to 128 bytes. Each has zero spare bytes for `exact`, 8 for `tight`, 16 for `min` and 256 for `spare`. Only the translation has 256 spare bytes for `value`. The `resize` case alternates between 127 and 128 bytes. Suffixes 32, 256 and 4KiB give the length of each string.

| Write case | Forward | Reverse | Same-build change |
|---|---:|---:|---:|
| `evict-exact` | 60.16 / 73.26 → 58.66 / 72.30 | 58.15 / 74.50 → 61.82 / 72.26 | -4.8% / -3.3% |
| `evict-spare` | 147.05 / 177.32 → 79.41 / 96.45 | 145.67 / 159.91 → 87.78 / 98.56 | +0.1% / +5.1% |
| `evict-tight` | 68.00 / 77.61 → 69.54 / 79.36 | 68.31 / 80.23 → 69.72 / 80.45 | -0.0% / +0.6% |
| `evict-min` | 83.49 / 96.38 → 75.16 / 88.52 | 84.34 / 96.02 → 75.83 / 86.95 | +0.0% / +1.4% |
| `evict-value` | 93.96 / 106.17 → 78.04 / 89.42 | 94.92 / 107.82 → 78.06 / 92.18 | -0.6% / +0.2% |
| `update-exact` | 67.45 / 80.00 → 68.24 / 78.59 | 67.11 / 81.71 → 67.70 / 76.47 | -1.4% / +0.6% |
| `update-spare` | 113.86 / 134.52 → 84.88 / 108.54 | 113.41 / 122.91 → 84.48 / 99.06 | +0.1% / +1.5% |
| `resize-spare` | 125.55 / 142.71 → 121.61 / 138.64 | 126.66 / 156.42 → 122.08 / 167.88 | -0.5% / -0.4% |
| `evict-spare-32` | 118.53 / 134.19 → 72.91 / 84.95 | 104.76 / 115.76 → 73.61 / 89.60 | +0.1% / -1.2% |
| `evict-spare-256` | 161.35 / 207.37 → 101.46 / 121.24 | 163.58 / 180.92 → 111.74 / 127.61 | +1.0% / -0.5% |
| `evict-spare-4KiB` | 333.99 / 476.57 → 267.96 / 428.96 | 399.81 / 538.16 → 277.53 / 446.01 | +3.2% / -7.9% |

With 256 spare bytes per 128-byte string, p50 fell 39.7–46.0% for evictions and 25.5% for updates. Evictions with 8 spare bytes slowed by 2.1–2.3% and updates without spare capacity slowed by 0.9–1.2%. Evictions without spare capacity moved in opposite directions. The 4 KiB case bypasses reuse, so its timing change cannot be attributed to reuse.

Check lookups with `./scripts/bench-translation.sh --round12 dd52891a7851`, `./scripts/bench-translation.sh --round12 --reverse dd52891a7851` and `./scripts/bench-translation.sh --round12 --self`. Across 74 cases, p50 fell in both orders for 4 cases and rose for 20. The remaining 50 were mixed or tied. History hits slowed by 1.9–2.2% and random hits across 512 passages of 4 KiB slowed by 1.5–1.9%. These synthetic offline tests cannot establish a speedup for live captions or the application overall.

**Round eleven follow-up · Bounding reverse searches for long passages**

Run `./scripts/bench-translation.sh --round11 c203ec5977a7`, `./scripts/bench-translation.sh --round11 --reverse c203ec5977a7` and `./scripts/bench-translation.sh --round11 --self`.

The baseline is the first round-eleven implementation. On Linux x86_64 with rustc 1.99.1 on CPU 2, the builds alternated going first. Each round used two warm-up batches and 21 timed batches of 1,000 lookups per build. Values are medians of 11 rounds of batch-mean percentiles in ns/lookup. The reverse column lists the baseline first. The last column compares two builds of the working tree.

| Case | Baseline p50 / p95 | Working tree p50 / p95 | Reverse p50 | Same build p50 change |
|---|---:|---:|---:|---:|
| `memory-128B-rand64` | 114.27 / 138.43 | 104.17 / 132.16 | 115.89 → 109.28 | -1.7% |
| `memory-128B-rand128` | 123.94 / 153.63 | 116.39 / 149.38 | 122.48 → 118.31 | -1.4% |
| `memory-128B-rand256` | 144.40 / 278.66 | 130.30 / 190.54 | 189.46 → 170.15 | 0.0% |
| `memory-128B-rand512` | 153.59 / 184.18 | 136.53 / 167.89 | 159.74 → 137.92 | -2.4% |
| `memory-len-rand256` | 155.82 / 249.88 | 135.22 / 203.44 | 146.56 → 126.12 | -2.8% |
| `memory-4KiB-rand128` | 415.88 / 470.10 | 405.76 / 499.22 | 430.73 → 419.68 | -1.2% |
| `memory-4KiB-rand512` | 429.45 / 490.91 | 410.41 / 498.32 | 466.67 → 440.54 | -2.2% |
| `memory-inner-56r` | 264.82 / 305.21 | 261.87 / 306.08 | 278.26 → 272.20 | -4.8% |
| `memory-switch` | 83.88 / 98.18 | 84.01 / 100.09 | 86.42 → 84.60 | -2.5% |
| `memory-4KiB-128` | 259.18 / 282.43 | 265.40 / 281.12 | 281.78 → 283.76 | -3.8% |
| `memory-inner-56end` | 180.51 / 235.79 | 185.78 / 227.89 | 176.56 → 178.89 | -0.6% |
| `memory-rand512-gap` | 641.57 / 769.63 | 631.97 / 826.86 | 653.47 → 634.16 | -2.9% |

For random draws from 512 passages of 128 bytes, p50 fell by 11.1–13.7% and p95 by 5.0–8.8% across both orders. With 128 passages of 4 KiB, p50 fell by 2.4–2.6%, while forward p95 rose by 6.2%. The p50 changes for 56 shuffled passages were smaller than the same-build difference. Model switching changed direction. Across 68 cases, p50 fell in both orders for 26, rose in both for 11, and was mixed or tied for 31. The `memory-rand512-gap` case had higher p95 in both orders. These synthetic in-memory lookups exclude translation and UI time.

**Original round eleven · Repeated and shuffled lookups**

Run `./scripts/bench-translation.sh --round11`, `./scripts/bench-translation.sh --round11 --reverse` and `./scripts/bench-translation.sh --round11 --self`. The baseline is round ten (`9215730a0c62`). Append a local revision to either of the first two commands to change it. The 68 cases include 59 earlier controls. Each batch in the repeat cases cycles through the pool once and then repeats its first (`hot`), middle (`mid`) or last (`end`) passage for the remaining lookups.

On Linux x86_64 with rustc 1.99.1 and CPU 2, the two builds alternated the first run. Each round used two warm-up batches and 21 timed batches of 1,000 lookups per build. Values are medians of 11 rounds of batch-mean percentiles in ns/lookup. The reverse column lists the baseline first. The last column compares two builds of the working tree.

| Case | Baseline p50 / p95 | Working tree p50 / p95 | Reverse p50 | Same build p50 change |
|---|---:|---:|---:|---:|
| `memory-inner-16r` | 203.63 / 248.93 | 201.18 / 316.07 | 197.40 → 197.98 | +0.5% |
| `memory-inner-16hot` | 163.27 / 179.10 | 150.85 / 164.44 | 168.25 → 151.80 | -4.4% |
| `memory-inner-17hot` | 149.28 / 170.77 | 133.78 / 154.04 | 176.17 → 158.55 | +4.5% |
| `memory-inner-56r` | 234.95 / 261.08 | 239.17 / 264.05 | 346.25 → 351.32 | +0.8% |
| `memory-inner-56hot` | 141.31 / 158.82 | 135.77 / 158.24 | 144.96 → 137.27 | +1.4% |
| `memory-inner-56mid` | 140.63 / 154.88 | 134.95 / 145.74 | 143.81 → 137.14 | +0.1% |
| `memory-inner-56end` | 146.74 / 171.61 | 159.46 / 184.95 | 161.22 → 139.40 | +14.1% |
| `memory-tail-32hot` | 156.45 / 168.48 | 135.70 / 146.45 | 148.32 → 157.92 | -7.8% |
| `memory-4KiB-rand128` | 327.34 / 388.56 | 351.82 / 386.04 | 339.89 → 352.02 | +0.7% |
| `memory-4KiB-rand512` | 441.84 / 502.84 | 377.13 / 422.26 | 431.12 → 368.17 | +1.9% |
| `memory-rand512-gap` | 633.97 / 853.53 | 570.13 / 630.88 | 627.39 → 565.64 | +0.1% |
| `memory-128B-rand64` | 116.40 / 129.32 | 99.05 / 110.30 | 121.18 → 93.99 | +5.6% |
| `memory-128B-rand128` | 135.67 / 160.98 | 104.28 / 118.97 | 136.63 → 100.97 | +4.0% |
| `memory-128B-rand256` | 177.56 / 227.06 | 120.07 / 138.32 | 181.22 → 116.31 | +4.6% |
| `memory-128B-rand512` | 210.28 / 250.68 | 134.33 / 158.53 | 217.99 → 129.36 | +2.9% |
| `memory-128B-512hot` | 93.65 / 106.82 | 94.16 / 104.42 | 93.28 → 93.16 | +1.9% |
| `memory-switch` | 78.80 / 99.05 | 84.25 / 93.06 | 82.68 → 91.59 | +5.7% |

For random draws from 512 passages, p50 fell in all 11 rounds in both orders, by 14.6% at 4 KiB and 36.1–40.7% at 128 bytes across the two runs. Repeating the first of 56 passages improved p50 by 3.9–5.3%. Shuffling those 56 slowed it by 1.5–1.8%. The 128-passage 4 KiB case and model switching also slowed in both orders. The last-passage repeat changed direction, with a 14.1% difference between identical builds. These figures cover synthetic in-memory lookups only.

**Follow-up on 17 or more passages**

After a prediction misses, a set of more than 16 passages with no shared window and a single check byte value can compare that byte once before scanning the hints. A likely repeat keeps the previous hit first. Once check bytes differ, the index stays active until the table is cleared. The limit remains 16 slot comparisons including the prediction.

Run `./scripts/bench-translation.sh --round10 5e4df534bd8d`, `./scripts/bench-translation.sh --round10 --reverse 5e4df534bd8d` and `./scripts/bench-translation.sh --round10 --self` for 59 offline cases. These ten-round medians use the same single-core, batch-mean method as the earlier run below. Times are ns per lookup. The reverse column puts the baseline first. The last column compares two builds of the working tree.

| Case | Baseline p50 / p95 | Working tree p50 / p95 | Reverse p50 | Same build p50 change |
|---|---:|---:|---:|---:|
| `memory-inner-16r` | 198.72 / 220.72 | 200.48 / 220.51 | 209.52 → 223.95 | -1.1% |
| `memory-inner-17r` | 221.94 / 260.64 | 209.16 / 239.03 | 315.10 → 300.44 | -0.2% |
| `memory-inner-32r` | 243.97 / 300.91 | 228.04 / 273.63 | 239.50 → 218.98 | +0.9% |
| `memory-inner-56r` | 264.96 / 305.63 | 229.19 / 274.30 | 253.72 → 231.03 | -1.4% |
| `memory-inner-32gap` | 388.99 / 437.21 | 369.60 / 419.96 | 398.65 → 378.94 | +0.2% |
| `memory-inner-56hot` | 138.37 / 168.20 | 141.56 / 169.03 | 136.94 → 141.93 | +1.0% |
| `memory-tail-17r` | 212.87 / 247.74 | 212.19 / 239.09 | 213.10 → 215.34 | +0.1% |
| `memory-tail-32r` | 230.54 / 251.96 | 228.68 / 268.35 | 228.23 → 233.65 | -3.6% |
| `memory-mixed-32r` | 231.80 / 272.51 | 232.20 / 267.99 | 241.29 → 239.70 | -2.8% |
| `memory-4KiB-rand512` | 459.66 / 503.50 | 483.13 / 555.05 | 470.67 → 486.06 | -4.0% |

For shuffled 4 KiB passages with body edits, p50 fell in all ten rounds in both orders at 17, 32 and 56 passages. At 32 passages with one miss per eight hits it fell 4.9–5.0%. In `56hot`, each batch visits 56 passages in order and then repeats the first 944 times. Its p50 rose 2.3–3.6%. The 16- and 512-passage controls also slowed. Suffix and mixed edits showed no consistent gain.

**Ten rounds of shuffled long-text lookups**

For 2–16 long passages without a shared sampling window, a failed prediction now leads to one backward pass through the hints. The prediction counts only once toward the limit of 16 slot checks. A hit still requires the slot tag and the full source to match.

Run `./scripts/bench-translation.sh --round10` against `0dac8be8da0a`, `./scripts/bench-translation.sh --round10 --reverse` to swap the compiled versions and `./scripts/bench-translation.sh --round10 --self` to measure variation within the working tree. Either comparison accepts a local revision. The forward repeat used `./scripts/bench-translation.sh --round10 bdb235b73f74` with identical lookup sources.

The table shows selected results from 52 offline cases on one Linux x86_64 core with rustc 1.99.1. Each round resets both caches, warms up for two batches and times 21 batches of 1,000 queries, alternating which version goes first. Values are ns per lookup. For each batch-mean percentile, p50 and p95, the table averages the fifth and sixth sorted results across ten rounds. The reversed and repeat columns show baseline → working tree. The last column gives the p50 change between two builds of the working tree.

| Case | Baseline p50 / p95 | Working tree p50 / p95 | Faster rounds p50 / p95 | Reversed p50 | Repeat p50 | Same-version p50 change |
|---|---:|---:|---:|---:|---:|---:|
| `memory-inner-4r` | 162.81 / 200.76 | 160.92 / 190.41 | 6/6 | 162.81 → 153.93 | 161.23 → 165.69 | +0.8% |
| `memory-inner-rand` | 190.32 / 211.68 | 178.94 / 198.54 | 10/10 | 187.72 → 176.53 | 189.52 → 175.00 | +0.2% |
| `memory-4KiB-random` | 216.38 / 237.81 | 194.07 / 214.68 | 10/10 | 213.86 → 194.55 | 224.31 → 197.56 | +0.8% |
| `memory-inner-16r` | 215.29 / 253.36 | 197.61 / 228.86 | 10/9 | 213.08 → 196.78 | 215.28 → 196.20 | +0.4% |
| `memory-inner-17r` | 217.64 / 241.69 | 216.25 / 245.15 | 7/5 | 222.86 → 240.28 | 222.02 → 219.37 | -0.3% |
| `memory-inner-16gap` | 377.96 / 424.29 | 355.37 / 404.15 | 9/7 | 368.29 → 351.54 | 368.91 → 350.50 | +0.6% |
| `memory-tail-8r` | 188.37 / 259.15 | 176.42 / 237.25 | 8/6 | 184.77 → 180.40 | 187.23 → 175.10 | +1.5% |
| `memory-tail-16r` | 209.59 / 282.87 | 202.88 / 266.92 | 8/5 | 204.76 → 203.41 | 210.40 → 205.76 | +0.6% |
| `memory-clash-16r` | 215.50 / 287.91 | 211.93 / 271.21 | 7/7 | 210.05 → 209.35 | 214.09 → 213.29 | +0.5% |
| `memory` | 76.86 / 86.71 | 81.65 / 91.95 | 0/2 | 78.01 → 78.57 | 76.48 → 78.80 | +29.0% |
| `memory-4KiB-rand512` | 454.69 / 564.78 | 462.82 / 629.44 | 5/4 | 438.60 → 436.23 | 694.55 → 629.88 | -0.1% |
| `history` | 289.21 / 389.31 | 288.45 / 373.89 | 4/6 | 284.32 → 276.98 | 286.50 → 288.41 | +5.6% |
| `miss-4KiB` | 1480.60 / 1600.72 | 1482.82 / 1575.70 | 4/4 | 1481.14 → 1477.37 | 1484.98 → 1476.98 | +0.0% |

Across three comparisons, p50 fell 6.0–7.7% for eight passages with body edits, 7.6–8.9% for 16 with body edits and 9.0–11.9% for 16 with body or suffix edits. With one miss after every eight hits in the 16-passage body case, p50 fell 4.5–6.0%. Same-version p50 differences for the first nine rows ranged from −0.3% to +1.5%. Results for 17 passages varied by run. Repeated short queries took 0.7–6.2% longer, but even the same-version comparison differed by 29.0% for that case. These timings cover in-memory lookups only, excluding translation services and UI latency.

**Nine-round review of long-text lookups**

Run `./scripts/bench-translation.sh --round9 2993fe82e285` to compare with the original 512-candidate implementation. Use `./scripts/bench-translation.sh --round9 --reverse 2993fe82e285` to swap the compiled versions. The two new gap cases insert a miss after every eight hits in the random and near-duplicate traces. Each batch has 889 hits and 111 misses. The fixed random trace draws 448 distinct passages from the pool of 512 before gaps are added.

The table shows median p50 / p95 batch means in ns per lookup across nine paired rounds on one Linux x86_64 core. Each round starts with fresh caches and two warmup batches, then times 21 batches of 1,000 lookups. The last column puts the original version first even in the reversed run.

| Case | Original | Revised | Faster rounds p50 / p95 | Reversed p50 |
|---|---:|---:|---:|---:|
| `memory-4KiB-rand128` | 349.50 / 426.32 | 340.05 / 399.50 | 7 / 7 | 367.61 → 328.73 |
| `memory-4KiB-rand512` | 561.42 / 874.71 | 476.39 / 683.86 | 9 / 9 | 609.09 → 440.29 |
| `memory-clash128` | 807.51 / 953.19 | 470.70 / 530.65 | 9 / 9 | 604.91 → 307.24 |
| `memory-rand512-gap` | 871.86 / 1218.82 | 685.79 / 1100.59 | 9 / 7 | 818.10 → 636.68 |
| `memory-clash-gap` | 845.06 / 1116.70 | 473.58 / 560.54 | 9 / 9 | 831.86 → 467.66 |
| `memory-128B-rand512` | 315.20 / 343.06 | 214.81 / 241.12 | 9 / 9 | 317.37 → 216.54 |
| `memory-len-rand256` | 240.61 / 264.19 | 177.98 / 216.25 | 9 / 9 | 242.17 → 177.25 |
| `memory-4KiB-512` | 276.25 / 326.10 | 278.56 / 343.21 | 3 / 6 | 264.23 → 265.21 |
| `memory-inner-rand` | 178.75 / 203.53 | 184.96 / 207.66 | 0 / 4 | 177.65 → 184.23 |
| `memory-4KiB-random` | 211.34 / 237.69 | 216.99 / 242.69 | 0 / 2 | 212.86 → 217.56 |
| `memory-short-127` | 83.20 / 111.10 | 82.73 / 95.46 | 8 / 5 | 84.34 → 85.75 |
| `history` | 283.38 / 330.05 | 284.75 / 331.08 | 3 / 1 | 280.16 → 279.92 |
| `miss-4KiB` | 1483.27 / 1547.84 | 1483.59 / 1541.94 | 5 / 5 | 1473.76 → 1471.78 |

For random draws from 512 passages and for the 128 near-duplicates, p50 fell in all nine forward rounds. The original version never ran faster at p50 in the reversed rounds. Across the two runs, p50 fell by 15.1–27.7% and 41.7–49.2%, respectively. Shuffling eight or 16 passages took 2.2–3.7% longer at p50. Short texts, history hits and consecutive misses showed no consistent gain. These measurements exclude network and translation service time.

**Earlier nine-round comparison with 64 candidates**

Run `./scripts/bench-translation.sh --round9` to compare with `9ad4b0e814f1`. Append a compatible local revision to change the baseline or use `./scripts/bench-translation.sh --round9 --self` to compare two builds of the working tree. The 45 cases include 256- and 512-passage cycles, seeded random draws with replacement from pools of 128 or 512 passages, and 128 near-duplicates with a common middle and suffix (`clash128`). A separate fixture covers 128-byte texts and lengths from 128 to 383 bytes.

The table shows median p50 / p95 in ns per lookup across nine paired rounds on one Linux x86_64 core. Each round resets both caches and takes the percentiles of 21 batch means after two warmups, with 1,000 lookups per batch. The first version alternates by batch and round. The last column counts rounds with lower times before rounding.

| Case | 64 candidates | 512 candidates | Faster rounds p50 / p95 |
|---|---:|---:|---:|
| `memory-4KiB-64` | 212.53 / 283.04 | 205.72 / 238.44 | 8 / 7 |
| `memory-4KiB-65` | 280.52 / 296.75 | 200.30 / 237.30 | 9 / 8 |
| `memory-4KiB-128` | 1691.15 / 1999.07 | 243.01 / 289.49 | 9 / 9 |
| `memory-4KiB-rand128` | 1383.68 / 1503.02 | 350.42 / 404.75 | 9 / 9 |
| `memory-4KiB-256` | 2074.43 / 2163.81 | 267.86 / 297.14 | 9 / 9 |
| `memory-4KiB-512` | 2287.99 / 2477.07 | 300.62 / 355.02 | 9 / 9 |
| `memory-4KiB-rand512` | 2138.85 / 2970.26 | 526.96 / 731.74 | 9 / 9 |
| `memory-clash128` | 1559.45 / 1767.33 | 621.21 / 719.19 | 9 / 9 |
| `memory-128B` | 323.34 / 359.91 | 92.82 / 105.19 | 9 / 9 |
| `memory-128B-rand512` | 498.66 / 563.23 | 245.77 / 299.47 | 9 / 8 |
| `memory-len-rand256` | 635.44 / 713.90 | 211.36 / 253.45 | 9 / 8 |
| `memory-short-127` | 83.66 / 101.31 | 83.96 / 96.88 | 3 / 6 |
| `history` | 291.00 / 352.78 | 293.73 / 356.34 | 4 / 5 |
| `miss-4KiB` | 1522.51 / 1780.29 | 1566.11 / 2005.87 | 2 / 2 |

Cycling through 512 passages was 7.61× faster at p50. With the versions swapped, the same case took 277.88 ns versus 2,230.15 ns. The 4 KiB miss p95 rose in the main run and fell in the swapped run. Short texts, history hits and misses showed no consistent gain. These offline timings exclude network and translation service latency.

**Earlier comparison of 32 and 64 candidates**

Run `./scripts/bench-translation.sh --round8` for eight paired rounds against the 32-candidate version (`c30da7a71699`). Append a compatible local revision to change the baseline or use `./scripts/bench-translation.sh --round8 --self` to compare two copies of the working tree. This mode adds 64 passages in random order and cycles of 65 and 128 passages.

The table shows median p50 / p95 across eight rounds on one Linux x86_64 core, in ns per lookup. Each round starts with empty memory caches and alternates the version timed first across batches. The starting version changes each round. The last column counts rounds with lower times before rounding.

| Case | 32 candidates | 64 candidates | Faster rounds p50 / p95 |
|---|---:|---:|---:|
| `memory-4KiB-32` | 194.76 / 282.61 | 194.92 / 270.26 | 4 / 3 |
| `memory-4KiB-33` | 314.45 / 363.74 | 193.78 / 257.98 | 8 / 8 |
| `memory-4KiB-64` | 1456.63 / 1603.23 | 199.92 / 240.45 | 8 / 8 |
| `memory-inner-64` | 1573.10 / 1671.04 | 184.64 / 206.94 | 8 / 8 |
| `memory-4KiB-rand64` | 1167.02 / 1243.27 | 308.98 / 341.78 | 8 / 8 |
| `memory-4KiB-65` | 1490.58 / 1553.55 | 274.55 / 306.56 | 8 / 8 |
| `memory-4KiB-128` | 1974.48 / 2144.35 | 1695.66 / 1936.90 | 8 / 6 |
| `memory-4KiB-pair` | 144.50 / 155.14 | 143.47 / 161.50 | 5 / 4 |
| `memory-short-127` | 84.40 / 95.44 | 86.58 / 98.42 | 0 / 3 |
| `history` | 283.15 / 348.51 | 289.90 / 360.06 | 1 / 4 |
| `miss-4KiB` | 1492.13 / 1608.26 | 1493.62 / 1665.52 | 4 / 2 |

Cycling through 64 passages was 7.29× faster at p50. With the versions swapped it took 197.03 ns versus 1,441.12 ns. The 127-byte case changed direction when swapped. History hits and long misses showed no consistent improvement.

**Earlier comparison of 16 and 32 candidates**

The table shows the median p50 and p95 in ns per lookup across 8 sequential runs pinned to one Linux x86_64 core. For the first 8 cases, p50 fell in all 8 runs. The same held for p95 except for `memory-inner-rand`, where it fell in 7 runs.

| Case | Round 7 review p50 / p95 | Round 8 p50 / p95 |
|---|---:|---:|
| `memory-inner-rand` | 318.05 / 332.30 | 178.75 / 205.05 |
| `memory-4KiB-random` | 309.65 / 335.75 | 222.80 / 237.40 |
| `memory-4KiB-17` | 438.15 / 458.45 | 176.25 / 205.80 |
| `memory-4KiB-32` | 1362.20 / 1566.55 | 191.40 / 253.30 |
| `memory-4KiB-rand32` | 1038.35 / 1073.95 | 252.20 / 285.20 |
| `memory-4KiB-33` | 1574.85 / 1641.10 | 312.35 / 338.05 |
| `memory-4KiB-64` | 1669.60 / 1919.50 | 1448.15 / 1492.80 |
| `memory-inner-64` | 2331.20 / 2457.30 | 1588.95 / 1682.30 |
| `memory-4KiB-pair` | 130.45 / 157.20 | 152.50 / 204.45 |
| `memory-pair` | 77.70 / 88.85 | 82.95 / 98.85 |
| `memory-256` | 119.90 / 136.65 | 120.95 / 140.15 |
| `history` | 281.30 / 310.50 | 285.55 / 318.00 |

Alternating two 4 KiB texts was sensitive to benchmark order. Swapping the versions brought p50 to 148.40 ns for round 7 and 133.40 ns for round 8. Across 4 runs per version in separate binaries, p50 was 140.65 and 143.05 ns respectively. Short texts and history hits showed no consistent speedup.

Each case uses two warm-up batches and 21 timed batches of 1,000 lookups. The reported p50 and p95 are percentiles of batch means in ns per lookup. Timing includes computing or reusing request tags. Rebuilding the history index with reused capacity is measured separately in µs. Configuration creation, disk, network, OCR, IPC and rendering are excluded.

Run `./scripts/bench-translation.sh --write` for a short write benchmark with 200 and 1,000 synthetic records. It measures index rebuilds and one complete history write. The default baseline is `9930b74d8774`, just before round four. Pass a local revision after `--write` to change it. Each version uses its own history index and both use the working tree's atomic writer. The two paths alternate for 2 warm-up pairs and 21 measured pairs. Serialization, syncing and atomic replacement are included, then the file is reloaded and checked. This short benchmark does not represent whole-system performance.

Run `./scripts/bench-translation.sh --offline` with Bash, Git and Node.js. The default baseline is local commit `8a1667aa9a94` from the start of round twelve. Append a compatible revision, use `--reverse [REV]` to swap page creation, timing and output order, or use `--self` to compare independent working-tree pages. In a simulated main window, the first 32 cases time one completion or failure, counting only the second error in a pair. The last 13 time synchronous handling of new input after a failure. Setup, word clicks, retries, native lookups, IPC, network access and painting are outside the timer.

Round twelve changes how the main window handles the same passage after a failed word lookup. It reuses the hidden word buttons even when the Tab stop has moved. Resubmitting resets the stop to the first word and scrolls to the top. Going back still restores the previous position. We ran 12 serial rounds per order on CPU 2 with Linux x86_64 and Node.js 24.22.1. Each case alternates order for 21 warm-up pairs and 101 timed pairs. Samples average English, Simplified Chinese and Traditional Chinese. The table takes the median of each percentile across rounds and aligns both orders as baseline → working tree.

| After a lookup miss | Forward p50/p95 (µs) | Reversed p50/p95 (µs) | p50 ratio (forward, reversed, self) |
|---|---:|---:|---:|
| Tab on last word, 16 words | 94.3600/236.8470 → 9.8345/20.1720 | 95.4850/262.4790 → 9.9450/22.6720 | 9.59× / 9.60× / 1.02× |
| Tab on last word, 4 words | 31.1550/71.3740 → 8.2925/17.6045 | 31.3905/79.2340 → 8.4125/16.7820 | 3.76× / 3.73× / 1.02× |
| Tab on first word, 16 words | 8.8435/18.6070 → 8.9650/18.8785 | 8.6815/20.7680 → 9.1190/20.3085 | 0.99× / 0.95× / 1.01× |
| Tab on first word, 4 words | 8.2045/16.2830 → 8.2940/17.4945 | 8.0120/15.3010 → 8.4745/16.3415 | 0.99× / 0.95× / 1.03× |
| Replace the last of 16 words | 98.4375/237.7800 → 99.0205/239.6900 | 96.6300/251.2740 → 97.8870/267.2200 | 0.99× / 0.99× / 1.01× |

We kept the change. Both last-word cases reduced p50 and p95 in all 12 rounds in both orders. Of 45 cases, 4 had higher p50 and 12 had higher p95 in both orders. With the stop on the first word, p50 for 4 and 16 words rose 1.09% and 1.37% forward, and 5.77% and 5.04% reversed. The p95 for `unavailable` rose 12.13% and 14.75%, with a median absolute difference of 15.61% between same-version pages. The largest p95 increases were 36.16% for `history-utf8` forward and 27.84% for `retry-interrupted` reversed. These timings cover simulated events only.

Round eleven used baseline `3cc2c63e0f93`.

Round eleven added four cases. After a word lookup misses, resubmitting the original passage can reuse its word buttons. We ran 11 serial rounds on CPU 2 with Linux x86_64 and Node.js 24.22.1. Each case alternates order for 21 warm-up pairs and 101 timed pairs. Each sample averages English, Simplified Chinese and Traditional Chinese. The table shows the median of each percentile across rounds, with both directions ordered baseline → working tree.

| After a lookup miss | Forward p50/p95 (µs) | Reversed p50/p95 (µs) | p50 ratio (forward, reversed, self) |
|---|---:|---:|---:|
| Resubmit the same 4 words | 25.896/67.538 → 6.780/13.297 | 24.543/58.845 → 6.827/14.018 | 3.82× / 3.59× / 1.02× |
| Resubmit the same 16 words | 74.959/187.611 → 7.264/16.011 | 74.525/230.823 → 7.224/14.438 | 10.32× / 10.32× / 1.01× |
| Change the last of 16 words | 76.555/239.172 → 75.910/231.994 | 76.781/233.382 → 75.563/192.535 | 1.01× / 1.02× / 0.99× |
| 16 words, tab stop moved to the last word | 73.981/169.561 → 74.538/173.513 | 73.340/153.253 → 74.398/183.588 | 0.99× / 0.99× / 1.01× |

For both reuse cases, p50 and p95 fell in all 11 rounds in both directions. Moving the tab stop still requires rebuilding the buttons. In that case p50 rose 0.8% and 1.4% in forward and reversed runs, and p95 rose 2.3% and 19.8%. The same-version p95 rose 4.1%. Across all 44 cases, five showed higher p50 and eight showed higher p95 in both directions. Dictionary hits were among them, with p95 up 13.7% and 41.4%. These figures cover simulated events only.

The following 40 results are from round ten, with baseline `a0cff1ce5354`.

Ten serial rounds ran on CPU 2 with Linux x86_64 and Node.js 24.22.1. Each case alternates order for 21 warm-up pairs and 101 timed pairs. Each sample averages English, Simplified Chinese and Traditional Chinese. The table shows the forward medians of ten p50 and p95 values, from baseline to working tree. The ratio divides baseline p50 by working-tree p50. Of 40 cases, 20 had lower p50 and 25 had lower p95. Reversing the order and realigning the columns gave 31 and 25. Same-version p50 ratios ranged from 0.95× to 1.06×.

| Simulated event | p50 (µs) | p95 (µs) | p50 ratio |
|---|---:|---:|---:|
| Memory hit | 1.8965 → 1.8905 | 4.1630 → 4.0240 | 1.00× |
| 4 KiB history hit | 1.2535 → 1.2755 | 3.2520 → 3.2865 | 0.98× |
| Dictionary hit | 1.4135 → 1.4205 | 2.1115 → 2.2185 | 1.00× |
| Offline before the first chunk | 1.5110 → 1.5105 | 3.7175 → 3.3835 | 1.00× |
| Disconnect with a pending frame | 1.3055 → 1.3370 | 2.2215 → 2.2285 | 0.98× |
| No match in strict offline mode | 1.2300 → 1.2200 | 2.1980 → 2.2380 | 1.01× |
| Missing dictionary | 1.3120 → 1.2970 | 2.1180 → 2.1015 | 1.01× |
| Invalid dictionary | 1.1800 → 1.1470 | 1.9710 → 1.7840 | 1.03× |
| History hit with OCR timing | 1.5470 → 1.5670 | 4.5135 → 3.8855 | 0.99× |
| Dictionary hit on retry after a missing file | 1.4835 → 1.5260 | 2.7945 → 3.0095 | 0.97× |
| Invalid dictionary on retry after a missing file | 1.0815 → 1.0600 | 1.6040 → 1.4540 | 1.02× |
| 4 KiB multibyte history hit | 1.2890 → 1.3200 | 3.5835 → 3.3005 | 0.98× |
| Incomplete stream | 1.6220 → 1.6625 | 3.1780 → 3.4520 | 0.98× |
| History hit on retry after disconnect | 1.4750 → 1.5505 | 3.4215 → 3.4500 | 0.95× |
| Dictionary hit with OCR timing | 1.3305 → 1.2770 | 2.6075 → 2.5175 | 1.04× |
| Memory hit on retry after disconnect | 1.5225 → 1.5135 | 2.7105 → 2.9045 | 1.01× |
| Miss after editing the query while waiting | 1.6080 → 1.6140 | 2.7690 → 2.7520 | 1.00× |
| Missing then invalid dictionary on the same request | 0.7910 → 0.7880 | 1.0410 → 1.1135 | 1.00× |
| 4 KiB multibyte history hit on retry after disconnect | 1.6125 → 1.6540 | 3.9595 → 3.7940 | 0.97× |
| Dictionary miss on retry after a missing file | 1.3085 → 1.2920 | 2.0980 → 2.0565 | 1.01× |
| Incomplete stream on retry after disconnect | 1.3400 → 1.3740 | 2.1500 → 2.3555 | 0.98× |
| Missing dictionary then no match on the same request | 0.9030 → 0.9195 | 1.3435 → 1.4500 | 0.98× |
| Repeated incomplete stream error on the same request | 0.3355 → 0.3355 | 0.4475 → 0.4370 | 1.00× |
| Incomplete stream after whitespace only | 1.0970 → 1.0850 | 1.8560 → 1.6870 | 1.01× |
| Disconnect after the last frame was flushed | 1.2470 → 1.2705 | 1.9790 → 1.9260 | 0.98× |
| Disconnect on retry with a pending frame | 1.1450 → 1.1535 | 1.6010 → 1.5945 | 0.99× |
| Incomplete stream with a 4 KiB multibyte first chunk and a pending frame | 1.2470 → 1.2690 | 1.8900 → 2.1745 | 0.98× |
| Incomplete stream on retry, 4 KiB multibyte first chunk and a pending frame | 1.1835 → 1.2050 | 1.8995 → 1.8090 | 0.98× |
| 4 KiB multibyte history hit with OCR timing | 1.7075 → 1.6940 | 4.8540 → 4.0645 | 1.01× |
| 4 KiB multibyte history hit without outer whitespace | 1.1465 → 1.1805 | 2.5435 → 2.9245 | 0.97× |
| 4 KiB multibyte history hit without outer whitespace, with OCR timing | 1.1665 → 1.1985 | 2.4685 → 2.4605 | 0.97× |
| 4 KiB multibyte history hit without outer whitespace on retry | 1.3750 → 1.3970 | 2.7440 → 3.0240 | 0.98× |
| New word after a dictionary miss | 11.1620 → 10.3655 | 17.5665 → 17.9565 | 1.08× |
| New text after an incomplete stream | 10.8580 → 10.1170 | 19.3325 → 18.2875 | 1.07× |
| Same word after a dictionary miss | 6.1210 → 5.2900 | 10.8330 → 8.9380 | 1.16× |
| Same 16 words after an incomplete stream with a 4 KiB multibyte first chunk | 6.9090 → 6.0390 | 13.2265 → 11.4560 | 1.14× |
| Same 4 KiB plain text after an offline failure | 6.1815 → 5.1065 | 10.3255 → 7.3545 | 1.21× |
| Same plain text with OCR timing | 7.2660 → 6.1590 | 12.9480 → 11.3200 | 1.18× |
| Different plain text after an offline failure | 5.0905 → 4.4980 | 7.8400 → 7.1075 | 1.13× |
| Switch to translation for the same word after a dictionary miss | 5.9470 → 5.7700 | 10.1375 → 9.6715 | 1.03× |

After an offline failure, resubmitting the same 4 KiB of plain text preserves the source node and unchanged mode controls. With and without the OCR label, p50 fell in all ten rounds in both orders. Ratios were 1.21× without the label and 1.18× with it, versus 1.02× and 1.00× in same-version runs. Resubmitting one word or 16 words gave 1.16× and 1.14× forward, then 1.13× and 1.11× in reverse. Switching modes for the same word raised reverse p95 from 10.4475 to 10.7360 µs.

For 4 KiB multibyte history hits with outer whitespace, forward and reverse p50 ratios were 1.01× and 1.04× with OCR timing, and 0.97× and 1.02× on retry. With no outer whitespace and the same byte count, retry p95 rose in both orders. Both orders also showed higher p50 for a miss after editing and higher p95 for a disconnect mid-stream, a replacement invalid-dictionary error and an incomplete stream after a 4 KiB multibyte chunk. These results show no consistent history-hit speedup and cover only simulated window events.

Run `./scripts/bench-translation.sh --stream` for a short offline benchmark of the first visible translation text. The default baseline is round eleven (`3914a42c8cf9`). Append a local revision to change the baseline. Use `--reverse [REV]` to swap the Rust modules and frontend scripts or `--self` to measure variation between two copies of the working tree. Requires Git, Bash, Node.js, Cargo and cached copies of `serde` (derive), `serde_json` (raw_value), `memchr` and their dependencies.

Rust replays 35 cases and times the interval from parsing synthetic SSE to the first callback with nonblank text. Cases include split packets, escapes, role and text together, and reordered or nested metadata. The frontend separately times mock DOM writes with and without leading whitespace. `deferred` counts samples that needed a manually advanced frame. Each case alternates which side runs first over 501 timed pairs and reports p50 and p95. Both measurements exclude network, inference, IPC, frame waits and painting.

For round six on Linux x86_64 with rustc 1.99.1 and Node.js 24.22.1, we ran the benchmark 6 times in sequence. Median p50 fell from 370.5 to 140 ns (2.65×) for role and text together, from 2323.5 to 1106.5 ns (2.10×) for metadata on every frame and from 796.5 to 405 ns (1.97×) for a direct first frame with metadata. Median p95 fell from 450.5, 2559 and 911.5 to 145.5, 1192 and 446 ns respectively. Spaced JSON was roughly unchanged. Nested metadata rose from 947 to 1006.5 ns. Single-byte chunks were sensitive to code layout. The p50 ratio reached 1.25× even in the same-code comparison. Both mock DOM cases deferred 0/501 samples per side in every run and showed no timing improvement.

Round seven adds an early return in `SseParser::line` for complete ASCII SSE comment lines. Lines containing invalid bytes still use the existing UTF-8 validation. Across 7 serial runs on Linux x86_64 with rustc 1.99.1 and Node.js 24.22.1, median p50 fell from 270 to 241 ns for the short first token, from 551 to 521 ns with metadata, from 961 to 881 ns for single-byte chunks and from 380 to 361 ns for a direct frame with metadata. The `4 KiB / 16 B` case rose from 5829 to 6009 ns and burst rose from 280 to 310 ns. Both mock DOM cases still deferred 0/501 samples per side. These numbers cover SSE line parsing only and do not represent end-to-end network, inference, IPC or painting latency.

Round eight searches for a newline eight bytes at a time in fragments of 8–32 bytes. It handles single bytes directly and skips a complete empty line immediately following a newline. We ran each mode eight times in sequence on one pinned CPU under Linux x86_64 with rustc 1.99.1 and Node.js 24.22.1. Values are the medians of the per-run p50 and p95 in ns. Both comparisons show round seven → working tree.

| Case | Forward p50/p95 | Reversed p50/p95 | Self p50/p95 |
|---|---:|---:|---:|
| `4 KiB / 8 B` | 11522.5/11817.5 → 7035.5/7151 | 11132/11437.5 → 6995.5/7131 | 7251/7396 → 7231/7361 |
| `4 KiB / 13 B` | 8698.5/9289 → 5323/5538.5 | 8663/9223.5 → 5293/5423 | 5518.5/5633.5 → 5293/5498 |
| `4 KiB / 16 B` | 5488.5/5569 → 4576.5/4682 | 5463/5603.5 → 4616.5/4787 | 4767.5/4902.5 → 4697/4832 |
| `byte split` | 1016.5/1077 → 851/911 | 896/927 → 831/891.5 | 846.5/886.5 → 851/926.5 |
| `burst` | 320/375.5 → 300/375 | 320.5/415.5 → 295.5/421 | 325.5/385.5 → 320.5/386 |
| `role + text` | 121/131 → 130/131 | 125.5/131 → 130/131 | 130/131 → 120.5/131 |

For frames containing 4 KiB of metadata, p50 fell in all eight runs in both orders with chunk sizes of 8, 13 and 16 bytes. Results for chunks of 32 and 64 bytes varied with order. Sending role and text together took slightly longer at p50, and burst p95 showed no consistent improvement. Both mock DOM cases recorded 0/501 deferred writes on each side.

In round nine, `SseParser::feed` checks at most six more bytes for a newline once it has ruled out the first byte of a 2–7 byte fragment. We ran each mode nine times in sequence on one pinned CPU. The table gives the medians of the per-run p50 and p95 in ns. Both comparisons show round eight → working tree.

| Case | Forward p50/p95 | Reversed p50/p95 | Self p50/p95 |
|---|---:|---:|---:|
| `4 KiB / 2 B` | 31437/39950 → 22223/30055 | 31117/40060 → 21242/23616 | 22453/31016 → 22444/29494 |
| `4 KiB / 3 B` | 22054/29935 → 15723/16634 | 21712/22583 → 15793/16715 | 16675/16965 → 15894/17396 |
| `4 KiB / 4 B` | 17936/19179 → 13430/13601 | 17616/18137 → 13480/13771 | 13691/14462 → 13650/13781 |
| `4 KiB / 5 B` | 15774/16275 → 11678/11838 | 15213/15864 → 11738/12179 | 12639/12839 → 11788/12338 |
| `4 KiB / 6 B` | 13059/13961 → 10105/10556 | 13009/13590 → 10817/10917 | 11137/11367 → 10536/10696 |
| `4 KiB / 7 B` | 11928/12629 → 9875/10035 | 11567/11798 → 9364/9574 | 10296/10385 → 9704/9935 |
| `short / 4 B` | 1002/1052 → 841/891 | 971/1012 → 871/931 | 871/911 → 831/891 |
| `short` | 240/241 → 240/270 | 240/250 → 240/251 | 250/290 → 240/261 |
| `spaced JSON` | 321/380 → 330/391 | 340/390 → 350/401 | 340/390 → 350/401 |

For frames with 4 KiB of metadata split into 2–7 byte chunks, p50 fell in every run in both orders. Median p50 fell by 16.8%–31.7%. For a short frame split into four-byte chunks, median p50 fell by 16.1% in forward order and 10.3% in reverse. For an unsplit short frame, p50 held steady and forward p95 rose from 241 to 270 ns. Spaced JSON took about 3% longer at p50, a shift also seen in the self comparison. Both mock DOM cases recorded 0/501 deferred writes on each side.

Round ten handles single-choice frames with just one `content` or `role` string. It allows JSON whitespace between tokens and preserves whitespace inside strings. Each mode ran ten times in sequence on CPU 2. The table gives the median of the ten p50 values and the median of the ten p95 values, in nanoseconds. The reversed column is shown in round nine → working tree order.

| Case | Forward p50/p95 | Reversed p50/p95 | Self p50/p95 |
|---|---:|---:|---:|
| `spaced JSON` | 311/365.5 → 230/231 | 321/380 → 250/265.5 | 250/261 → 250.5/266 |
| `colon spaces` | 331/380.5 → 250/260.5 | 321/381 → 261/281 | 280/291 → 270/280 |
| `spaced escape` | 351/435.5 → 291/335.5 | 351/420 → 321/371 | 331/380.5 → 331/370 |
| `spaced / 16 B` | 366/440.5 → 280/330 | 386/460 → 311/376 | 310/365 → 300.5/365.5 |
| `spaced intro` | 951.5/1036.5 → 631/681 | 941/1031 → 686/736 | 691/731 → 686.5/721 |
| `short` | 240/241 → 240/256 | 241/251 → 241/255.5 | 235.5/241 → 240/241 |
| `direct` | 110/111 → 110/111 | 110/111 → 110/111 | 110/111 → 110/111 |
| `role + text` | 125/131 → 130/131 | 130/131 → 130/131 | 130/140.5 → 130/141 |
| `nested meta` | 971.5/1067 → 1001.5/1106.5 | 971.5/1091.5 → 961/1067 | 996.5/1117 → 1041.5/1166.5 |
| `4 KiB / 16 B` | 5218/5383.5 → 5087.5/5238 | 5158/5353 → 5363/5593.5 | 5127.5/5212.5 → 4737/4847.5 |
| `4 KiB / 4 B` | 14201.5/14632 → 13389.5/13630 | 14822/15458.5 → 14331.5/14902.5 | 14457/14707 → 13916/14236 |

For the first five cases, p50 and p95 fell in every run in both orders. Spaced JSON p50 dropped 26.0% forward and 22.1% in reverse. With separate role, space and text frames, the drops were 33.7% and 27.1%. Compact short frames had unchanged p50, with p95 up 6.2% and 1.8%. Results for nested metadata and 4 KiB of metadata in 16-byte chunks varied with order. Both mock DOM cases deferred 0/501 times per side. The frontend scripts also differ between revisions, so changes in frontend timings cannot be attributed to the Rust parser.

Round eleven speeds up single-choice JSON frames with one space after each colon and comma, including frames with scalar metadata or both role and text. The parser still validates the full line and preserves spaces and escapes inside strings. Each mode ran 11 times in sequence on CPU 2 with Linux x86_64, rustc 1.99.1 and Node.js 24.22.1. The table gives the median of each run’s p50 and p95 in ns. Both comparison columns show round ten → worktree.

| Case | Forward p50/p95 | Reversed p50/p95 | Self p50/p95 |
|---|---:|---:|---:|
| `spaced both` | 581/651 → 190/211 | 560/631 → 180/191 | 180/191 → 180/181 |
| `spaced meta` | 841/971 → 490/541 | 831/942 → 481/530 | 471/481 → 470/471 |
| `meta escape` | 911/1041 → 581/641 | 901/1011 → 590/641 | 541/590 → 541/581 |
| `meta / 32 B` | 1172/1292 → 741/811 | 1212/1352 → 741/801 | 651/701 → 671/701 |
| `spaced all` | 2574/2874 → 1332/1402 | 2564/2784 → 1331/1412 | 1322/1352 → 1302/1342 |
| `colon spaces` | 270/291 → 150/160 | 261/271 → 150/160 | 150/151 → 150/160 |
| `spaced intro` | 682/741 → 350/390 | 681/681 → 341/361 | 351/391 → 351/381 |
| `short` | 231/241 → 231/241 | 231/241 → 231/280 | 250/251 → 241/251 |
| `direct` | 110/111 → 110/111 | 110/111 → 110/111 | 110/111 → 110/111 |
| `role + text` | 120/131 → 120/131 | 120/131 → 130/131 | 130/140 → 130/131 |
| `direct meta` | 361/381 → 361/371 | 361/371 → 361/371 | 371/391 → 371/391 |
| `all metadata` | 982/1032 → 991/1031 | 1001/1041 → 972/1011 | 1022/1042 → 1041/1081 |
| `nested meta` | 991/1102 → 1021/1142 | 1011/1131 → 1022/1142 | 1132/1272 → 1111/1242 |
| `byte split` | 952/1002 → 852/872 | 841/861 → 942/981 | 851/892 → 982/1062 |
| `4 KiB / 16 B` | 4877/4957 → 4777/4858 | 5038/5138 → 4877/4977 | 4647/4817 → 5088/5217 |

The first 5 cases are new. Both p50 and p95 fell in every run in both orders for all five. With role and text together, p50 fell 67.3% forward and 67.9% in reverse. With metadata on each of the role, space and text frames, p50 fell 48.3% and 48.1%. Across all 35 cases, 13 had lower median p50 and p95 in both orders.

Compact short frames held steady at p50, with reversed p95 rising from 241 to 280 ns. Nested metadata p50 rose 3.0% forward and 1.1% in reverse. Byte splits varied with order, with p50 changing from 851 to 982 ns even in the self comparison. Both mock DOM cases deferred 0/501 times per side in every run. The frontend revisions also differ. Parser timings alone cannot predict when the first text appears on screen.

Round twelve gives an already-recognized compact frame with one `content` field a specialized callback path. It skips the always-null finish-reason check while retaining full string validation, cancellation handling and the damaged-state transition. Against round eleven (`3914a42c8cf9`) on Linux x86_64 with rustc 1.99.1 and Node.js 24.22.1, forward, reversed and self comparisons ran serially for 12 rounds on CPU 2 with 501 pairs per case. Values are medians of each percentile across rounds in ns, shown baseline → worktree.

| Case | Forward p50/p95 | Reversed p50/p95 | Self p50/p95 |
|---|---:|---:|---:|
| `short` | 241/296 → 240/270 | 241/251 → 240.5/251 | 250/265 → 241/275 |
| `metadata` | 510.5/561 → 505.5/546 | 521/556 → 531/551 | 520/556 → 530.5/581 |
| `byte split` | 956.5/1027 → 876/911 | 871.5/922 → 906.5/962 | 981/1007 → 887/946.5 |
| `4 KiB / 2 B` | 24251/33054 → 22148/30395.5 | 21597.5/27596.5 → 23284.5/31376.5 | 24382/33079 → 22829.5/30295.5 |
| `4 KiB / 16 B` | 4887/5038 → 4376.5/4527 | 4396.5/4541.5 → 4677/4822 | 4747/4822.5 → 4782.5/4907 |
| `4 KiB / 32 B` | 3851/3976 → 3571/3720.5 | 3560/3685.5 → 3765.5/3896 | 3770/4016 → 3731/3911 |

Across 35 cases, forward p50 fell in 21 cases and p95 in 24. In the reversed order, p50 and p95 fell in 6 cases each, showing sensitivity to code layout and execution order. The largest forward p95 improvement was 27.5% for `4 KiB / 3 B`, while its reversed p50 rose 13.8%. Forward `4 KiB / 4 B` p95 rose 20.5%. The self `byte split` p50 shifted by 9.6%, so nanosecond-scale differences include measurement variation. Both mock DOM cases still deferred 0/501 writes per side. These figures cover the SSE parser path only and do not establish an end-to-end gain for networking, inference, IPC or painting.

In round thirteen we tried unrolling the loops that match JSON delimiters with mixed whitespace and **reverted the change**. We ran the same workload five times per order against `bfedb77082d9` and five times with identical code on both sides. Across `spaced JSON`, `spaced escape` and `spaced / 16 B`, the median p50 reduction was 0% in both orders, below the 5% threshold. The p50 for `4 KiB / 4 B` rose by 9.43% and 3.65%, compared with 3.77% in the control. The round twelve parser remains in use.

In round fourteen we tried validating SSE metadata field names and locating the colon in one pass. We **reverted the change**. We ran the same workload five times in each order against `3d4e7f8675b1` and five times with identical code on both sides. Across nine cases with multiple metadata fields, the median change in time to first nonblank text was +6.51% / +7.38% at p50 and +7.92% / +6.14% at p95 (forward / reversed). Median absolute changes in the control were 1.45% and 1.31%, respectively. The round twelve parser remains in use.

New results start at the top. Returning from a word lookup or explanation restores the scroll positions of both the result and the source. Refocusing the window or saving a word updates only the highlights that changed, preserving the source selection.

Run `./scripts/bench-updates.sh` offline with Bash, Node.js and Cargo with `serde`, `serde_json`, `memchr`, `semver` and their dependencies cached. It tests the release decoder, then measures full 4 and 64 KiB responses (`200`), revalidation without a body (`304`), and localized success and rate-limit messages. Add `--compare` to include the original decoder from Git revision `e617bc062d75`. Each scenario uses 21 warm-up and 101 timed batches of 16 checks, reporting p50 and p95 of batch averages in µs per check. Timings exclude network, real IPC, painting and browser launch.

Run `./scripts/bench-updates.sh --chunks` to compare the working tree with local Git revision `0dd29c801448` (rows marked `old`). Both versions process single 4 and 64 KiB chunks, a 64 KiB response in 16 chunks, and bodyless `304` replies. They alternate going first. Glance creates a dedicated HTTP client on the first manual check and reuses it for later requests. These timings exclude client setup and connection reuse.

Run `./scripts/bench-updates.sh --notes` to compare against round four, `bd0b3d6e56da` (marked `old`). Cases cover a small 1 KiB reply, long notes in 4 and 64 KiB replies, and plain or multilingual notes in 16 chunks totaling 64 KiB. Separate cases cover frequent escapes, large asset lists and bodyless `304` replies. Glance shortens eligible notes only after reading the entire response and checking its size. The original decoder still checks the other fields and trailing data.

Run `./scripts/bench-updates.sh --escapes` to compare against round five, `3cb35f851fa3` (marked `old`). It repeats the `--notes` cases and adds single chunks with frequent CRLFs, short and long lines, quoted paths and runs of adjacent escapes. Glance can now skip the contents of long notes with frequent simple JSON escapes. Unicode escapes and uncertain string boundaries still go through the original decoder.

Run `./scripts/bench-updates.sh --round7` to compare the current worktree with round six, `6f916f9` (marked `old`). Seven serial runs on Linux x86_64 kept the existing decoder behavior. The worktree/round-six median ratio was 0.983/0.979 for multilingual notes, 1.000/0.998 for dense CRLF chunks, 0.997/0.994 for quoted paths, and 1.016/0.998 for short LF lines, for p50/p95 respectively. The remaining cases ranged from 1.001/1.020 to 1.009/1.036. This short benchmark found no stable overall gain, so the tested inlining and short-gap threshold changes were not kept. It excludes network, IPC, painting and browser launch.

Run `./scripts/bench-updates.sh --round8` to test both decoders offline and compare against round seven (`d37068ec369a`, marked `old`). The script reports the median p50 and median p95 across eight rounds. The decoder checks adjacent JSON escapes in pairs. In two Linux x86_64 runs with 64 KiB responses split into 16 chunks, consecutive escapes took 37.5–41.4% less time at p50 and 34.7–40.1% less at p95. At p50, dense CRLF lines took 4.4–5.2% less time and multilingual notes took 0.4–0.8% more. For a single 4 KiB chunk of plain text, p95 increased by 0.054–0.313 µs. These figures cover decoding only. The simulated UI runs separately. Timings exclude network, IPC, painting and browser launch.

Run `./scripts/bench-updates.sh --round9` offline against round eight (`e4cff3b804ef`, labeled `old`). The script takes the median of nine p50 values and the median of nine p95 values. The decoder scans 64 bytes at a time for raw control bytes. After the first pair of consecutive escapes, it checks four more at a time. In two short runs on Linux x86_64, p50 fell 45.1–45.2% for a single 64 KiB chunk of plain text. With the same response size split into 16 chunks, p50 fell 23.5–23.6% for trilingual notes and 51.4–52.1% for consecutive escapes. It rose 2.4–3.2% for short lines ending in LF. These figures cover decoding only. The simulated UI is timed separately. Network, IPC and rendering are excluded.

Run `./scripts/bench-onboarding.sh` with Bash, Git, Node.js and local revision `997c0798e4d9`. The offline benchmark rotates through all three languages. It times the first denied render in fresh windows (3 warm-up pairs, 21 measured), then unchanged denial, unchanged approval and alternating access (21 warm-up pairs and 101 measured pairs of 16 checks each). It reports p50/p95 and status text writes using a simulated DOM and permission checks. It excludes app startup, native calls, system prompts and painting.

Add `--compare` to use `65ed98a31f84` as the baseline and time a fourth refresh case that alternates between denial and a failed check. For both alternating cases, the script counts `hidden` writes and `classList` calls outside the timed runs.

Run `./scripts/bench-onboarding.sh --five` to compare against `1fbf8ddcba00`. The fifth refresh case times repeated clicks on **Check again** while access stays denied and the notice is already visible. A separate check starts with the notice hidden and counts writes to its `hidden` property over five clicks. Each invocation runs one benchmark round.

Run `./scripts/bench-retry.sh` with Bash, Git, Node.js and local revision `98f48ff0aca1` to measure error display and manual retry offline. It rotates through all three languages with 21 warmup pairs and 101 timed pairs per sample size (8 and 512 words). It compares Edit → Translate again with Retry and reports p50 / p95 in microseconds. Synthetic text and a simulated DOM exclude user delays, painting, native communication and network time.

Run `./scripts/bench-retry.sh --compare` to compare the same Retry action in local revision `0dd29c801448` and the working tree. Each sample simulates an offline error, HTTP 503 and an interrupted stream, with one manual retry after each failure. The benchmark times the three alerts separately and pools 303 retry clicks per text length.

Run `./scripts/bench-retry.sh --five` for a direct comparison with local revision `3cb35f851fa3`. Each sample adds HTTP 404 and 429 to the sequence above. It checks that the settings button disappears when 429 replaces 404, focus returns to the translation, the source stays in place, and stale results are ignored. Each text length yields 101 timings per alert and 505 retry clicks per version. Run five times in sequence and take the median of the five p50 values and of the five p95 values separately. Each retry requires a user action.

Run `./scripts/bench-retry.sh --six` to compare with local revision `6f916f96a343`. The third failure interrupts the stream after the first visible fragment (`partial`). The sixth interrupts it after another frame has appeared (`flushed`). Both leave a fragment queued. The benchmark checks that each manual retry discards it and that the final translation is clean. The 8- and 512-word cases warm up for 84 and 21 pairs respectively, then record 101 pairs each (606 timed clicks per version per length). Run six times in sequence and take the median of each percentile separately. Use `./scripts/bench-retry.sh --six --self` to measure variation between two copies of the working tree.

Run `./scripts/bench-retry.sh --seven` to compare local revision `d37068ec369a` with the working tree. Optionally pass a local commit after `--seven`, or run `./scripts/bench-retry.sh --seven --self` to compare two copies of the working tree. The seventh failure simulates HTTP 408. A frame from the interrupted stream runs while the new request has received only whitespace. The benchmark checks the loading indicator and final translation. Two groups reverse window creation and execution order. Each group warms up for 60 pairs at 8 words and 15 pairs at 512 words, then times 51 pairs per length. That gives 102 samples and 714 manual clicks per version and length.

Across seven sequential Linux runs, the median p50/p95 times (µs) for HTTP 503 fell from 6.15/16.75 to 3.83/8.44 at 8 words and from 15.56/32.97 to 9.55/17.36 at 512 words. Retry clicks went from 2.22/8.47 to 2.11/9.01 and from 2.32/18.17 to 2.22/16.11, respectively. At 512 words, offline p50 rose from 10.05 to 10.47. At 8 words, HTTP 408 p95 rose from 6.32 to 14.84. Swapping the two versions in the script reversed that last result in all three follow-up runs, so tail latency is sensitive to measurement order. The benchmark times synchronous work in a simulated UI and excludes network, IPC, layout and paint.

Run `./scripts/bench-retry.sh --eight` against local revision `e4cff3b804ef`. Append a trusted local revision to change the baseline, or run `./scripts/bench-retry.sh --eight --self` for a same-version control. The eighth failure interrupts a stream with a provider detail that looks like HTTP 401. All three languages must display the detail literally, keep Settings hidden and show only the new translation after retry. Each run uses the same two groups as `--seven`, with 102 samples and 816 manual retries per version and input length.

Across eight serial Linux runs, the median p50/p95 for displaying the provider error fell from 4.850/13.020 to 2.755/7.770 µs at 8 words and from 9.770/20.010 to 5.010/11.100 µs at 512 words. Retry clicks were nearly unchanged at p50 (1.620 → 1.620 and 1.585 → 1.590 µs). The 8-word HTTP 503 p95 rose from 7.480 to 8.790 µs, but the median fell when we swapped the versions and repeated the test four times. Only synchronous JavaScript in a simulated window was timed. Network, IPC, layout and painting were excluded.

Run `./scripts/bench-retry.sh --nine` to compare local revision `a4ec08624d1f` with the working tree. Append a trusted local revision to change the baseline, or run `./scripts/bench-retry.sh --nine --self` to compare two copies of the working tree. The ninth failure simulates an idle stream timeout after a frame has appeared with more text queued. Simplified Chinese keeps the original duration. English and Traditional Chinese show the localized timeout message. Each run measures 102 samples and 918 manual retries per version and input length.

Across nine serial Linux runs, the median p50/p95 for displaying the idle timeout fell from 5.06/14.63 to 2.51/8.23 µs at 8 words and from 13.87/341.16 to 5.15/325.19 µs at 512 words. Retry click p50 barely changed (1.64 → 1.64 and 1.61 → 1.60 µs). In five more runs with the versions swapped, the 512-word timeout p95 rose 8.2%, so the tail latency improvement is uncertain. Timings cover synchronous JavaScript in a simulated window and exclude the timeout wait, network, IPC, layout and painting.

Run `node --single-threaded --test --test-isolation=none --test-concurrency=1 tests/i18n.test.js tests/settings.test.js` to audit English, Simplified Chinese and Traditional Chinese across the main window, Subtitle Lens and area selector. The tests check placeholders, accessible labels and status messages after language changes. English is the first-launch default. A saved choice takes precedence.

The audit checks literal message keys in conditionals and logical fallbacks. It also checks each inline argument object in those branches for missing fields. Tests cover every subset of arguments for all 78 parameterized messages, including an empty object.

Run `./scripts/bench-i18n.sh --audit9` for nine serial rounds against local revision `c3e6ffc843b6`. The new cases time 15 selector queries across three pages, initial binding with nodes already located, and a language switch on the second refresh. Each round warms up for 48 pairs and times 101 pairs. The report takes the median of the nine p50 values and the nine p95 values separately. Run `./scripts/bench-i18n.sh --audit9 --self` to measure variation between identical versions.

In the two final offline runs with nodes already located, initial binding took 14.4% and 16.0% less time at p50 and 32.6% and 35.5% less at p95. Including queries, p50 fell by 0.8% and 2.5% while p95 rose by 7.7% and 5.5%. An earlier trial of the same implementation saw p50 rise by 4.3% with queries included, so the overall speedup was inconsistent. These simulated pages exclude window startup and painting.

Run `./scripts/bench-i18n.sh --audit11` for 11 serial rounds against local revision `9e2d4f1a9b5c`. Run `./scripts/bench-i18n.sh --audit11 --reverse` to swap which version runs first in each pair, or `./scripts/bench-i18n.sh --audit11 --self` to measure variation between two copies of the workspace. Both sides independently check 526 messages in three languages and 302 bindings across three pages. Each round warms up for 48 pairs and times 101 pairs. The report takes the median of the 11 p50 values and of the 11 p95 values separately.

The module builds four attribute selectors once, skips empty cache slots on first use and revisits only attribute groups with matches. With nodes already located, initial binding p50 fell 10.0% in forward order and 14.4% in reverse order, improving in 22/22 rounds. Including all 15 queries, p50 fell 2.3% and 12.0%. The two identical copies differed by 7.3%, so the size of the full binding gain varies with run order. Both sides now parse each attribute name once per simulated query. This limits comparisons with earlier audits. The benchmark excludes real window startup, layout and painting.

The earlier `./scripts/bench-i18n.sh --audit10` used the 524 messages available at the time and compared against local revision `f164f6169d86`. Use audit 11 with the expanded catalog. This round only changes binding-array initialization and adds coverage for a missing marker on first collection, dynamic marker addition and marker removal. Each round warms up for 48 pairs and times 101 pairs. The report averages the middle two p50 values and the middle two p95 values separately. Run `./scripts/bench-i18n.sh --audit10 --self` to measure same-version variation.

In the ten-round comparison, initial binding with nodes already located changed from 91126.50/171998.50 ns to 86254.50/157246.50 ns at p50/p95, a reduction of 5.3% and 8.6%. Full initial binding including 15 selector queries changed from 868029.00/1219682.50 ns to 868300.00/1250108.00 ns, with a flat p50 and a 2.5% higher p95. Cached three-page `apply` p50 fell 0.8% while p95 rose 2.0%. Same-version controls place this and dynamic rebinding within measurement variation. The result supports an initialization benefit after queries are already available and does not establish a gain for real window startup, IPC, layout or painting.

Run `./scripts/bench-i18n.sh --audit8` for eight serial rounds against local revision `df3a7c7c1c22`. Two scenarios extend the seven-round audit. For each of the 78 parameterized messages, one field is available only through an inherited getter. The placeholder must stay intact and the getter must never run. The binding test starts with English nodes and a fresh simulated document for each page, then times the first `apply`, including binding discovery. It excludes window startup and painting. Each round uses 48 warm-up pairs and 101 timed pairs per scenario. The report averages the middle two of eight p50 and p95 values separately, in nanoseconds. The two `lower` counts show how many rounds were faster at each percentile. Run `./scripts/bench-i18n.sh --audit8 --self` to check variation between identical versions.

Run `./scripts/bench-i18n.sh --audit7` for seven serial rounds against local revision `73b233af0e0a`. In addition to the six-round scenarios, it times all 78 parameterized messages with an empty object and checks that placeholders and adjacent text stay intact. Each scenario uses 48 warm-up pairs and 101 timed pairs per round. The report shows the median p50 and median p95 in nanoseconds across the seven rounds. The two `lower` counts show how many rounds were faster at p50 and p95 respectively. Use `./scripts/bench-i18n.sh --audit7 --self` to estimate variation between identical versions. Page timings cover only `apply` on the simulated DOM for all three pages.

Run `./scripts/bench-i18n.sh --audit6` for six serial rounds against local revision `0adee272774a`. The benchmark checks that both catalogs contain the same translations. It measures plain lookup, interpolation with all arguments or one missing, switching languages on three pages, reapplying the same language and changing six live bindings. Each round warms up for 48 pairs and times 101 pairs. The report gives the median of each percentile across rounds in nanoseconds. The two `lower` counts show how many rounds took less time at p50 and p95 respectively. Use `./scripts/bench-i18n.sh --audit6 --self` to check variation between two copies of the working tree. Page timings cover only `apply` on a simulated DOM.

Run `./scripts/bench-i18n.sh --audit5` offline against local revision `d843a1b0450e`. Each run measures plain lookup, interpolation with all arguments or one missing, switching languages across three pages and reapplying the same language. A missing argument leaves its placeholder intact. The tests also check that Subtitle Lens clears outdated notices and preserves translated subtitles during a language change.

Earlier benchmarks use `--audit4` for `f45f1fc63e5a`, `--compare` for `3217ed43aa9a` or no flag for `5da9674e106f`. These runs skip the missing argument case. The benchmark requires Bash, Git and Node.js. Both versions run independently in the same JavaScript realm. The simulated DOM excludes native rendering.

Run `./scripts/bench-navigation.sh` with Bash, Git and Node.js for an offline comparison with commit `7386dd3f478f` (required locally). It reports time per arrow key and full-list queries for 40 and 400 synthetic history entries. Timing covers the key handlers and a simulated DOM, excluding layout, paint and screen reader output.
Run `./scripts/bench-navigation.sh --compare` to compare with local commit `289f712a6752`. It reports p50 and p95 latency and the number of row buttons replaced when Enter starts selection and Escape cancels it. Each timed step is followed by checks for focus, selection state and available actions.
Run `./scripts/bench-navigation.sh --select-all` to compare with local commit `83ff9b273cd0`. It reports p50 and p95 in microseconds for pressing Enter to select all matches, reselect one missing entry and deselect all. A separate pass counts `aria-pressed` writes per action.
Run `./scripts/bench-navigation.sh --range` to compare with local commit `54c53cb0d63c`. Starting in the middle, select through the first match, shrink by one, then cross the starting point to select through the last match. The report shows p50 and p95 in microseconds per task, keystrokes and status updates. It excludes typing time and screen reader speech.
Run `./scripts/bench-navigation.sh --page` to compare with local commit `38e9689acc76`. In selection mode, move down one screen, extend the selection up one screen and shrink it back down. The report shows p50 and p95 in microseconds per task, keystrokes and status updates. Each simulated screen contains five rows of varying heights. Timing excludes layout, scroll painting and screen reader output.

Run `./scripts/bench-navigation.sh --word-page` against local commit `66e5b2e5f5ae`. Append `--reverse` to swap the order or `--self` to compare two copies of the working tree. The test uses page one of a 40-word book and page two of a 400-word book. Both render 40 entries. Moving one screen (five entries) takes one keypress and one focus call, down from five of each. Each run warms up for 48 pairs, then times 101 pairs in alternating order. The table shows the median p50 and p95 in microseconds across ten runs. Median p50 fell by 68.6% to 75.8% in the two orders. Timing covers key handling and simulated DOM work within a page. It excludes typing intervals, page creation, layout, painting and screen reader latency.

| Words and direction | Forward, base → working tree | Reverse, base → working tree | Same version A → B |
|---|---:|---:|---:|
| 40 down | 14.44/27.95 → 4.00/11.92 | 12.92/26.84 → 3.91/12.09 | 3.54/8.21 → 3.54/8.59 |
| 40 up | 13.61/24.84 → 3.53/9.05 | 14.43/22.11 → 3.49/8.58 | 3.47/6.95 → 3.48/8.15 |
| 400 down | 10.73/25.37 → 3.25/8.56 | 10.22/35.83 → 3.21/9.57 | 3.33/13.87 → 3.26/10.38 |
| 400 up | 11.35/22.45 → 2.95/7.09 | 10.70/23.57 → 2.94/6.06 | 3.15/8.59 → 3.12/8.05 |

Run `./scripts/bench-navigation.sh --word-edge` against local commit `f4a8d8d1cc33`. Append `--reverse` to swap the order or `--self` to compare two copies of the working tree. Both routes start at entry 20 on the middle page. The baseline repeats Home then ↑ or End then ↓, finishing with Home or End. A single chord now reaches the first or last match. At 120 words, key presses fell from 3 to 1. Both versions built 40 cards and timings showed no consistent improvement. At 360 words, key presses fell from 9 to 1 and cards built fell from 160 to 40. Median p50 fell by 73.3% to 77.7% across both orders.

Each order ran three times with 5 warmup pairs and 21 alternating timed pairs per run. The table shows the median of each run’s p50 and p95 in microseconds. Same-version p95 varied widely. Timing includes key handling and simulated DOM card creation. Reset and explicit garbage collection occur before timing. Human input delays, native layout, painting and screen reader latency are excluded.

| Words and target | Forward, base → working tree | Reverse, base → working tree | Same version A → B |
|---|---:|---:|---:|
| 120 first | 3159.03/6592.57 → 3102.24/4925.49 | 3126.37/4825.75 → 3057.39/6120.22 | 3172.32/6420.65 → 2989.72/6834.07 |
| 120 last | 2963.64/5818.87 → 3003.70/5547.39 | 3032.74/10290.99 → 3022.78/9650.53 | 3050.96/5772.16 → 3025.24/6971.07 |
| 360 first | 12535.23/19039.33 → 3343.25/4098.75 | 12486.95/38838.91 → 3235.13/4031.37 | 3178.81/15315.20 → 3388.86/3831.66 |
| 360 last | 14400.70/41751.23 → 3204.46/3940.38 | 12883.54/28637.89 → 3123.83/3474.81 | 3142.14/5121.15 → 3215.60/4940.66 |

For accessibility round 12, run `./scripts/bench-navigation.sh --row-focus` against local commit `39991a7cbf34`. Append `--reverse` to swap which version runs first or `--self` to compare two copies of the working tree. Each mode ran five times with 20 warmup pairs and 101 timed pairs in alternating order. Each batch presses ↓ 16 times then ↑ 16 times, or alternates End and Home for 32 presses. Action batches include focusing the first action on each row before each arrow press.

For controls in the current row’s Tab order, calls to `closest('.lex-item')` fell from 32 to zero per batch. Across all nine cases in both orders, p50 fell by 21.6% to 41.8%. The largest same-build p50 difference was 6.8%. Wordbook arrows in reverse order showed a 0.8% increase in p95. We dropped an earlier version that only recognized the main button because forward p50 rose by 2.7% to 10.6% in the three action cases. The table reports median p50 / p95 in microseconds per batch across runs. The Node mock DOM excludes native layout, painting and screen reader latency.

| List and keys | Forward, base → current | Reverse, base → current | Same build A → B |
|---|---:|---:|---:|
| Wordbook 40 · Arrows | 77.45/301.82 → 52.99/177.72 | 70.62/233.05 → 50.64/234.86 | 54.01/208.34 → 51.91/178.70 |
| Wordbook 40 · End / Home | 72.22/248.40 → 47.80/183.45 | 66.04/214.68 → 40.78/158.28 | 49.54/171.16 → 49.41/192.10 |
| Wordbook 40 · Actions | 99.05/325.20 → 57.78/235.94 | 92.73/415.93 → 59.68/214.34 | 63.72/235.76 → 64.33/224.67 |
| History 40 · Arrows | 41.97/61.67 → 31.50/44.06 | 44.33/65.75 → 30.29/46.40 | 37.71/60.99 → 37.61/53.75 |
| History 40 · End / Home | 38.71/55.90 → 29.09/41.35 | 40.46/53.80 → 27.85/40.79 | 35.86/49.59 → 35.48/58.05 |
| History 40 · Actions | 60.28/99.42 → 41.26/57.10 | 63.62/95.39 → 40.04/56.80 | 50.74/73.57 → 47.30/99.91 |
| History 400 · Arrows | 56.40/83.59 → 44.24/74.79 | 65.70/105.34 → 42.63/75.95 | 39.82/76.78 → 39.12/60.15 |
| History 400 · End / Home | 48.05/74.46 → 35.15/51.76 | 52.62/84.27 → 34.16/53.79 | 32.76/49.00 → 33.70/51.41 |
| History 400 · Actions | 85.52/121.16 → 53.80/78.78 | 90.60/140.47 → 52.69/84.37 | 52.39/92.60 → 51.32/101.77 |

Accessibility round 13 keeps the change to read a list boundary only when needed. Run `./scripts/bench-navigation.sh --row-target` against `2b7ce708908c`. Append `--reverse` to swap the order or `--self` to compare two copies of the working tree. The same nine simulated routes use 32 keys per batch. Reads of the list’s first and last rows fell from 64 to zero for moves between neighbors and from 64 to 32 for End / Home.

Each order ran five times with 20 warmup pairs and 101 alternating timed pairs per run. The table shows median paired changes in elapsed time (p50 / p95, positive means slower). The last column gives the median absolute change for identical code. In the six arrow cases, p50 improved in 58 of 60 pairs and exceeded same-build variation in both orders for each case. End / Home p50 varied by order. For actions in a 40-row history, p95 rose 12.91% in the forward order and fell 1.12% in reverse. The benchmark excludes layout and screen reader latency.

| List and keys | Forward % | Reverse % | Same build, absolute % |
|---|---:|---:|---:|
| Wordbook 40 · Arrows | -5.62 / -9.99 | -8.25 / +8.65 | 1.16 / 11.02 |
| Wordbook 40 · End / Home | -3.23 / +3.47 | +0.10 / +2.36 | 2.11 / 7.84 |
| Wordbook 40 · Actions | -7.26 / -2.05 | -4.70 / +2.95 | 2.01 / 4.06 |
| History 40 · Arrows | -3.40 / -2.78 | -5.19 / -5.47 | 1.07 / 6.22 |
| History 40 · End / Home | +0.99 / -7.44 | -2.01 / -14.87 | 1.88 / 10.96 |
| History 40 · Actions | -2.13 / +12.91 | -4.09 / -1.12 | 1.19 / 5.80 |
| History 400 · Arrows | -7.10 / -6.74 | -7.48 / -2.15 | 3.95 / 11.28 |
| History 400 · End / Home | +2.13 / +8.15 | -3.01 / -3.07 | 2.76 / 8.92 |
| History 400 · Actions | -4.57 / -1.16 | -5.13 / +5.19 | 3.61 / 3.34 |

Run `./scripts/bench-theme.sh` with Bash and Node.js for a short offline window theme benchmark. It measures manual switches, following the system, ignoring system changes in a fixed mode and changing preference without changing colors. It reports p50 / p95 of batch means in nanoseconds per event and counts writes to the root element and storage. It runs the real handlers with a mock DOM and in-memory storage. Disk I/O, layout and painting are excluded.

Round seven used CPU 2 for seven serial runs and took the median of the seven p50 / p95 pairs. Worktree results in ns per event were 224.01 / 449.34 for manual switches, 201.32 / 404.28 for following the system, 27.54 / 48.90 for a fixed theme receiving a system change and 110.24 / 121.20 for a preference change with the same visible color. Root-attribute and storage writes per event were 1 / 1, 1 / 0, 0 / 0 and 0 / 1. Seven alternating `--compare` runs against local commit `763755d0fd0b` produced worktree p50 values of 227.45, 232.14, 21.21 and 111.26 ns, compared with 588.07, 230.58, 34.66 and 479.63 ns in the baseline. These results cover the simulated handlers only.

Run `./scripts/bench-theme.sh --switch` to compare with local commit `19dcd1ca59a0`. Each batch times one choice on each of 128 simulated pages. `first` uses a freshly initialized theme script. `repeat` reuses the handler after switching back. Setup and the return step are outside the timer. The cases cover Light ↔ Dark and System ↔ Dark, with `same` and `flip` indicating whether the visible color stays the same or changes.

Round eight used `./scripts/bench-theme.sh --switch d2c99277623f` for the baseline and `./scripts/bench-theme.sh --switch --self` to check variation between identical builds. Each page creation order gets 80 warmup pairs and 101 timed pairs, giving 202 batch averages per version. On Linux with Node.js v24.22.1 and CPU 2, the medians of seven serial runs for p50 / p95 (ns per choice) on repeated switches from Dark to System were 76.36 / 100.23 → 73.39 / 93.42 with the same colors and 82.39 / 124.25 → 76.76 / 100.07 when colors changed. The first same-color switch went from 140.21 to 144.75 ns at p50. Swapping inputs reversed that result, so the first switch showed no clear gain. These timings cover only handlers on simulated pages.

Round nine moved the save warning state into the theme script’s scope. Controls still bind when the page is ready. Run `./scripts/bench-theme.sh --switch 9f17bd2c07ff` against the starting revision, use `--switch --reverse 9f17bd2c07ff` to create worktree pages first, or use `--switch --self` to compare two worktree copies. The same options work with `--window`. Each column shows the median of each percentile over five serial runs with round eight’s sampling method on Linux, Node.js v24.22.1, CPU 2. Both orders show baseline → worktree in ns per choice.

| System → fixed dark | Forward p50 / p95 | Reverse p50 / p95 | Same version p50 |
|---|---:|---:|---:|
| First, same color | 62.20 / 102.27 → 59.70 / 109.30 | 62.91 / 101.01 → 59.38 / 91.46 | 54.53 → 53.20 |
| First, color change | 61.89 / 67.05 → 59.78 / 68.93 | 59.62 / 74.80 → 58.05 / 71.82 | 59.39 → 59.08 |
| Repeat, same color | 50.31 / 55.09 → 48.66 / 53.68 | 50.23 / 54.77 → 48.04 / 52.66 | 50.39 → 49.29 |
| Repeat, color change | 57.35 / 65.09 → 53.98 / 59.62 | 57.98 / 64.23 → 52.58 / 56.41 | 53.20 → 54.38 |

For repeat choices, forward p50 fell by 3.3% and 5.9%, respectively. First-choice p95 varied with order. In `--window`, p95 for binding the controls in system mode rose from 88.02 to 165.48 ns in forward order and from 105.55 to 151.16 ns in reverse order. An isolated binding check went the other way, so the tail latency result is inconclusive. Simulated pages exclude disk writes, layout and paint.

Round eleven moves the system subscription and color lookup into `apply`, saving one function per page. Run `./scripts/bench-theme.sh --heap` against `0c77b37fc6e3`. Append `--reverse` to swap the order or `--self` to compare two copies of the working tree. Each side uses 1,024 prebuilt mock pages. After 4 warm-up pairs, 11 pairs alternate the order. The table shows the median JS heap increase in bytes per page, with a GC before and after the startup script. Both orders show baseline → working tree.

| Initial color | Forward | Reverse | Same build |
|---|---:|---:|---:|
| System dark | 399.99 → 327.99 | 399.99 → 327.99 | 327.99 → 327.99 |
| Fixed dark | 399.99 → 326.62 | 398.62 → 327.99 | 327.99 → 326.62 |

On Linux with Node.js v24.22.1 pinned to CPU 2, we ran `./scripts/bench-theme.sh --window 0c77b37fc6e3`, `--window --reverse 0c77b37fc6e3` and `--window --self` 11 times each in sequence. Each run uses 80 warm-up pairs and 101 timed pairs of 16-page batches. The table shows the medians across 11 runs of batch-mean p50 and p95 in ns per operation. Continuous switching uses 128 changes per batch.

| Scenario | Forward p50 / p95 | Reverse p50 / p95 | Same build p50 |
|---|---:|---:|---:|
| System dark | 995.25 / 2276.50 → 972.69 / 2101.88 | 994.00 / 1932.94 → 960.81 / 2140.06 | 930.19 → 924.50 |
| Fixed dark | 861.88 / 1722.00 → 855.63 / 1705.06 | 876.94 / 1502.88 → 861.94 / 1907.25 | 822.50 → 840.00 |
| Continuous manual switching | 61.18 / 65.17 → 61.89 / 87.48 | 61.19 / 64.95 → 62.28 / 65.34 | 62.13 → 64.31 |

System dark startup p50 fell in all 22 comparisons. The forward and reverse medians fell by 2.3% and 3.3%. Fixed dark changes were smaller than the same-build variation. Continuous switching p50 rose by 1.2% and 1.8%, and p95 varied. These mock measurements cover script execution and the JS heap. They exclude real storage, total WebView memory, layout and paint.

Round twelve uses `apply` as the media listener, saving one function per page. Choosing a fixed color already on screen still detaches the listener and saves the preference. Run `./scripts/bench-theme.sh --media` to compare with `a425d9372e31`. Use `--media --reverse` to reverse the order or `--media --self` to compare two copies of the working tree. Both listener APIs receive alternating colors or each color twice. Each batch of 128 notifications checks root writes (1 or 0.5 per event), one active listener, no preference writes and no extra media or root reads.

We ran each order on Linux with Node.js v24.22.1 pinned to CPU 2. We ran `--heap a425d9372e31` once, `--media` and `--window a425d9372e31` five times each, and `--switch a425d9372e31` three times. Heap values are median retained bytes per page after GC. Times are medians of batch p50 / p95 in ns per operation, with 80 warm-up and 101 timed pairs per order. Both comparisons show baseline → working tree.

| Scenario | Forward | Reverse | Same build |
|---|---:|---:|---:|
| System dark heap | 327.99 → 255.99 | 327.99 → 255.99 | 255.99 → 255.99 |
| Fixed dark heap | 327.99 → 254.62 | 326.62 → 255.99 | 255.99 → 254.62 |
| System dark startup | 734.88 / 1601.19 → 739.25 / 1489.75 | 731.13 / 1291.31 → 702.31 / 1266.25 | 708.56 / 1256.25 → 700.44 / 1422.13 |
| Fixed dark startup | 624.06 / 1262.50 → 634.06 / 1001.50 | 635.31 / 1224.31 → 604.00 / 1045.94 | 597.13 / 957.06 → 602.75 / 1094.75 |
| Continuous manual switching | 50.47 / 51.41 → 50.62 / 52.27 | 50.30 / 51.25 → 50.23 / 51.80 | 50.47 / 56.33 → 50.62 / 52.19 |
| Modern, alternating | 154.29 / 280.03 → 147.17 / 184.26 | 156.56 / 273.07 → 154.68 / 248.65 | 158.05 / 205.54 → 150.15 / 270.33 |
| Modern, repeated | 109.30 / 172.76 → 111.34 / 149.91 | 110.40 / 189.58 → 112.04 / 136.53 | 113.52 / 140.29 → 112.59 / 163.84 |
| Legacy, alternating | 188.88 / 278.63 → 194.35 / 266.27 | 190.52 / 289.02 → 192.48 / 227.69 | 192.24 / 284.73 → 192.63 / 291.53 |
| Legacy, repeated | 105.86 / 110.80 → 108.76 / 112.20 | 109.62 / 111.73 → 112.35 / 145.69 | 176.28 / 277.68 → 176.04 / 210.71 |
| System dark → fixed dark, first | 50.70 / 81.61 → 48.51 / 98.42 | 52.34 / 103.20 → 49.05 / 102.50 | 55.16 / 100.70 → 56.73 / 134.66 |
| System dark → fixed dark, repeat | 47.65 / 73.55 → 45.70 / 51.87 | 49.06 / 68.62 → 47.10 / 67.52 | 46.24 / 51.17 → 46.24 / 51.25 |

System dark retained 72 fewer bytes per page (22.0%). For the same-color switch to fixed dark, first-choice p50 fell 4.3% and 6.3%, and repeat p50 fell 4.1% and 4.0%. First-choice p95 rose 20.6% in forward order. Repeated choices between fixed light and dark were 4.3–4.9% slower at p50. Duplicate notifications also slowed by 1.5–2.7% at p50. Startup and notification timings show no general speedup. These simulated pages exclude native rendering, disk I/O and total window memory.

In round thirteen, choosing a fixed color updates the root attribute directly. Manual choices and system notifications share the cached root and displayed color. Choosing a matching fixed color still saves the preference and skips the attribute write. Rejoining the system always reads its current color.

On Linux with Node.js v24.22.1 pinned to CPU 2, we ran `./scripts/bench-theme.sh --switch cd9ee7e0f8ee`, `--switch --reverse cd9ee7e0f8ee` and `--switch --self` five times each in sequence. We also replaced `--switch` with `--window` for three runs each. Each batch times 128 choices, with 80 warmup pairs and 101 measured pairs. The first six rows pool both page creation orders with one choice per page. The last row alternates colors on one page. Values are medians of batch-mean p50 / p95 in ns per choice. Both orders show baseline → working tree.

| Scenario | Forward | Reverse | Same version |
|---|---:|---:|---:|
| Repeated light → dark | 41.70 / 44.37 → 36.85 / 39.27 | 41.39 / 45.38 → 37.16 / 39.27 | 37.63 / 41.63 → 37.24 / 38.97 |
| Repeated dark → light | 40.84 / 43.50 → 36.38 / 38.10 | 40.84 / 42.48 → 37.09 / 38.73 | 37.40 / 39.75 → 37.09 / 39.44 |
| First light → dark | 47.65 / 73.39 → 43.42 / 64.32 | 46.79 / 70.97 → 44.29 / 62.52 | 46.79 / 70.34 → 43.81 / 67.99 |
| First dark → light | 45.38 / 59.70 → 40.77 / 59.70 | 44.91 / 62.83 → 42.65 / 57.12 | 40.53 / 55.63 → 42.25 / 63.14 |
| First dark → system, same color | 87.40 / 94.91 → 92.32 / 105.09 | 92.01 / 108.76 → 95.06 / 112.67 | 92.72 / 115.56 → 95.23 / 136.06 |
| First dark → system, color change | 137.00 / 183.24 → 149.91 / 197.41 | 139.66 / 183.80 → 151.79 / 186.53 | 153.66 / 216.18 → 151.72 / 211.17 |
| Continuous switching on one page | 50.78 / 57.98 → 49.38 / 50.08 | 50.47 / 51.48 → 49.60 / 50.16 | 50.30 / 50.94 → 49.92 / 50.94 |

Repeated light → dark p50 fell 11.6% / 10.2% in forward / reverse order, and dark → light fell 10.9% / 9.2%. Same-version differences were 1.0% and 0.8%. On the first switch from fixed dark back to system, p50 rose 5.6% / 3.3% for the same color and 9.4% / 8.7% for a color change. Fixed-dark startup p95 rose 13.5% / 5.8%. The simulation excludes disk I/O and native rendering.

Round fourteen tested a local reference to the media query for subscribing and reading the color when returning to System. **We reverted the change.** We ran the same 12 simulated switch cases as in round thirteen five times per order on CPU 2. After the revert these commands measure same-version variation only.

`./scripts/bench-theme.sh --switch dd1704724f4d` · `./scripts/bench-theme.sh --switch --reverse dd1704724f4d` · `./scripts/bench-theme.sh --switch --self`

For the first switch from fixed Dark to a light system appearance, the median paired p50 change was −1.61% forward (faster in 5/5 runs) and +0.31% in reverse (1/5). The median absolute change between identical versions was 1.79%. Neither order met the required reduction of more than 5%. Repeating that switch changed p50 by −0.73% / +3.56%. On the first switch from system dark to fixed Dark, p95 changed by −4.40% / +32.91%, with 48.20% same-version variation.

Run `./scripts/bench-theme.sh --window` to compare with local commit `a86c6c1e95d7`. The first table times the pre-CSS script in batches of 16 simulated pages, each with its own Node VM globals for `window` and `document`. The second times radio setup and repeated manual switches in batches of 128. VM creation and compilation happen before timing. Global access costs depend on the JavaScript engine, so these numbers describe the Node simulation only.

Run `./scripts/bench-theme.sh --startup` to compare the working tree with local commit `22945c885a28`. The first table measures the script before CSS loads, using each version’s initial HTML attributes. It covers both system colors and both fixed modes, counting accesses to `dataset`, root attribute writes and system appearance reads. The second table measures radio setup and manual switching separately. Timings exclude HTML parsing, script compilation and full window startup.

Run `./scripts/bench-theme.sh --controls` to alternate with local commit `0bb62c06fd24`. The first three cases time control setup for System, Light and Dark. The fourth measures manual switches between Light and Dark. Each row counts DOM lookups, radio writes, reads of warning visibility and preference writes per event. Setup timing covers the `DOMContentLoaded` callback only and excludes the initial color choice and full window startup.

Add `--compare` to alternate with local commit `763755d0fd0b`. It also counts root attribute reads, system appearance reads, system callbacks and active listeners. Fixed modes stop listening for system changes. Returning to System reads the latest appearance immediately. Run `./scripts/bench-theme.sh --compare --html theme.html` with a new filename and open the offline page in a foreground browser tab. It compares synchronous style resolution in microseconds and the maximum transition count for 480 synthetic words and controls. This CSS test excludes painting and end-to-end window latency.

Run `./scripts/bench-hotkeys.sh` with Bash, Rust and Node.js for a short offline benchmark. Rust compares full and incremental registration in a mock registry for an unchanged save, one edit and a busy key. Brackets count successful removals, successful registrations and failures, in that order. Node.js checks three fields for valid input, aliases that duplicate another shortcut and conflicts with window shortcuts. Each case reports p50 and p95 of batch means over 101 timed batches of 128 after 10 warm-ups. System registration, disk writes, IPC and rendering are excluded.

Run `./scripts/bench-hotkeys.sh --compare` to compare frontend shortcuts at local revision `2cd8d49f1173` with the working tree. Optionally append a trusted local Git revision. The two versions alternate going first, use the same batch counts as above and check every result outside the timer. The first three cases repeat fixed inputs so canonical keys can be reused. The others change one field, change all three on every call, validate and normalize before saving, or convert a keyboard event into a shortcut. Times in µs per operation exclude DOM updates and OS latency.

Run `./scripts/bench-hotkeys.sh --hints [REV]` to compare main-window shortcut hints with a trusted local revision (default `eeb794571caa`). For English, Simplified Chinese and Traditional Chinese, the first line counts new `<kbd>` elements when the saved configuration loads. Five cases then refresh unchanged hints, edit one field, edit all three, change chord lengths, and clear and restore the bindings. The two versions alternate going first for 5 warm-up pairs and 31 timed pairs of 9 refreshes. Each row reports p50/p95 of batch means in µs per refresh and the average number of new keycaps per refresh over a separate warmed cycle. Checks cover both guides, menu fallbacks, the Lens tooltip and speech shortcut. The simulated DOM excludes WebKit layout, painting and native registration.

Run `./scripts/bench-hotkeys.sh --plan [REV]` with Bash, Git and Rust to compare shortcut validation and plan construction before saving. Round five defaults to the local round-four revision `49c1550cb470`. You can specify another trusted local revision. Both versions use the same mock parser across 11 offline cases. They alternate which runs first for 10 warm-up pairs and 101 timed pairs of 128 operations per batch. The benchmark reports p50 / p95 of batch averages in ns/op and parser calls per operation. It checks bindings, the first error and parser counts outside the timer.

Across four Linux runs, median p50 fell from 25.705 to 14.160 ns for unchanged shortcuts (1.82×), from 305.105 to 130.705 ns for one edit (2.33×) and from 375.835 to 83.645 ns for a duplicate in the second slot (4.49×, skipping parsing of the third slot). With identical code on both sides, p50 ratios ranged from 0.90× to 1.01×. Small changes need retesting. Timing excludes the actual plugin parser, OS registration, disk writes and IPC.

**Shortcut round 14** reuses the registration error formatter to append a single slot digit to each validation error prefix. Run `./scripts/bench-hotkeys.sh --plan c6b79ac40c79` for the forward comparison. We ran the same 11 cases serially on Linux CPU 2, then swapped the compiled modules and compared two copies of the candidate as a control. Each setup ran five times. The table shows median p50 in nanoseconds for save preparation. The median reductions across these four failures were 31.88% and 35.82%. The median absolute change in the control was 0.68%.

| Validation failure | Forward, before → after | Swapped, before → after |
|---|---:|---:|
| `alias` | 158.44 → 115.41 (-27.16%) | 163.91 → 111.58 (-31.93%) |
| `reserved` | 145.14 → 103.52 (-28.68%) | 144.52 → 98.82 (-31.62%) |
| `invalid` | 102.88 → 61.73 (-40.00%) | 103.20 → 60.87 (-41.02%) |
| `duplicate` | 114.87 → 74.56 (-35.09%) | 115.64 → 69.72 (-39.71%) |

With the modules swapped, unchanged saves took 11.91% longer at p50 and 9.83% longer at p95. Replacing all three shortcuts took 10.95% longer at p95. With release flags, the median p50 reductions across the four failures were 17.64% and 15.54%. Replacing all three took 3.89% and 2.74% longer at p50, and 14.78% and 8.18% longer at p95. The benchmark uses a mock parser and excludes OS registration and disk writes.

Run `./scripts/bench-hotkeys.sh --apply` to compare with round twelve (`e0d0ae13bbb1`) or append a trusted local revision. Use `--apply --reverse [REV]` to swap the compiled modules and output columns, or `--apply --self` for two copies of the working tree. Each of 64 cases alternates which side runs first for 10 warm-up pairs and 101 timed pairs of 128 calls per side. After each batch, the harness checks the call sequence, errors, save attempts, binding text and registered slots. Timing covers Rust `apply` and a mock registry only. It excludes parsing, OS registration, disk I/O and IPC.

**Shortcut round thirteen** defers building a registration or release error message. If undo also fails, returning `hotkeyRestoreFailed` directly saves one string allocation. We ran five serial trials on Linux CPU 2 and took the median of each percentile of batch averages across trials. Both columns show round twelve → round thirteen in ns per call.

| Case | Forward p50/p95 | Reverse, columns restored p50/p95 |
|---|---:|---:|
| `edit-stuck` | 104.84/107.12 → 89.59/90.99 | 104.45/106.65 → 90.05/91.86 |
| `swap-release-undo` | 107.27/109.62 → 91.78/93.19 | 106.57/110.88 → 91.00/92.33 |
| `swap-rebind-undo` | 136.62/161.88 → 121.04/124.33 | 135.28/160.79 → 120.18/122.37 |
| `clear-undo` | 75.34/76.59 → 60.56/83.17 | 75.73/77.23 → 59.94/61.18 |

Across these four cases, p50 fell in all 40 comparisons. The median reductions were 14.49% and 14.20%, with a median absolute change of 1.18% between identical builds. For `clear-undo`, p95 rose 8.59% forward and fell 20.78% in reverse. Median p50 changes across 25 successful saves were +0.19% and −0.87%. Across all 64 cases, p50 rose in both directions for 17 cases and p95 for 13. The p95 increases for `cycle-disk` were 40.32% and 38.45%.

Three separate trials with release compiler settings yielded median p50 reductions of 16.32% and 17.73% for the four cases. Across all 64, p50 rose in both directions for six cases and p95 for ten. For `edit-disk`, p50 rose 9.43% and 9.84%. For `retry-busy`, p95 rose 91.33% in reverse.

**Shortcut round twelve** (round eleven baseline `263a726aacd3`) changes how Rust builds registration and release errors. Each slot number fits in one digit, so Rust reserves space for the whole message and appends the digit directly. For each of five serial runs on Linux CPU 2, we calculated p50 and p95 from batch averages. The table reports the median across runs for each percentile. Both columns show round eleven → round twelve in ns per call.

| Case | Forward p50/p95 | Reverse p50/p95, columns restored |
|---|---:|---:|
| Missing key already in use | 96.00/99.21 → 54.77/55.87 | 93.66/95.30 → 54.77/56.17 |
| Rebind fails during rotation | 169.24/171.98 → 135.20/136.61 | 172.29/219.78 → 132.54/196.16 |
| Release fails during rotation | 131.37/136.23 → 96.00/97.18 | 132.62/150.23 → 94.36/160.08 |
| Replace all keys | 101.24/105.70 → 101.09/102.34 | 100.85/103.59 → 100.77/102.27 |
| Undo fails after swapping the outer keys | 135.98/143.26 → 136.38/208.27 | 135.84/162.59 → 135.12/201.00 |

In the 12 cases that return a registration or release error directly, p50 fell in all 120 comparisons across both directions. The median p50 reduction across cases was 32.32% forward and 33.44% in reverse. The rotation release failure took 6.56% longer at p95 in reverse. Across all 64 cases, p50 rose in both directions for 11 cases and p95 for 17. When undoing a swap of the outer keys failed, p95 rose by 45.38% and 23.62%. Comparing two copies of the working tree gave p95 changes from −43.93% to +37.25%.

Three separate runs with release compiler settings (`opt-level=s`, full LTO) showed median p50 reductions of 23.47% and 22.82% for the 12 cases. Across all 64 cases, p50 rose in both directions for 3 cases and p95 for 10. The p95 increase on failed undo of the outer swap did not recur.

**Round eleven results** (round ten baseline `9ae2ec36de76`)

Round eleven uses a fixed nine-entry plan when three live and three requested bindings remain after skipping the common prefix and handling simpler edits. The first 14 rows cover rotations, retries, shared slots and moves combined with a new key. The benchmark ran serially on Linux CPU 2. Both columns show round ten → working tree in ns per call. We took p50 and p95 of batch averages within each run, then the median of each reported percentile across ten runs. The ratio divides forward baseline p50 by working-tree p50.

| Case | Forward p50/p95 | Reverse p50/p95, columns restored | Forward ratio |
|---|---:|---:|---:|
| Retry after a partial swap | 71.475/73.195 → 64.785/66.040 | 70.695/72.530 → 64.235/65.605 | 1.103× |
| Save fails on swap retry | 98.270/99.755 → 93.185/95.100 | 97.255/100.425 → 93.265/97.135 | 1.055× |
| Undo fails on swap retry | 120.690/122.770 → 112.275/114.350 | 118.140/153.200 → 112.000/116.970 | 1.075× |
| Rotate three keys | 109.970/111.850 → 101.715/103.315 | 109.620/111.340 → 100.810/102.340 | 1.081× |
| Rotate in reverse | 109.890/112.275 → 101.675/105.710 | 109.700/111.810 → 101.125/103.085 | 1.081× |
| Release fails during rotation | 140.055/142.440 → 132.580/135.980 | 135.980/139.505 → 128.550/132.735 | 1.056× |
| Rebind fails during rotation | 179.175/184.420 → 170.725/215.515 | 177.925/181.790 → 168.335/204.130 | 1.049× |
| Save fails during rotation | 180.775/245.445 → 169.200/194.275 | 179.805/184.340 → 170.410/234.065 | 1.068× |
| All three moved keys remain | 176.280/242.980 → 168.460/239.265 | 174.840/244.980 → 166.620/169.435 | 1.046× |
| Retry with all three keys in place | 64.270/66.780 → 55.865/57.860 | 61.265/62.395 → 55.395/56.690 | 1.150× |
| Move two keys from a layout with a shared slot | 91.980/93.810 → 84.305/85.560 | 91.550/93.145 → 83.875/85.325 | 1.091× |
| Add one key and move two | 110.365/112.555 → 101.595/102.535 | 110.165/112.860 → 101.125/102.540 | 1.086× |
| New and moved keys remain | 222.600/289.220 → 210.865/277.565 | 220.725/297.635 → 210.585/278.190 | 1.056× |
| Conflict before moving keys | 109.810/111.840 → 103.400/105.240 | 109.070/123.425 → 102.730/109.420 | 1.062× |
| Replace all three keys | 111.265/114.235 → 101.360/123.080 | 111.225/113.455 → 100.970/123.620 | 1.098× |
| Release fails during a mixed edit | 140.370/142.595 → 131.875/165.130 | 138.215/197.020 → 130.945/196.860 | 1.064× |
| Rebind fails during a mixed edit | 159.965/171.345 → 152.300/159.030 | 162.510/180.740 → 151.515/217.080 | 1.050× |
| Save fails during a mixed edit | 139.625/146.825 → 131.450/141.660 | 140.130/189.150 → 132.860/146.935 | 1.062× |
| Swap the first two keys | 81.295/82.195 → 80.830/81.925 | 80.630/83.015 → 80.045/81.375 | 1.006× |
| Clear all keys | 68.110/68.695 → 68.340/68.890 | 68.620/69.325 → 67.680/68.390 | 0.997× |
| Change spelling only | 44.285/46.125 → 44.875/46.395 | 44.120/45.260 → 44.325/45.460 | 0.987× |
| Restore a missing key | 40.730/41.545 → 41.195/41.860 | 40.610/41.585 → 41.080/41.780 | 0.989× |
| Remove an extra key | 63.610/64.515 → 64.230/64.945 | 63.490/64.550 → 63.695/64.825 | 0.990× |
| Old key fails to return | 96.515/98.390 → 97.260/99.835 | 96.240/97.840 → 97.060/99.795 | 0.992× |
| Restore the first key | 41.310/59.775 → 41.390/53.595 | 40.645/41.505 → 41.080/41.900 | 0.998× |
| Clear the middle slot | 49.765/67.915 → 49.805/94.475 | 49.170/49.765 → 49.335/49.955 | 0.999× |
| Save fails after adding a key | 61.970/66.430 → 62.710/70.495 | 61.845/63.180 → 62.835/64.270 | 0.988× |
| Release fails during replacement | 103.905/108.450 → 104.220/130.740 | 104.415/106.565 → 104.770/106.445 | 0.997× |

All 14 focus cases had lower p50 in both orders in every run (280/280). Median p95 fell in 13 forward and 12 reverse cases. It rose in both orders on a failed rebind during rotation and in reverse on a failed save during rotation. Across all 64 cases, median p50/p95 fell in 49/40 forward and 54/47 reverse cases. Both percentiles fell in both orders in 32 cases. Replacing all keys raised p95 in both orders. The last eight rows show all cases where p50 rose in both orders, by at most 1.60%. The same-version p50 ratios ranged from 0.979× to 1.012×, so small changes warrant a repeat measurement.

Run `./scripts/bench-result.sh` with Bash, Git and Node.js for a short offline result card benchmark. It alternates the local revision `471d80c95376` and the working tree for 20 warm-up pairs and 101 measured pairs. It reports p50 / p95 in µs for building a 480-word card, refreshing on focus, and replaying 64 simulated frame updates with scrolling after the first chunk. It also checks node counts. The default uses a mock DOM. Run `./scripts/bench-result.sh --html result.html` with a new filename and open the standalone page in a browser to include synchronous layout (5 warm-up pairs and 31 measured pairs). Neither mode measures painting, frame rate or IPC.

Run `./scripts/bench-result.sh --compare` against local revision `403e8ab3f8a3` to time the initial 480-word card, returns from lookup with and without a word list change, return from an explanation, and closing the editor without changes. Lookup requests and word list changes happen outside the timed intervals. Each run checks both texts, word nodes and highlights. Returning to the sentence also checks focus and both scroll positions. Use `./scripts/bench-result.sh --compare --html result.html` to generate the offline layout page for these cases.

Run `./scripts/bench-result.sh --lookup` against local revision `bbb8d8ab84a3` to time a 480-word card from initial build through opening a lookup and returning with or without a word list change. Round-trip p50 and p95 use the sum of the synchronous open and unchanged return times for each sample. The benchmark counts words removed from the original card during lookup and checks highlights, focus and both scroll positions on return. The mock DOM run uses 20 warm-up pairs and 101 timed pairs. Use `./scripts/bench-result.sh --lookup --html result.html` to generate the offline layout page. Both modes exclude real IPC, lookup wait time and painting.

Run `./scripts/bench-result.sh --highlights` against local revision `ee18a6fc631a` to measure a 480-word card with 240 distinct spellings. It times the initial build, a word list refresh while the card is visible, and lookup and return with and without a second list change. It checks every highlight, button identity, focus and both scroll positions. The mock DOM run uses 20 warm-up pairs and 101 timed pairs. Generate an offline layout page with `./scripts/bench-result.sh --highlights --html result.html`. Both modes exclude real IPC, lookup wait time and painting.

Run `./scripts/bench-result.sh --tail` against local revision `4551e834a9f9` to look up the last word on two 480-word cards with 6 and 240 distinct spellings. The final sentence has unique punctuation so the test can verify the exact context and one dictionary request per click. For each card, Node creates two independent pairs of mock pages in opposite orders. Each pair runs 20 warm-ups and 101 timed comparisons, giving 202 samples per version. Use `./scripts/bench-result.sh --tail --html result.html` with a new filename for a two-page layout test in a browser (5 warm-ups and 31 timed comparisons). Both modes exclude real IPC, dictionary response time and painting.

Run `./scripts/bench-result.sh --revisit` against local revision `c57a67a62579` to repeat last-word lookups on the same 480-word card. Each page builds one card per sample set (6 or 240 distinct spellings). It times opening a lookup, returning with and without a word list change, and refreshing the visible 240-spelling card. Node uses two pairs of mock pages in opposite orders, with 100 warm-ups and 101 timed comparisons per pair. Use `./scripts/bench-result.sh --revisit --html result.html` with a new filename for the browser layout test (5 warm-ups and 31 comparisons). Both modes exclude card construction, real IPC, dictionary response time and painting.

For round seven, run `./scripts/bench-result.sh --tail c70b2e941316` to measure new cards and `./scripts/bench-result.sh --revisit c70b2e941316` to repeat lookups on a single card. Both accept `--self` in place of the revision to measure variation within one build. Append `--html result.html` for an offline page. The 480 word buttons went from 960 click and focus handlers to zero. The two containers register four handlers in total at startup.

On Linux x86_64 with Node.js v24.22.1 and a mock DOM, median p50 across seven runs was 301.58 → 300.17 µs for a new card with 6 spellings and 431.15 → 432.45 µs with 240. Opening a lookup on those cards took 22.15 → 21.03 µs and 20.11 → 19.70 µs respectively. On the same card with 240 spellings, a round trip took 25.54 → 25.72 µs. With 6 spellings, returning after a list change took 10.25 → 10.80 µs at p50 and 37.07 → 47.11 µs at p95. Timings varied with page order, so an overall speedup remains unconfirmed.

Round eight uses `./scripts/bench-result.sh --collect` to compare against local revision `8f6fc8d9310e`. Each run repeatedly looks up the last word on a 480-word card and times the return after adding that word to the wordbook. The benchmark resets the list outside the timer and checks deferred highlights, focus, node identity and both scroll positions. Append `--self` for a same-version control or `--html result8.html` to export an offline page.

On Linux x86_64 with Node.js v24.22.1 and a mock DOM, the median p50/p95 times across seven runs were 6.76/20.04 → 6.47/16.57 µs for 6 spellings and 14.88/25.46 → 6.55/9.23 µs for 240. With `./scripts/bench-result.sh --revisit 8f6fc8d9310e`, returning after a full list replacement took 23.28/45.40 → 25.10/49.11 for 240 spellings. These timings cover the return only and exclude collection, real IPC and painting.

Round nine uses `./scripts/bench-result.sh --snapshot` against local revision `0122c6a37db9`. Append `--self` for a same-version control. During a lookup of the last word on a 480-word card, the focus snapshot either confirms a local collection or supplies one new word. Each sample adds the focus handling time to the return time before computing percentiles. Timings exclude list resets, collection events, real IPC and painting.

The table shows median p50/p95 in µs across five baseline-first runs on Linux x86_64 with Node.js v24.22.1 and a mock DOM. Each run uses both page orders with 100 warm-up pairs and 101 timed pairs per order.

| Focus and return to the sentence | 6 spellings | 240 spellings |
|---|---|---|
| Confirm a local collection | 9.79/22.06 → 9.27/19.46 | 23.69/38.22 → 9.55/15.38 |
| Add one word from the snapshot | 9.02/24.32 → 8.75/21.84 | 21.34/31.06 → 8.98/15.31 |

With 240 spellings, p50 fell by 59.7% and 57.9% respectively. Both also fell in all five runs with the order reversed. After a full list replacement, `./scripts/bench-result.sh --revisit 0122c6a37db9` measured 23.35/45.05 → 24.13/53.70 µs for the return alone across five runs in mixed order, with no consistent improvement.

The wordbook filters and sorts the full collection, then displays 40 entries per page. Use ↑ / ↓ to move across pages and Enter to open the editor and all examples. Reopen an entry after changing pages to resume unsaved edits while the wordbook stays open.

Run `node --single-threaded scripts/bench-settings-search.js` to check trilingual search. Each round measures 13 queries with index rebuilding, index reuse and a simulated UI. After 10 warmups, 51 rounds alternate the measurement order and report p50 / p95 of the mean time per query.

`./scripts/bench-settings-search.sh --compare` compares local commit `7a1281fd3031` with the working tree in one process. It also measures a sequence of 24 edits covering typing, backspacing, replacing and clearing text. Both versions use the current markup and trilingual catalog, with constant-time ID lookups for the simulated search controls. The script checks match order, headings, scroll position and result messages outside the timer. Timings exclude layout and painting.

Run `./scripts/bench-settings-search.sh --five` for the fifth comparison against local commit `7a483ec7c570`. It times rebuilding separately from index reuse and UI filtering, then adds 25 edits covering term reordering, full-width input, simplified and traditional Chinese, and recovery from zero matches. For a five-run summary, run the command five times in sequence and take the median of each reported percentile.

Run `./scripts/bench-settings-search.sh --six` for six serial comparisons against local commit `baf3960e1c74`. Each comparison uses fresh simulated pages and alternates which version starts first. Alongside the 13 mixed queries, 24 typing edits and 25 corrections, it checks 12 single-character and clear actions in English and both Chinese scripts. Rebuilding gets 10 warmup rounds. Index reuse and the simulated UI get at least 4,096 warmup queries per sequence. Each row shows the median of six p50 values and six p95 values from 51 timed rounds each, plus how often each percentile fell. The timings exclude layout and painting.

Run `./scripts/bench-settings-search.sh --seven` for seven serial comparisons with local commit `ddf0e5ad4096`. Use `./scripts/bench-settings-search.sh --seven --self` to measure timing variation between two copies of the working tree. Both commands use the same four sequences and 51 timed batches per round as `--six`. The summary reports the middle of seven p50 values and seven p95 values, plus paired counts of faster rounds.

Run `./scripts/bench-settings-search.sh --eight` for eight serial comparisons with local commit `54ef3b3e45b2`. Run `./scripts/bench-settings-search.sh --eight --self` to measure variation between two copies of the working tree. Both commands cover mixed queries, typing, single characters with clearing, and corrections. For each percentile, the summary averages the fourth and fifth values after sorting the eight rounds. The mock UI excludes layout and painting.

In two runs on Linux with Node.js 24.22.1 pinned to CPU 2, median p50 for single-character input and clearing fell from 0.79 and 0.78 to 0.43 µs per query with a reused index. In the simulated UI it fell by 14.6–15.5%. Index rebuilding took 1.2–1.3% longer at p50. The same-version control showed considerable p95 variation. These timings exclude WebView layout and painting.

Run `./scripts/bench-settings-search.sh --nine` for nine serial comparisons with local commit `9cdb91634a3f`. Run `./scripts/bench-settings-search.sh --nine --self` to measure variation between two copies of the working tree. Each round times 51 batches. The summary sorts the nine p50 values and the nine p95 values separately and takes the fifth of each.

In two nine-round runs on Linux with Node.js 24.22.1 pinned to CPU 2, simulated UI p50 fell by 12.1%–14.2% for mixed queries, 9.6%–11.2% for typing, 11.0%–12.6% for single characters and clearing, and 10.8%–12.6% for corrections. The bitset table grew from 5 KiB to 12.5 KiB. Index rebuild p50 rose by 2.2% and 6.8%. In the same-version control, simulated UI p95 changes ranged from −13.6% to +23.7%. Timings exclude layout and painting.

Run `./scripts/bench-settings-search.sh --ten` for ten serial comparisons with local commit `2be5e746c472`. Run `./scripts/bench-settings-search.sh --ten --reverse` to time the working tree first in the opening pair, or `./scripts/bench-settings-search.sh --ten --self` to compare two copies of the working tree. Each round times 51 batches. For p50 and p95 separately, the summary averages the fifth and sixth sorted values across ten rounds. Two new mock UI cases include index construction. One starts with a fresh filter for each initial character. The other starts with a fresh filter once per 24 edits.

On Linux with Node.js 24.22.1 pinned to CPU 2, first-input p50 fell by 15.6%–17.1% across the two starting orders. The median time per edit over 24-edit batches fell by 4.9%–5.4%. Mixed rebuild p50 fell by 13.7%–17.9%. With a reused index, typing p95 rose by 11.7% and 46.7%. First-input p95 differed by 20.0% in the same-version control. These runs use warmed scripts and a mock DOM. They exclude app startup, layout and painting.

Run `./scripts/bench-settings-search.sh --eleven` for 11 serial comparisons with local commit `ec162ddcce68`. Run `./scripts/bench-settings-search.sh --eleven --reverse` to time the working tree first in the first pair, or `./scripts/bench-settings-search.sh --eleven --self` to compare two copies of the working tree. Each round measures 51 batches. Sort the 11 p50 values and the 11 p95 values separately and take the sixth of each.

On Linux with Node.js 24.22.1 pinned to CPU 2, batching static labels and reusing term matches reduced first-input p50 by 12.5% and 15.5% in the two starting orders. All 22 rounds improved. With an existing index, typing p50 fell by 12.0% and 17.0%. Including index construction, p50 of the average time per edit in a 24-edit sequence fell by 2.7% and 2.8%. Single-character UI p95 rose by 22.0% in the first order and fell by 4.1% in the reverse order. First-input p95 differed by 15.0% even between identical copies. These short runs use warmed scripts and a mock DOM. They cannot establish a consistent improvement in tail latency or real rendering time.

Run `./scripts/bench-settings-search.sh --twelve` against local commit `ff2211042e8c`. Append `--reverse` to start the first pair with the worktree or `--self` to compare two copies of the worktree. Each run uses the same 11 scenarios for 12 serial rounds of 51 batches. For each percentile, p50 and p95, average the sixth and seventh sorted round values.

On Linux with Node.js 24.22.1 on CPU 2, simpler parsing of common one- and two-word queries reduced p50 for consecutive edits on a reused index from 0.46 to 0.34 µs in forward order and from 0.44 to 0.32 µs in reverse order. All 24 rounds improved. The same-code control measured 0.31 → 0.30 µs. Mock UI p50 for edits fell by 10.7% and 14.3%, or 2.2% and 2.1% including index construction. First-input p50 rose by 0.7% and 0.8%, and single-character UI p95 rose by 10.4% and 4.6%. Mixed-query p95 on a reused index rose by 17.6% in forward order and fell by 20.9% in reverse order. Percentages use timings rounded to two decimals. The benchmark excludes real layout and paint.

The Rust benchmark below times reset previews and confirmed disk writes separately, with a synthetic import before each reset.

Run `./scripts/bench-settings.sh` with Bash, Rust and cached Serde dependencies. It runs offline tests and reports p50 / p95 in µs over 101 measurements after 10 warmups per case. Encoding, preview and unchanged settings are in memory. Export, applying changes and Lens edits include synced writes to isolated temporary files. Verification, IPC, Finder and rendering are outside the timings.

Run `./scripts/bench-settings.sh --compare` with Bash, Git and Node.js to compare local commit `8e7fc62926f6` with the working tree. Use `--compare --reverse` to swap sides, append a compatible commit ID to either command to change the baseline, or use `--self` for two independent copies of the working tree. Both sides preload the scripts. The first nine cases each run twice, reversing window creation order. Each run alternates execution order for 72 warmup pairs and 60 timed pairs, yielding 120 timed pairs per case.

Cases cover an unchanged preview, previewing and discarding changes to four selects, confirming one change and cycling through all three languages with 1 or 12 profiles, and changing or reverting the Lens font size. A ninth case measures the first language change after reopening Settings with 12 profiles for each sample. Preview and discard include clearing the list. Confirmation measures only the button handler, excluding the time to reopen Settings and load profiles. Lens timings average 16 operations per batch. The simulated DOM uses synthetic settings and checks localized labels, OCR order, focus and both profile menus outside the timings. It skips the 350 ms wait, real IPC, disk writes, layout and painting.

Run `./scripts/bench-settings.sh --nine` to compare local commit `9266ced06e42` with the worktree, `./scripts/bench-settings.sh --nine --reverse` to swap sides, or `./scripts/bench-settings.sh --nine --self` to compare two copies of the worktree. The first two commands also accept a compatible commit ID at the end. Each command runs nine fresh Node.js processes in sequence with the sampling above. Case ten opens a fresh English window with 12 profiles for each sample and imports Simplified Chinese. Each of two passes warms up 3 pairs and times 12. Timing includes initial translation binding and excludes window creation and preview.

For cycling with one profile and switching after reopening Settings, the report also groups each side by whether it ran first or second in a pair. Each group reuses 60 samples per side across both window creation orders and all three language transitions. The last output column B<A counts rounds where the right side was strictly faster, before rounding. The table shows the medians of the per-round p50/p95 values in µs. Both comparison columns show baseline → worktree. A/A shows left → right. Measurements used Node.js 24.22.1 on Linux pinned to CPU 2.

| Case | Forward | Reversed | A/A |
|---|---:|---:|---:|
| Unchanged preview | 5.69/16.38 → 5.90/14.71 | 5.75/11.02 → 6.63/14.99 | 5.82/11.52 → 5.47/11.16 |
| Confirm one change, 1 profile | 4.88/9.24 → 4.87/10.56 | 4.97/12.84 → 4.76/10.54 | 4.92/10.13 → 4.81/11.00 |
| Confirm one change, 12 profiles | 4.52/7.26 → 4.46/8.15 | 4.48/7.52 → 4.54/8.84 | 4.38/7.44 → 4.45/7.68 |
| Cycle languages, 1 profile | 95.33/370.69 → 85.46/316.87 | 98.55/486.64 → 80.87/171.77 | 80.65/231.06 → 90.25/490.10 |
| 1 profile, ran first | 88.18/582.10 → 79.43/271.88 | 92.25/389.83 → 75.05/138.11 | 76.44/214.84 → 85.82/490.10 |
| 1 profile, ran second | 99.22/289.55 → 87.69/209.17 | 103.31/739.65 → 86.62/246.14 | 82.21/231.06 → 94.05/303.69 |
| Cycle languages, 12 profiles | 112.41/243.56 → 101.24/211.67 | 108.15/222.09 → 96.05/165.93 | 102.70/205.11 → 103.50/220.00 |
| Lens font size | 2.42/3.10 → 2.43/3.22 | 2.42/3.11 → 2.42/3.16 | 2.46/3.67 → 2.48/3.93 |
| Revert Lens font size | 1.00/1.14 → 1.00/1.14 | 1.00/1.13 → 0.99/1.12 | 1.01/1.22 → 0.98/1.12 |
| Preview and discard four changes | 19.19/34.15 → 19.53/34.97 | 19.52/34.07 → 19.52/36.34 | 21.34/48.61 → 21.68/53.74 |
| Switch after reopening Settings, 12 profiles | 138.07/337.29 → 122.27/221.78 | 124.12/295.88 → 113.08/196.70 | 119.15/227.64 → 120.66/248.52 |
| After reopening, ran first | 127.94/227.30 → 112.34/174.58 | 118.15/321.87 → 108.09/169.91 | 115.85/216.91 → 122.58/228.37 |
| After reopening, ran second | 144.61/445.45 → 127.53/230.37 | 126.74/212.18 → 117.56/216.72 | 126.57/222.09 → 120.63/226.31 |
| First switch in a fresh window, 12 profiles | 1947.88/2472.36 → 1922.55/2946.36 | 1928.35/2689.36 → 1923.71/2672.82 | 1903.74/3446.81 → 1967.59/3862.82 |

With 12 profiles, p50 fell by 9.9–11.2% for cycling languages and by 8.9–11.4% for switching after reopening. In both cases the worktree was faster in all nine forward rounds. The baseline never beat the worktree in reverse. A/A differences were at most 1.3%. After reopening, p95 fell by 23.2–47.2% when running first. When running second it fell by 48.3% forward and rose by 2.1% in reverse.

For one profile the A/A gap in cycling p95 reached 112.1%. Fresh-window p95 rose by 19.2% forward and fell by 0.6% in reverse. Unchanged preview p50 rose by 3.7–15.3% and confirming one change with 12 profiles raised p95 by 12.3–17.6%. These simulated DOM results cannot establish an app-wide speedup or consistently lower tail latency.

Run `./scripts/bench-settings.sh --ten` for ten rounds against local commit `7f1436409d6e`. Use `./scripts/bench-settings.sh --ten --reverse` to swap sides or `./scripts/bench-settings.sh --ten --self` to compare two copies of the worktree. The first two commands accept a compatible commit ID. Each round runs in a fresh process with the round nine sampling schedule. The report also splits unchanged previews and single changes with 12 profiles by which side ran first in each pair. Two more cases time a preview with four OCR languages in the same order and a blocked confirmation after editing the sampling interval from `800` to `0800`.

Sort the ten p50 and p95 values separately and average the fifth and sixth values of each. Both comparisons show baseline → worktree in µs. A/A shows left → right. The script counts B<A using unrounded values in the original column order. These runs used Linux x86_64 and Node.js 24.22.1 on CPU 2.

| Case | Forward | Reversed | A/A |
|---|---:|---:|---:|
| Unchanged preview | 5.74/12.24 → 4.84/10.53 | 6.99/18.77 → 4.99/17.32 | 4.94/12.53 → 4.86/9.97 |
| Unchanged preview, ran first | 6.13/10.68 → 4.76/9.39 | 6.70/22.74 → 4.88/14.51 | 4.88/12.74 → 4.75/8.35 |
| Unchanged preview, ran second | 5.64/12.89 → 4.87/10.20 | 7.04/16.14 → 5.55/16.50 | 4.97/11.11 → 5.07/10.17 |
| Confirm one change, 1 profile | 5.10/10.51 → 4.90/10.87 | 5.54/11.11 → 4.92/11.87 | 5.10/9.35 → 5.03/12.37 |
| Confirm one change, 12 profiles | 4.55/7.95 → 4.58/7.36 | 4.50/7.85 → 4.54/7.63 | 4.53/7.97 → 4.53/8.98 |
| Confirm with 12 profiles, ran first | 4.31/7.58 → 4.25/6.92 | 4.21/7.33 → 4.24/6.60 | 4.30/7.80 → 4.37/9.27 |
| Confirm with 12 profiles, ran second | 4.65/7.33 → 4.73/7.36 | 4.68/9.19 → 4.67/8.99 | 4.67/8.48 → 4.75/7.65 |
| Cycle languages, 1 profile | 87.50/195.15 → 87.84/404.87 | 88.32/437.97 → 88.96/195.80 | 86.47/174.33 → 87.36/498.55 |
| 1 profile, ran first | 85.36/140.61 → 85.46/404.87 | 86.06/437.97 → 87.20/131.57 | 83.09/127.32 → 84.00/484.18 |
| 1 profile, ran second | 95.36/208.50 → 95.31/255.86 | 94.54/244.94 → 96.94/258.61 | 94.11/187.44 → 94.31/228.40 |
| Cycle languages, 12 profiles | 101.50/214.68 → 100.95/212.80 | 104.21/227.53 → 105.34/212.77 | 91.80/170.32 → 92.79/171.00 |
| Lens font size | 2.44/3.14 → 2.48/3.26 | 2.45/3.29 → 2.42/3.24 | 2.42/3.10 → 2.48/3.28 |
| Revert Lens font size | 1.02/1.15 → 1.02/1.18 | 1.03/1.24 → 1.03/1.50 | 1.00/1.16 → 1.01/1.11 |
| Preview and discard four changes | 19.93/39.45 → 18.79/35.92 | 19.60/34.74 → 18.52/36.41 | 18.39/30.16 → 18.50/33.24 |
| Switch after reopening Settings, 12 profiles | 116.51/193.49 → 120.40/180.88 | 118.06/211.81 → 117.04/217.19 | 109.99/199.65 → 111.80/202.56 |
| After reopening, ran first | 111.36/174.38 → 114.99/166.43 | 112.03/185.51 → 112.33/190.36 | 107.98/196.03 → 109.26/202.12 |
| After reopening, ran second | 127.36/193.73 → 126.75/206.37 | 120.37/225.06 → 121.76/233.86 | 112.17/215.39 → 112.72/207.31 |
| First switch in a fresh window, 12 profiles | 1795.49/2683.75 → 1797.24/2507.12 | 1935.50/2677.91 → 1931.08/2884.55 | 1847.31/2468.47 → 1779.08/2433.12 |
| Same order for four OCR languages | 3.97/4.61 → 3.76/4.11 | 3.90/5.23 → 3.72/4.45 | 3.78/4.52 → 3.81/5.26 |
| Draft blocked at confirmation, 12 profiles | 3.34/3.65 → 3.37/3.71 | 3.38/3.82 → 3.35/3.73 | 3.35/3.86 → 3.39/3.86 |

Across the two orders, p50 fell by 15.7–28.6% for unchanged previews, with gains in both positions. It fell by 4.6–5.3% for equal four-language OCR lists and by 5.5–5.7% for previewing and discarding four changes. For all three cases the worktree had a lower p50 in all ten rounds in both orders.

For confirmation with 12 profiles, p50 rose by 0.7–0.9% and p95 fell by 2.8–7.4%, with a 12.7% A/A gap in p95. With one profile, confirmation p95 rose by 3.4–6.8%. Cycling languages with one profile raised p95 by 107.5% forward and lowered it by 55.3% in reverse, with a 186.0% A/A gap. The simulated DOM measurements leave overall tail latency inconclusive. Timings exclude real IPC, disk writes, layout and painting.

Run `./scripts/bench-settings.sh --eleven` against local commit `542dbd6cf45a`, `./scripts/bench-settings.sh --eleven --reverse` to swap sides, or `./scripts/bench-settings.sh --eleven --self` for two worktree copies. The first two accept a local commit as the last argument. Sampling follows the ten-round run. Single-profile confirmations now also have separate rows for each execution position. Two new cases cover a pending auto-hide edit that blocks preview and a preview followed by confirmation of an auto-copy change. The combined case adds the two timings for each transfer before computing percentiles.

The table reports microseconds on one Linux x86_64 core with Node.js 24.22.1 and a simulated DOM. Each mode runs 11 processes in sequence. Sort p50 and p95 separately and take the sixth of each. Both orders show baseline → worktree. A/A shows left → right. The script counts B<A using unrounded values in the original column order. Timings exclude real IPC, disk writes, layout and painting.

| Case | Forward | Reversed | A/A |
|---|---:|---:|---:|
| Unchanged preview | 4.93/12.83 → 3.89/11.45 | 4.71/11.95 → 3.71/12.23 | 3.73/9.42 → 3.73/7.72 |
| Unchanged preview, ran first | 4.82/12.75 → 3.67/9.96 | 4.57/8.77 → 3.65/9.08 | 3.65/9.08 → 3.66/7.27 |
| Unchanged preview, ran second | 5.11/13.33 → 4.04/10.66 | 4.88/14.47 → 3.79/12.23 | 3.78/9.42 → 3.85/8.18 |
| Confirm one change, 1 profile | 5.17/12.26 → 5.29/15.19 | 5.07/13.42 → 4.87/9.37 | 4.77/11.85 → 4.67/12.40 |
| Confirm with 1 profile, ran first | 4.42/9.13 → 4.79/11.77 | 4.68/11.59 → 4.00/8.39 | 4.06/11.26 → 4.34/12.12 |
| Confirm with 1 profile, ran second | 6.24/13.09 → 5.85/17.29 | 5.29/12.69 → 5.25/10.39 | 6.03/12.19 → 4.80/12.76 |
| Confirm one change, 12 profiles | 4.61/8.83 → 4.18/8.02 | 4.53/12.76 → 4.22/11.18 | 4.01/7.39 → 4.03/6.79 |
| Confirm with 12 profiles, ran first | 4.25/6.80 → 3.81/7.39 | 4.19/12.83 → 3.83/7.73 | 3.80/6.35 → 3.79/6.42 |
| Confirm with 12 profiles, ran second | 4.86/12.02 → 4.58/8.11 | 4.70/11.69 → 4.53/17.64 | 4.15/7.43 → 4.18/7.33 |
| Cycle languages, 1 profile | 94.08/263.27 → 91.75/532.52 | 89.51/482.77 → 87.99/183.82 | 90.39/161.83 → 89.70/463.95 |
| 1 profile, ran first | 86.63/235.24 → 85.89/516.22 | 84.00/482.77 → 82.94/152.42 | 84.86/137.00 → 86.06/463.95 |
| 1 profile, ran second | 96.20/270.35 → 96.78/296.71 | 93.51/230.47 → 92.90/239.98 | 93.61/191.78 → 92.74/149.46 |
| Cycle languages, 12 profiles | 91.85/192.36 → 96.32/227.84 | 97.69/194.57 → 92.19/221.57 | 91.19/173.46 → 91.62/170.94 |
| Lens font size | 2.45/3.21 → 2.46/3.30 | 2.45/3.55 → 2.44/3.30 | 2.42/3.13 → 2.48/3.25 |
| Revert Lens font size | 1.00/1.20 → 1.01/1.12 | 0.99/1.24 → 0.99/1.27 | 1.00/1.28 → 1.01/1.16 |
| Preview and discard four changes | 24.39/43.16 → 22.73/35.09 | 18.34/32.38 → 16.30/29.16 | 16.14/28.92 → 16.13/28.75 |
| Switch after reopening Settings, 12 profiles | 127.40/317.60 → 121.64/299.46 | 111.20/249.31 → 113.07/237.66 | 112.31/194.84 → 114.42/189.21 |
| After reopening, ran first | 117.67/295.13 → 115.25/256.06 | 106.01/219.99 → 107.86/195.72 | 109.86/169.00 → 113.57/179.77 |
| After reopening, ran second | 133.94/350.98 → 127.92/300.11 | 114.60/257.52 → 117.91/244.43 | 113.90/186.90 → 114.30/195.42 |
| First switch in a fresh window, 12 profiles | 1405.85/2158.56 → 1417.07/2690.03 | 1395.77/2388.29 → 1344.50/2073.21 | 1284.44/1762.10 → 1326.92/1776.68 |
| Same order for four OCR languages | 3.72/5.31 → 2.75/4.37 | 3.77/5.69 → 2.76/4.57 | 2.69/3.12 → 2.68/3.04 |
| Draft blocked at confirmation, 12 profiles | 3.31/5.65 → 2.72/3.11 | 3.27/4.18 → 2.73/4.30 | 2.78/3.23 → 2.73/3.21 |
| Draft blocked at preview, 1 profile | 4.54/5.76 → 3.74/4.34 | 4.59/8.33 → 3.74/6.30 | 3.68/4.22 → 3.69/4.12 |
| Preview and confirm one change, 1 profile | 9.69/13.37 → 8.02/10.54 | 9.71/19.15 → 8.07/10.93 | 8.15/12.68 → 8.18/11.63 |

Across the two orders, p50 fell by 16.9–17.2% for preview plus confirmation with one profile, 17.6–18.5% for a blocked preview and 6.8–9.3% for confirmation with 12 profiles. Confirmation alone with one profile rose by 2.3% forward and fell by 3.9% in reverse at p50. When cycling languages with one profile, p95 rose by 102.3% forward and fell by 61.9% in reverse, with a 186.7% A/A gap. With 12 profiles, cycling p95 rose by 13.9–18.4% across both orders. These results are specific to the simulation and need checking in WKWebView.

**Settings sync, round 12.** We reverted a trial that gave each of the 13 preferences its own comparison function with named property reads. With four OCR languages in the same order, p50 rose in all 12 rounds in each direction. The median paired increases were 8.17% and 7.59%, against 1.04% median absolute variation in A/A. The p95 increases were 19.06% and 6.20% (9 and 11 slower rounds, A/A 1.47%). Ordinary unchanged previews also took 1.86% and 1.62% longer at p50. The original loop is back in place.

Run `./scripts/bench-settings.sh --twelve` to compare local commit `cea3888d28ff` with the worktree, `./scripts/bench-settings.sh --twelve --reverse` to swap sides, or `./scripts/bench-settings.sh --twelve --self` for two copies of the worktree. This keeps the previous 24 rows and sample counts and adds a preview and discard of an opacity change from 90% to 75%. Each group runs 12 processes in sequence. The table shows the trial before rollback on one Linux core with Node.js 24.22.1 and a simulated DOM. Each p50/p95 value in µs averages the sixth and seventh sorted measurements. Both orders show baseline → candidate. A/A shows candidate A → B. Percentages are medians of unrounded per-round changes. Reruns use the current worktree after rollback.

| Case | Forward | Reversed | A/A |
|---|---:|---:|---:|
| Unchanged preview | 3.87/11.08 → 3.86/11.41 | 3.95/9.61 → 3.99/12.48 | 3.80/11.68 → 3.76/9.39 |
| Preview and discard four changes | 17.09/31.23 → 17.27/33.90 | 16.80/30.85 → 17.02/35.05 | 16.75/30.21 → 16.51/28.79 |
| Same order for four OCR languages | 2.72/4.06 → 2.96/4.30 | 2.74/3.15 → 2.95/3.39 | 2.91/3.41 → 2.93/3.39 |
| Preview and confirm one change, 1 profile | 8.28/11.33 → 8.39/10.90 | 8.28/10.54 → 8.59/11.10 | 8.41/11.34 → 8.38/11.37 |
| Preview and discard only an opacity change | 6.40/10.16 → 6.42/9.10 | 6.37/8.53 → 6.50/9.04 | 6.33/9.02 → 6.32/10.03 |

Run `./scripts/bench-settings.sh --font-size` to compare Lens font controls with local commit `9a90b7d86453`. Append a compatible commit ID, use `--font-size --reverse` to swap the order, or use `--font-size --self` to compare two copies of the worktree. Cases cover one click, four clicks in one direction, 11 clicks from 14 to 36 px or back, an increase followed by a decrease, another increase at the upper limit and a reversal during a save. Each sample averages 16 operations. A virtual clock skips the wait. Timing includes early callbacks and simulated saves. The benchmark checks preview updates, cache keys and values, and the 350 ms delay after the last effective change.

Lens reuses CSS strings for previously displayed sizes and skips formatting unchanged opacity when confirming a save. Across five runs on Linux x86_64 with Node.js v24.22.1, median p50/p95 times in µs fell from 3.10/4.69 to 2.54/4.08 for one click, from 5.00/6.61 to 4.31/5.79 for four clicks and from 7.55/11.01 to 6.88/9.14 for 11 clicks. All three p50s also fell in reverse order. For an increase followed by a decrease, p95 rose slightly in the original order and fell in reverse order. Timing excludes real IPC, disk access, layout and painting.

Run `./scripts/bench-tts.sh` offline with Bash and Node.js. Use `./scripts/bench-tts.sh REV` to compare a trusted, compatible local commit (A) with the worktree (B), or `./scripts/bench-tts.sh --self` to estimate noise with two copies of the worktree. Run `./scripts/bench-tts.sh --reverse REV` to swap loading and timing order, with the worktree as A and the commit as B. Each side uses its own queue, language detector and main window code with the same current page, locale data and mock speech engine.

Nine rotating queue cases cover a short sentence, two 64-segment multilingual passages with and without quotes, three 8,000-character passages (repeated Han, varying endings and mixed Han, Hangul and kana), sparsely punctuated clauses, English prose and long words with a space at UTF-16 unit 221. The queue rotates cases every two pairs. A separate table of contents test uses 16 lines with 96 dots between each title and page number. Two more multilingual cases use 64 lines each. One separates punctuated sentences with CRLF. The other uses LF between list items that start with an icon and omit final punctuation. Technical English and Chinese lists each contain 36 segments. Both cases require an earlier separator because UTF-16 units 213–220 contain none. Separate **Read translation** clicks cover a 64-segment result targeting Japanese and an 8,000-character Traditional Chinese result. Each case and version warms up for 10 pairs, then alternates cold reads and replays for 101 timed pairs. The script reports first submission and full-run p50 / p95 in µs. It checks text, language, order and callback cleanup after timing. The three 37-segment passages require 2, 37 and 37 cold language checks in the worktree. All queue replays require zero. Times exclude translation, rendering, audible startup and playback.

Round fourteen uses a Chinese walking tour with circled numbers ①–⑳ marking 20 steps. Each internal full stop directly precedes the next number. We reverted the first version, which added those numbers to the general character set, after first-pass p50 rose in all 10 comparisons for 5 other cases. The retained change skips a grapheme lookup only when a simple character precedes a circled number at the cut. First-pass lookups for the tour fell from 19 to 0.

On one pinned Linux x86_64 core with Node.js v24.22.1, we compared against `39097ca22d7f` in 5 forward and 5 reverse trials. We also ran 5 comparisons between two copies of the retained version. Mock first-pass total p50 (µs) was 24.33 → 10.56 in forward order and 23.96 → 11.39 in reverse. Median reductions calculated per pair were 56.6% and 52.3%, versus 0.2% median absolute variation between identical builds. Replay p50 was 4.25 → 4.19 and 4.26 → 4.18 µs.

Some timings regressed. First-pass p95 for dot leaders rose by 14.6% and 28.3%, with 26.8% same-version variation. Mixed-text replay p95 rose in all 10 comparisons, by 1.7% and 14.4% in the two orders. First-pass p95 for the Japanese result button fell by 44.6% in forward order and rose by 89.9% in reverse. These short runs exclude audible startup on a device.

Round thirteen adds 64 Japanese station announcements. Each internal sentence break precedes halfwidth katakana or a halfwidth quotation mark. First-pass grapheme lookups fell from 63 to zero. The queue still checks the grapheme boundary before a halfwidth voicing or semi-voicing mark.

We ran the mock on one pinned CPU core under Linux x86_64 with Node.js v24.22.1. Each cell gives the median of the indicated percentile across five short runs for the full first pass, in microseconds. Both orders show baseline `41d73ca61ff9` → round thirteen. The same-version column compares copies A → B of round thirteen.

| Case | Forward p50 | Forward p95 | Reverse p50 | Reverse p95 | Same version p50 |
|---|---:|---:|---:|---:|---:|
| Halfwidth kana | 80.45 → 30.68 | 105.66 → 43.38 | 80.37 → 28.30 | 105.20 → 45.25 | 26.92 → 27.94 |
| Route flags | 66.07 → 67.45 | 80.59 → 81.60 | 66.02 → 68.96 | 82.40 → 86.41 | 69.66 → 70.40 |
| Quotes | 29.77 → 35.86 | 65.69 → 68.87 | 36.04 → 29.52 | 66.23 → 81.85 | 31.45 → 30.39 |
| Result JA | 167.11 → 169.17 | 428.58 → 362.79 | 165.02 → 165.60 | 354.20 → 693.11 | 168.70 → 168.56 |

First-pass p50 for halfwidth kana fell by 61.9% in forward order and 64.8% in reverse. Both first-pass p50 and p95 fell in all ten comparisons. Replay p50 was 11.03 → 11.07 µs in forward order and 11.08 → 11.00 µs in reverse. Replay p95 rose in both orders (14.14 → 19.15 and 15.24 → 15.34 µs).

First-pass p50 for route flags rose by 2.1% and 4.5% respectively. Mixed text had higher replay p95 in all ten comparisons. First-pass p95 for the Japanese result button rose in all five reverse runs and fell in four forward runs. Two identical copies measured 617.37 → 348.07 µs for that percentile. Load and timing order matter here. Actual speech onset still needs testing on a device.

Round twelve adds two cases. The inline icons case uses 64 Chinese, Japanese and Korean sentences. Each sentence starts with an icon, with no space between sentences. The route flags case alternates between Japanese and Korean across 36 long clauses. Each internal break falls between a fullwidth comma and a flag. First-pass grapheme lookups fell from 63 and 35 respectively to zero. The queue still consults the grapheme segmenter for cuts inside joined emoji, skin tone sequences and flags.

We compared against `67413a28b5ab` on one pinned CPU core under Linux x86_64 with Node.js v24.22.1. Each cell shows total time for the first pass through the mock queue in microseconds, using the median of each percentile across three short runs. Both orders show baseline → round twelve. The same-version column compares two copies of round twelve.

| Case | Forward p50 | Forward p95 | Reverse p50 | Reverse p95 | Same version p50 |
|---|---:|---:|---:|---:|---:|
| Inline icons | 70.96 → 34.52 | 96.01 → 60.45 | 71.61 → 37.62 | 90.95 → 50.57 | 36.74 → 34.46 |
| Route flags | 92.14 → 67.95 | 126.38 → 103.76 | 92.70 → 67.20 | 107.19 → 83.12 | 69.25 → 69.16 |
| Prose | 20.70 → 21.06 | 43.39 → 39.08 | 20.29 → 20.50 | 42.98 → 39.68 | 20.76 → 21.45 |
| Long words | 36.14 → 36.65 | 87.41 → 83.91 | 35.06 → 36.32 | 88.01 → 95.62 | 36.83 → 38.27 |
| Result TW | 75.71 → 75.87 | 179.74 → 154.28 | 73.02 → 75.28 | 141.10 → 147.61 | 72.32 → 72.39 |

First-pass p50 fell by 51.4% in forward order and 47.5% in reverse for inline icons, and by 26.3% and 27.5% for route flags. Both p50 and p95 fell in all six comparisons for each case. Comparing the three-run medians in both orders, the largest replay p50 difference was 0.43 µs. English prose, long words and the Traditional Chinese result button showed small first-pass p50 increases in both orders, up to 3.6%. The two copies differed by 3.9% for long words. These timings cover mock overhead only. Audible startup latency still requires device testing.

Round eleven adds two 64-segment cases. Spaced text cycles through tabs, no-break spaces, narrow no-break spaces and ideographic spaces after sentence punctuation. Fullwidth labels use Japanese and Chinese sentences starting with fullwidth digits or letters, with no spaces between sentences. Both cases reduced grapheme lookups from 63 to zero per cold read. Complex boundaries such as combining marks still use the segmenter.

We compared against `99c4c9bdcc32` on one pinned CPU core under Linux x86_64 with Node.js v24.22.1. Each cell gives the median of three runs for the indicated full-run cold percentile in µs. Both orders show baseline → round eleven. The control shows round eleven A → B.

| Case | Forward p50 | Forward p95 | Reversed p50 | Reversed p95 | Control p50 |
|---|---:|---:|---:|---:|---:|
| Spaced text | 66.23 → 31.92 | 85.32 → 44.24 | 66.10 → 31.73 | 80.73 → 49.34 | 34.57 → 31.29 |
| Fullwidth labels | 66.88 → 28.95 | 82.95 → 40.77 | 66.32 → 30.90 | 83.96 → 33.48 | 31.79 → 26.60 |
| CRLF sentences | 36.24 → 33.11 | 74.29 → 47.51 | 32.31 → 35.50 | 47.34 → 50.16 | 36.48 → 33.29 |
| LF list | 34.76 → 32.72 | 47.07 → 48.81 | 31.83 → 34.62 | 41.48 → 49.08 | 36.83 → 33.99 |
| Varied CJK | 35.73 → 35.90 | 64.18 → 64.90 | 35.49 → 36.37 | 71.95 → 64.63 | 35.71 → 35.22 |

Cold p50 fell by 51.8% and 52.0% for spaced text and by 56.7% and 53.4% for fullwidth labels in forward and reversed order, respectively. Replay p50 changed by at most 0.04 µs in both cases. The fullwidth control showed a 16.3% difference in p50. Both line-break cases changed direction with run order, and varied CJK showed a small p50 increase in both orders. These measurements cover mock queue overhead. Audible startup still needs device testing.

In round ten we compared the worktree with `c0be41225a8e` on Linux x86_64 with Node.js v24.22.1, running five times in each order. The table shows the median of each full-run cold percentile (p50 / p95 in µs). Both percentiles fell in all ten comparisons for both cases.

| Case | Baseline | Worktree | p50 reduction | Reversed p50 reduction |
|---|---:|---:|---:|---:|
| Technical English | 76.05 / 103.19 | 30.32 / 43.55 | 60.1% | 59.9% |
| Chinese lists | 106.38 / 135.69 | 54.55 / 76.09 | 48.7% | 42.7% |

Replays and other cases showed no consistent gains. Full-run cold p95 for clauses was 76.28 → 93.06 µs in the original order and 80.54 → 76.49 µs in reverse. Full-run replay p95 for the Japanese translation button was 283.74 → 539.35 µs in the original order, 522.65 → 329.84 µs in reverse and 303.25 → 649.09 µs with two copies of the worktree.

Run `./scripts/bench-dictionary.sh` offline with Bash and `rustc`. The default short terms cover exact hits, normalized hits, missing words in a supported target language and a target language absent from the pack. Use `--long` for the first three cases with longer terms and phrases across all five targets, mixing East Asian scripts and English. Use `--skew` to prepend one 8 KiB comment to the short pack. This keeps entries and queries identical so you can check how the header affects index allocation.

These three modes use 1,000, 20,000 and 100,000 synthetic entries. The `--gloss` mode adds 344 bytes of mixed Chinese and English text to each short term’s definition. It runs at 1,000 and 20,000 entries to stay within the 16 MiB limit. After one warm-up, 21 loads measure reading a cached file, validation and indexing in µs. Each lookup pass warms up for five batches and times 101 batches of 128 queries. Lookup percentiles use the mean ns per query in each batch. The script reports p50/p95, verifies results outside timing and excludes IPC, rendering and network requests.

Run `./scripts/bench-dictionary.sh [--long | --skew | --gloss | --ocr | --mixed] [REV | --reverse REV | --self]`. For example, `./scripts/bench-dictionary.sh --mixed 99c4c9bdcc32` compares round eleven (A) with the working tree (B). Use `--mixed --reverse 99c4c9bdcc32` to swap A and B. Choose a trusted, compatible local commit for REV. Use `--self` to measure variation with identical working tree sources. Both versions use identical files and queries in one process, alternating which runs first on every load and query batch. Two lookup passes load the packs in opposite orders and pool 202 timed batches per version. Omit the comparison argument to run one pass on the working tree without Git.

**Offline dictionary round 15 · Reverted the first special byte lookup**

When loading TSV files, `plain_prefix_len` tried to locate the first byte requiring inspection in each 8-byte block to avoid rescanning its prefix. We ran 5 trials per order on identical inputs against `2f194cb006fe`, plus 5 trials comparing two copies of the candidate. Figures are medians of paired percentage changes. Both orders show the change from baseline to candidate.

With 1,000 `--mixed` entries, warm load p50 changed by −0.37% and −1.20% in the original and reversed orders. The candidate was faster in 3/5 and 5/5 trials. The median absolute change between identical copies was 0.60%. Neither order cleared the required reduction of more than 5%. At 20,000 entries, warm load p50 changed by −2.11% and −3.10%, while exact lookup p50 rose by 7.88% and 5.38% (slower in 5/5 and 3/5 trials). With 20,000 `--gloss` entries, warm load p50 rose by 0.68% and 0.91%. We restored the original code and counted no speedup.

**Offline dictionary round 14 · Reverted the change to space collapsing**

After a repeated space or a UTF-8 lead byte that needed further checks, `normalize` reused the previous folded byte and kept the write position unchanged for repeated spaces. Using `715b5538ebb3` as the baseline, we ran 5 trials per comparison on identical inputs. We tested both orders and compared the candidate with itself. Figures are medians of paired time changes. Negative values mean faster queries.

With 1,000 entries, p50 for normalized `--ocr` queries changed by −0.13% in the original order and −4.10% in reverse. The median absolute change between copies of the candidate was 1.07%. Neither order met the preset requirement of a reduction greater than 5%. At the same size, p50 for normalized `--mixed` queries rose by 4.83% and 5.32%, with all 10 comparisons slower. At 20,000 entries, the p50 changes for normalized `--ocr` queries switched direction with the run order (+6.70% and −0.38%).

Round twelve inlines trimming and normalization. Lookup selects a stack buffer by input length and calls `entries.get` once after building the key. The `--mixed` fixture covers five target languages at 1,000 and 20,000 entries. Original terms occupy 4, 7, 10, 20 and 24 UTF-8 bytes. Normalized queries uppercase ASCII letters, replace straight apostrophes with curly ones and double spaces. The Korean sample grows from 24 to 26 bytes and still matches the original inline key after normalization.

Lookup times are in ns on one pinned CPU core under Linux x86_64 (rustc 1.99.1). Each percentile is the median of three runs. Both orders show round eleven → round twelve. The control shows round twelve A → B.

| Pack and lookup | Forward p50 | Forward p95 | Reversed p50 | Reversed p95 | Control p50 |
|---|---:|---:|---:|---:|---:|
| Short 1,000 normalized | 60.71 → 58.68 | 61.97 → 59.77 | 60.55 → 58.68 | 71.44 → 72.45 | 58.60 → 59.46 |
| Mixed 1,000 normalized | 68.86 → 65.02 | 112.74 → 104.61 | 68.46 → 65.57 | 108.29 → 120.34 | 65.17 → 65.26 |
| Short 20,000 normalized | 165.02 → 167.12 | 241.14 → 238.80 | 116.66 → 115.88 | 205.07 → 211.26 | 117.60 → 118.06 |
| Mixed 20,000 normalized | 182.77 → 181.21 | 263.91 → 238.02 | 199.28 → 203.20 | 319.30 → 326.81 | 238.33 → 246.54 |
| Short 100,000 normalized | 308.98 → 295.37 | 717.55 → 456.94 | 241.30 → 235.66 | 304.20 → 269.62 | 252.80 → 263.21 |
| Mixed 20,000 exact | 162.20 → 183.33 | 231.60 → 293.49 | 163.14 → 206.48 | 353.18 → 370.79 | 230.81 → 255.62 |
| Short 20,000 miss | 59.94 → 57.20 | 81.21 → 76.37 | 54.14 → 51.95 | 71.44 → 70.19 | 51.17 → 51.33 |
| Mixed 20,000 miss | 60.64 → 57.66 | 75.97 → 68.93 | 58.76 → 56.88 | 68.08 → 64.39 | 60.48 → 61.65 |
| OCR 20,000 normalized | 323.77 → 326.66 | 426.19 → 418.60 | 361.40 → 370.87 | 489.88 → 483.38 | 219.08 → 217.83 |

At 1,000 entries, p50 for normalized short terms fell in all six comparisons, by 3.3% forward and 3.1% reversed. At 20,000 entries, misses were faster in all six comparisons for both short and mixed terms, but the direction of change for normalized hits depended on order. Exact mixed hits had a higher p50 in both orders, with a 10.7% gap even in the control. Normalized OCR hits showed no speedup. The p95 for normalized short terms did not consistently improve.

Round eleven matches whitespace and curly apostrophes by their UTF-8 bytes. The `--ocr` fixture uses synthetic phrases across five target languages and includes Japanese kana. Normalized queries uppercase ASCII letters, replace straight apostrophes with curly ones and replace each space with an ideographic space, a tab and a no-break space. Exact queries keep the original spelling. This mode covers 1,000 and 20,000 entries and excludes OCR processing. Lookup times below are in ns on one pinned CPU core under Linux x86_64 (rustc 1.99.1). Each percentile is the median of three runs. Both orders show round ten → round eleven. The control shows round eleven A → B.

| Pack and lookup | Forward p50 | Forward p95 | Reversed p50 | Reversed p95 | Control p50 |
|---|---:|---:|---:|---:|---:|
| OCR 1,000 normalized | 153.05 → 115.56 | 247.48 → 173.47 | 136.38 → 110.63 | 199.68 → 140.52 | 111.96 → 122.05 |
| OCR 20,000 normalized | 243.09 → 211.73 | 487.69 → 417.81 | 278.30 → 248.11 | 390.82 → 338.71 | 232.54 → 246.30 |
| Short 20,000 normalized | 113.61 → 123.15 | 140.45 → 143.97 | 125.27 → 127.61 | 355.84 → 369.23 | 179.10 → 181.68 |
| Long 20,000 normalized | 148.98 → 151.01 | 228.23 → 226.20 | 147.96 → 143.73 | 189.04 → 205.62 | 150.85 → 144.36 |
| OCR 20,000 exact | 254.76 → 215.64 | 340.44 → 326.27 | 210.55 → 216.50 | 282.77 → 327.05 | 214.94 → 211.96 |
| Short 20,000 exact | 127.37 → 153.52 | 183.71 → 221.35 | 125.34 → 118.77 | 209.84 → 197.25 | 129.73 → 123.86 |

Normalized OCR hits improved at both p50 and p95 in all 12 comparisons across the two sizes and orders. At 20,000 entries, p50 fell by 12.9% and 10.8%. In the control, B was 5.9% slower than A. For normalized short terms, p50 rose by 8.4% and 1.9%. Exact hits varied with run order, so the gains do not extend to every lookup.

Round ten scans eight bytes at a time after a tab or a valid C2 prefix. Blocks that may contain a delimiter or control byte still get individual checks. The table shows warm load times in µs for 20,000 entries on one pinned CPU core under Linux x86_64 (rustc 1.99.1). Each percentile is the median of three runs per order, shown as round eight → round ten in both orders.

| Pack | Forward p50 | Forward p95 | Reversed p50 | Reversed p95 |
|---|---:|---:|---:|---:|
| Short terms | 3,263.76 → 3,156.79 | 3,525.27 → 3,335.42 | 3,254.98 → 3,133.05 | 3,492.84 → 3,322.00 |
| Long terms | 3,616.91 → 3,285.27 | 4,952.78 → 4,658.37 | 3,608.06 → 3,165.18 | 5,469.46 → 5,483.48 |
| 8 KiB comment | 3,235.79 → 3,141.31 | 3,887.18 → 3,383.80 | 3,272.42 → 3,208.25 | 3,702.02 → 3,448.92 |
| Long definitions | 14,708.95 → 10,602.15 | 15,838.57 → 10,898.30 | 15,141.17 → 10,783.71 | 28,798.01 → 18,273.65 |

For long definitions, warm load p50 fell by 27.9% and 28.8% in the two orders. The same-source comparison differed by 0.5%. Query times varied. With the comment header, exact-hit p50 rose by 15.5% and 1.5% respectively. The measurements do not establish a consistent lookup speedup.

Round eight ran on one pinned CPU core under Linux x86_64 (rustc 1.99.1). The table shows the median p50 across three runs with 20,000 entries (round seven → round eight). For missing words in a language present in the pack, p50 fell in all 27 comparisons across three pack types and three sizes.

| Pack | Warm load (ms) | Exact hit (ns) | Normalized hit (ns) | Missing word (ns) |
|---|---:|---:|---:|---:|
| Short terms | 5.22 → 5.07 | 147.88 → 168.30 | 174.95 → 173.08 | 66.81 → 64.16 |
| Long terms | 5.05 → 4.80 | 250.92 → 235.04 | 270.33 → 260.08 | 105.70 → 92.02 |
| Short terms with comment header | 5.18 → 5.13 | 171.98 → 169.16 | 151.01 → 150.85 | 66.11 → 63.30 |

Exact hits on short terms varied with test order. With 20,000 entries, identical builds gave a p50 of 157.34 → 182.62 ns. In a separate test limited to 20,000 entries, we swapped the two versions’ positions and ran each order four times. Across those eight runs, median p50 was 169.36 → 167.36 ns and median p95 was 237.08 → 246.00 ns. In the main test with 100,000 short terms, warm load p50 rose from 35.27 to 37.48 ms.

Run `./scripts/bench-review.sh` to compare local commit `78c3b07c20fe` with your working tree. It requires Bash, Git, Cargo and cached dependencies for serde, serde_json and log. The benchmark times Rust queries and JSON encoding for opening a round and for opening plus revealing every card in synthetic books of 1,000 and 20,000 words. It also times a single rating with an atomic save at 1,000 words. It alternates the two versions serially and reports p50 and p95 in microseconds, excluding actual IPC, rendering and user input time.

Run `./scripts/bench-review.sh --grade [REV | --self | --reverse]` to compare rating saves with local pre-change commit `4d645db954f5` by default. For synthetic books of 1,000 and 5,000 words, the benchmark warms up one pair of first ratings after reopening and three pairs of subsequent ratings, then times 21 pairs per case. It reports p50 / p95 in microseconds for preparation, atomic write, post-write statistics and response encoding, and total time. When both versions build a cache, the benchmark breaks out the build time included in preparation. It also reports the file synchronization time (`sync_all`) included in the atomic write. The 24-rating batch total in milliseconds includes the first build. Each pair’s returned stats and complete saved documents are checked outside the timer.

In round eight, subsequent ratings on the same UTC day increment today’s count and reuse the streak. The app checks the date again after saving and recalculates progress if the clock crossed into another day in either direction. The new `history` case starts with 119 consecutive days of reviews, filling the 120-day window with today’s first rating. The table shows the median of each percentile across three short Linux x86_64 runs for subsequent ratings (round seven → round eight, microseconds).

| Words / prior consecutive days | Before write p50 | After write p50 | After write p95 | Total p50 |
|---|---:|---:|---:|---:|
| 1,000 / 0 | 27.14 → 22.03 | 15.29 → 8.61 | 22.94 → 15.42 | 15,515.37 → 16,074.99 |
| 5,000 / 0 | 31.78 → 27.05 | 17.49 → 12.86 | 34.62 → 19.15 | 36,853.02 → 39,029.29 |
| 1,000 / 119 | 95.20 → 43.09 | 57.86 → 8.51 | 99.39 → 14.29 | 14,481.20 → 14,481.36 |

With 120 days of history, preparation and post-write processing were 2.21× and 6.80× faster at p50. Total time was nearly unchanged. Synchronous atomic writes dominated the timings. Total p50 rose for both sizes starting with empty histories. At 5,000 words, total p95 for the first rating after reopening also rose from 62.23 to 84.79 ms. These measurements exclude IPC and rendering.

Round nine speeds up entry encoding for the first rating after reopening a book. The encoder copies plain text directly and uses serde_json for strings with control characters, double quotes or backslashes. The table shows the median of each percentile across three short runs on Linux x86_64 (round eight → round nine, µs). First-rating totals include the synchronous atomic write and exclude reopening, IPC and rendering.

| Words | Cache build p50 | Cache build p95 | First rating total p50 | First rating total p95 |
|---:|---:|---:|---:|---:|
| 1,000 | 1,530.57 → 1,126.98 | 2,276.44 → 1,746.86 | 18,401.65 → 18,382.01 | 24,176.78 → 20,011.09 |
| 5,000 | 11,453.22 → 8,938.20 | 14,113.62 → 10,750.39 | 34,077.80 → 32,224.97 | 62,352.98 → 66,311.88 |

At 5,000 words, total p50 fell and p95 rose. Atomic write p95 increased from 50.63 to 56.66 ms. At 1,000 words, cache build p50 differed even between copies of the same code (1,572.10 vs 1,160.00 µs). A separate check timed cache construction on loaded books. We swapped the versions assigned to A and B and ran each setup three times. Both sizes improved in all six runs. Median p50 speedups were 1.37× at 1,000 words and 1.34× at 5,000.

Round ten copies the text between JSON escapes and handles adjacent escapes together. Tags use the same encoder as definitions and examples. Uncommon control characters send just that string back to serde_json.

Run `./scripts/bench-review.sh --build [REV | --self | --reverse]` to time cache construction on loaded books. It checks all encoded rows against serde_json before 5 warm-up pairs and 21 measured pairs. Each mode defaults to the pre-change revision (`4d645db954f5`). Use `--reverse` to swap the two versions or `--self` to compare two copies of the working tree. The standard fixture uses the same definitions as `--grade`. Four variants change only the definition.

The table shows the median of each percentile from three short runs per order on one Linux x86_64 core, in µs. Both orders read round nine (`88932f1c37bd`) → round ten. The first six rows exclude disk I/O. The final four come from `--grade`, where the first rating after reopening includes the cache build and a synchronous atomic save. Loading, IPC and rendering are outside the timer.

| Sample / words | Forward p50 | Forward p95 | Reversed p50 | Reversed p95 |
|---|---:|---:|---:|---:|
| Standard / 1,000 | 823.40 → 666.05 | 854.77 → 699.26 | 832.69 → 684.06 | 1,357.88 → 1,122.98 |
| Standard / 5,000 | 5,895.75 → 6,255.19 | 7,714.19 → 7,647.94 | 5,076.73 → 4,429.55 | 7,613.53 → 6,690.60 |
| Single line / 1,000 | 705.58 → 672.08 | 731.97 → 711.96 | 696.78 → 636.12 | 745.12 → 713.89 |
| Multiline / 1,000 | 1,366.40 → 982.76 | 1,410.18 → 1,112.88 | 1,375.08 → 931.49 | 1,629.10 → 978.45 |
| Dense escapes / 1,000 | 3,277.65 → 3,077.56 | 3,418.83 → 3,219.41 | 3,384.66 → 3,160.99 | 3,961.51 → 3,799.01 |
| Control characters / 1,000 | 2,889.64 → 2,919.15 | 3,721.65 → 3,488.75 | 2,908.06 → 2,903.24 | 3,031.64 → 3,021.12 |
| Build during rating / 1,000 | 1,660.98 → 1,137.96 | 2,580.52 → 1,880.26 | 1,414.01 → 1,468.83 | 2,155.98 → 1,876.26 |
| Build during rating / 5,000 | 9,442.33 → 8,748.96 | 12,096.40 → 11,444.13 | 9,083.25 → 8,303.28 | 10,767.71 → 10,633.30 |
| First rating total / 1,000 | 43,942.71 → 41,090.71 | 51,324.18 → 57,747.79 | 18,332.77 → 23,198.39 | 47,495.13 → 50,301.68 |
| First rating total / 5,000 | 55,281.33 → 51,233.09 | 77,192.44 → 68,070.89 | 30,586.23 → 30,942.51 | 62,448.12 → 65,406.47 |

At 1,000 words, multiline build p50 fell 28.1% and 32.3% in the two orders. At 5,000 words, build p50 during rating fell in all six runs. The isolated 5,000-word result depended on order. Even two copies of the same code measured 6,131.32 → 7,513.87 µs at p50. Total p50 rose for both sizes in reverse order, so the results do not establish a consistent reduction in rating latency.

Round eleven writes zero counts and booleans together with their field names. It also encodes unsigned integers below 100, the default ease of 2.5 and whole days from 0 to 365 directly. Other floats, including negative zero, still go through serde_json. Two new 1,000-word samples use ten-digit timestamps and larger counters. The whole-day sample keeps the default ease. The fractional sample varies both ease and interval to exercise the fallback.

On one Linux x86_64 core, we ran both `--build` and `--grade` three times each in forward, reversed and same-code configurations. Each cell shows the separate medians of p50 and p95 in µs. Both orders read round ten → round eleven. The last column compares two copies of round eleven. The first eight rows time cache construction alone. Per-rating totals include synchronous atomic writes and exclude loading, IPC and rendering.

| Sample / words | Forward p50/p95 | Reversed p50/p95 | Same code p50/p95 |
|---|---:|---:|---:|
| Standard / 1,000 | 662.04/729.18 → 594.31/666.99 | 674.33/697.32 → 581.06/663.76 | 584.50/646.58 → 591.28/621.00 |
| Standard / 5,000 | 4,583.01/6,321.41 → 4,521.35/5,894.59 | 5,042.52/7,346.12 → 4,464.04/6,481.17 | 5,010.81/6,591.55 → 5,567.53/6,615.32 |
| Single line / 1,000 | 647.56/689.53 → 585.33/668.60 | 706.83/729.64 → 591.95/672.76 | 561.80/667.15 → 589.22/634.30 |
| Multiline / 1,000 | 953.23/1,097.55 → 920.50/1,016.43 | 973.93/1,062.59 → 872.92/929.00 | 889.82/1,003.70 → 891.99/1,074.88 |
| Dense escapes / 1,000 | 3,125.50/3,340.74 → 2,993.07/3,664.23 | 3,209.98/3,475.17 → 2,946.61/3,400.28 | 2,993.71/3,302.57 → 3,014.10/3,630.92 |
| Control characters / 1,000 | 3,078.51/3,353.64 → 2,991.93/3,432.62 | 2,987.06/3,420.81 → 2,765.30/3,099.68 | 2,779.69/4,463.02 → 2,788.76/4,532.81 |
| Whole days / 1,000 | 749.60/827.11 → 690.45/876.21 | 735.37/771.62 → 646.40/694.10 | 680.52/758.19 → 664.80/1,013.92 |
| Fractional days / 1,000 | 732.26/769.10 → 747.75/845.91 | 731.67/751.09 → 701.33/743.85 | 711.94/801.24 → 739.11/799.47 |
| Build during first rating / 1,000 | 1,211.10/1,953.56 → 1,178.38/20,417.12 | 1,148.70/1,771.57 → 1,073.62/1,514.01 | 1,442.68/2,384.89 → 1,356.36/2,329.44 |
| Build during first rating / 5,000 | 9,256.42/10,698.69 → 8,688.58/11,319.14 | 8,646.72/11,819.17 → 8,270.03/10,830.83 | 8,887.90/22,313.37 → 8,623.21/16,680.70 |
| First rating total / 1,000 | 25,205.22/63,757.88 → 26,940.40/71,576.72 | 17,030.59/21,196.12 → 16,754.49/33,889.19 | 43,571.32/69,252.13 → 46,755.23/53,845.01 |
| First rating total / 5,000 | 66,702.25/82,852.66 → 63,850.05/88,350.53 | 30,259.58/59,487.84 → 28,876.18/74,753.83 | 54,776.60/78,479.21 → 58,696.79/93,443.81 |
| Subsequent rating total / 1,000 | 42,863.40/63,018.48 → 48,475.23/60,551.13 | 14,361.85/20,819.68 → 14,662.09/18,233.26 | 41,342.19/54,873.85 → 42,666.33/52,134.67 |
| Subsequent rating total / 5,000 | 51,915.15/85,676.21 → 48,898.71/69,058.15 | 42,550.51/63,763.64 → 42,741.90/57,311.07 | 36,314.73/61,464.13 → 34,917.86/54,108.99 |
| Subsequent rating (119 prior days) / 1,000 | 15,295.93/24,968.19 → 14,998.23/23,853.51 | 38,688.58/47,326.51 → 40,483.06/49,484.65 | 47,661.39/53,616.49 → 43,017.86/69,323.11 |

For 1,000 standard entries, cache build p50 fell in all six comparisons, by 10.2% forward and 13.8% reversed at the median. Whole days fell 7.9% and 12.1%. Fractional days rose 2.1% forward and fell 4.1% reversed. At 5,000 standard entries, same-code p50 differed by 11.1%. During the first rating at 1,000 words, forward build p95 rose from 1.95 to 20.42 ms. Total p50 rose 6.9% forward and fell 1.6% reversed. These short runs show no consistent reduction in total rating time.

Round twelve appends fixed-size byte arrays for field names, zeros, booleans and common numeric fragments. It writes the two bytes of each common escape directly. For other control characters, serde_json still rewrites the current string. The new `sparse` case keeps short glosses and clears full definitions, sightings, tags and notes to highlight the cost of encoding fixed fields.

The table shows the first series on one Linux x86_64 core. Each mode ran three times per order. Each cell shows the median p50 and median p95 across those runs in microseconds. Both comparison columns read round eleven → round twelve. Both sides of the same-code comparison use round twelve. The first nine rows time cache construction alone. First ratings show cache construction, atomic write, the file sync within that write and total time. Subsequent ratings show the total per rating. Timings exclude loading, IPC and rendering.

| Case / words | Forward p50/p95 | Reversed p50/p95 | Same code p50/p95 |
|---|---:|---:|---:|
| Standard / 1,000 | 574.58/618.96 → 489.41/532.25 | 594.71/667.96 → 488.15/541.62 | 466.43/525.57 → 483.94/622.18 |
| Standard / 5,000 | 4,351.01/5,730.37 → 4,256.09/4,994.42 | 3,994.78/5,463.52 → 3,068.60/4,662.69 | 2,990.94/4,007.16 → 3,412.79/4,042.91 |
| Sparse / 1,000 | 380.02/452.98 → 266.65/307.02 | 377.63/403.88 → 274.78/297.21 | 267.09/278.11 → 261.57/289.20 |
| Single line / 1,000 | 568.37/588.79 → 486.03/517.46 | 602.27/645.46 → 474.01/516.92 | 457.23/472.77 → 472.16/524.76 |
| Multiline / 1,000 | 864.55/929.48 → 722.91/778.26 | 925.94/987.65 → 721.69/762.02 | 698.18/780.04 → 723.39/801.03 |
| Dense escapes / 1,000 | 2,902.36/2,991.99 → 1,072.72/1,242.96 | 3,128.35/3,241.44 → 1,014.53/1,078.75 | 1,061.66/1,132.39 → 1,081.31/1,131.27 |
| Control characters / 1,000 | 2,626.92/2,850.81 → 2,418.60/2,581.59 | 2,718.48/2,896.62 → 2,530.48/2,659.28 | 2,457.92/2,722.65 → 2,441.38/2,512.46 |
| Whole days / 1,000 | 670.73/681.02 → 558.24/594.31 | 683.27/728.52 → 544.92/614.49 | 530.82/550.47 → 524.81/555.68 |
| Fractional days / 1,000 | 718.07/764.30 → 620.10/669.85 | 718.77/781.56 → 617.46/675.01 | 602.58/662.59 → 608.54/647.43 |
| First rating, cache build / 1,000 | 907.07/1,795.68 → 836.32/1,312.14 | 900.00/1,567.80 → 825.99/1,463.50 | 798.27/1,373.13 → 753.83/1,438.13 |
| First rating, atomic write / 1,000 | 15,225.49/41,931.02 → 15,119.44/39,694.53 | 39,585.14/48,284.24 → 38,428.82/47,917.36 | 14,892.62/31,969.92 → 14,955.59/21,767.37 |
| File sync within write / 1,000 | 14,382.50/40,066.38 → 14,289.65/38,825.51 | 38,639.26/47,462.35 → 37,608.25/47,081.95 | 13,953.53/18,352.12 → 14,016.98/20,889.32 |
| First rating, total / 1,000 | 16,088.33/43,378.16 → 15,888.28/40,380.02 | 42,549.94/49,781.44 → 39,934.39/48,649.52 | 15,826.15/33,261.57 → 15,831.38/23,752.84 |
| Subsequent rating, total / 1,000 | 13,920.82/16,733.95 → 13,915.32/15,357.13 | 39,063.83/43,463.69 → 40,455.20/48,810.80 | 36,554.63/41,526.06 → 36,946.40/44,076.38 |
| First rating, cache build / 5,000 | 8,059.25/9,703.03 → 7,379.22/8,893.39 | 9,277.24/12,155.40 → 7,933.15/10,128.29 | 7,623.06/11,169.12 → 7,516.29/18,112.23 |
| First rating, atomic write / 5,000 | 18,491.87/49,722.34 → 18,509.50/39,570.70 | 45,558.91/60,912.59 → 44,593.39/58,956.42 | 45,464.87/70,590.14 → 46,481.30/55,037.97 |
| File sync within write / 5,000 | 15,830.19/47,129.93 → 15,794.55/36,967.96 | 41,965.60/57,267.41 → 41,775.67/52,100.02 | 42,865.81/67,578.05 → 43,323.22/52,414.15 |
| First rating, total / 5,000 | 27,246.28/58,840.38 → 27,484.10/47,059.07 | 54,813.72/72,397.36 → 52,310.62/67,522.75 | 53,305.46/92,738.37 → 55,380.64/78,664.36 |
| Subsequent rating, total / 5,000 | 38,885.98/54,392.68 → 39,920.82/56,108.68 | 41,376.89/49,523.56 → 43,245.64/50,691.53 | 21,769.31/43,006.38 → 25,138.45/44,741.41 |
| Subsequent rating (119 prior days) / 1,000 | 37,613.91/46,130.93 → 36,719.17/45,585.05 | 38,355.94/43,700.69 → 35,247.28/41,917.95 | 14,550.51/21,123.93 → 15,908.20/27,016.67 |

Across nine isolated cache cases and six cross-version runs per case, p50 and p95 each fell in 53/54 comparisons. For 1,000 words, standard p50 fell 14.8% forward and 17.9% reversed. For dense escapes, p50 fell 63.0% and 67.6%. At 5,000 words, total p50 per subsequent rating rose 2.7% and 4.5%. The same-code gap was 15.5%.

A separate repeat with the same protocol recorded 54/54 decreases in isolated cache p50 and 50/54 in p95. Standard p50 at 1,000 words fell 14.3% and 18.3%. At 5,000 words, total p50 per subsequent rating fell 3.5% forward and rose 1.7% reversed. File sync accounted for most of the rating time. Neither series showed a consistent speedup for the full rating.

**Vocabulary review round 13 · JSON string escaping**

The review cache uses one 256-entry table to check scan tails shorter than 8 bytes and runs of consecutive escapes. Other control characters still send the current string to serde_json. Round twelve used `536ced5b3c80` as its baseline. This round uses the pre-change commit `4d645db954f5`.

On one Linux x86_64 core, `--build` and `--grade` used identical inputs on both sides, with three runs per order and 21 timed pairs per run. Each cell shows the time change between the medians of the three p50 and p95 values (p50/p95, negative is faster). Reversed results read from baseline to working tree. Same-version runs compare two working-tree copies. The first ten rows measure cache construction alone and the last five measure total rating time.

| Case / words | Forward | Reversed | Same version |
|---|---:|---:|---:|
| Standard / 1,000 | +2.9%/-0.1% | -3.9%/-2.4% | +1.8%/-3.7% |
| Standard / 5,000 | +14.6%/-78.2% | -5.1%/-77.0% | +23.1%/+236.1% |
| Sparse / 1,000 | -1.8%/-11.6% | +0.7%/+1.0% | -1.1%/-0.1% |
| Plain / 1,000 | +3.6%/+11.6% | -6.7%/-7.6% | +4.6%/+8.3% |
| Multiline / 1,000 | +3.6%/-1.9% | -2.7%/-8.7% | +0.6%/-13.9% |
| Dense escapes / 1,000 | -4.9%/+4.1% | -16.3%/-17.5% | +4.2%/+21.6% |
| Dense escapes, repeat / 1,000 | -12.2%/-15.1% | -18.5%/-26.4% | +5.0%/+38.2% |
| Control characters / 1,000 | +5.8%/-13.9% | +0.9%/-2.3% | -1.1%/-6.3% |
| Whole days / 1,000 | -0.3%/-23.7% | +0.8%/+3.2% | +0.6%/+4.3% |
| Fractional days / 1,000 | +3.8%/+3.0% | -1.0%/+1.3% | +0.9%/-5.3% |
| First rating total / 1,000 | -0.5%/-1.6% | -22.0%/+0.6% | -16.4%/-25.2% |
| Next rating total / 1,000 | +1.2%/+2.9% | +17.1%/+1.2% | +6.6%/+10.2% |
| First rating total / 5,000 | +3.7%/+11.9% | -1.9%/-2.3% | +1.4%/+30.7% |
| Next rating total / 5,000 | +0.3%/-6.8% | -6.1%/-8.5% | -8.1%/-6.2% |
| Next rating total (119 prior days) / 1,000 | +38.6%/-18.1% | -2.2%/-21.2% | +2.1%/-5.5% |

For 1,000 words with dense escapes, the first batch measured 1,091.29/1,292.61 → 1,037.43/1,345.69 µs forward and 1,085.11/1,141.31 → 907.73/942.09 µs reversed. A second batch reused the binaries for all nine cache cases. Dense-escape p50 fell in all 12 cross-version comparisons, although forward p95 rose 4.1% in the first batch. Across all nine cases, p50 fell in 31/54 comparisons initially and 29/54 on repeat. Control-character p50 rose in both orders initially, then fell 1.5% and 0.3%.

For the first rating of 1,000 words, forward working-tree p50 was 1,024.83 µs for cache construction, 42,141.07 µs for the atomic write (including 41,140.72 µs for sync) and 43,416.48 µs overall. Subsequent ratings took longer at p50 in both orders. File sync varied widely, and the results do not establish a consistent improvement in total rating time.

**Vocabulary review round 14 · Control character change reverted**

We tried writing uncommon control characters directly into the review cache to avoid rewriting the entire field. Both variants used the same nine `--build` workloads against `404c81fb6898`, with five runs each in forward, reversed and same-version order. The p50 changes below cover cache builds for 1,000 words. Each pair gives the forward and reversed results, both measured from baseline to candidate.

Handling long escapes in the loop cut time by 49.1% and 51.6% for control characters but increased it by 13.4% and 8.5% for dense escapes. Moving long escapes to a separate cold function cut time by 40.9% and 39.0% for control characters and increased it by 19.5% and 14.2% for dense escapes. Dense escapes slowed down in all 20 cross-version runs, so we kept the round 13 implementation. With the second variant, p95 for the standard 5,000-word book rose 290.0% in forward order and fell 4.0% in reversed order. This round did not time complete ratings.

Run `./scripts/bench-lexicon.sh [REV]` with Bash, Git and `rustc` for a short offline wordbook and Echo benchmark. It compares `6bb20c368392` by default with the working tree on 1,000, 5,000 and 20,000 synthetic entries. It times the full list in most-recently-seen order and the earliest 30 reviews with either many or only 10 entries due. Each case warms up for 5 pairs, alternates order for 101 measured pairs, checks every field and result order, and reports p50 / p95 in µs. Timings cover Rust in-memory queries only and exclude disk I/O, IPC and rendering.

History searches the source, translation and source app separately, ignoring case. As you type, Glance narrows the search within compatible results. When you backspace or switch filters, it can reuse matches from the last four scans of the current list. When you change the units or tens digit under the same filter, Glance can reuse a small set of records with a shared prefix. It checks each candidate against the full query. Clear the query to restore the list under the active filter. Searches stay on this Mac.

Run `./scripts/bench-history.sh` for p50 / p95 times in microseconds for repeated and changing queries. Node.js takes 101 samples per workload on 1,000, 5,000 and 20,000 synthetic records. The larger two sets are stress tests.

Add `--compare` to alternate with local revision `f8efd8d57512` by default. The script also measures first queries including setup, refinement, backspace, numbered terms in long sources and translations, English words, and unnumbered Chinese and Japanese terms. It times two searches together when an English query follows a Chinese or Japanese query. The English tests append PDF to every long translation and also time an English query followed by PDF. Only the five-input sequences on 200 recent or older records use a simulated DOM. All timings exclude IPC, layout, painting and disk I/O. For earlier baselines, use `--compare 2b9fa6aa0f71`, `--compare b61e20f6d4bf`, `--compare 753dae871229` or `--compare 864736549a6c`.

Round six used `--compare 60545cae1e4e`. On Linux x86_64 with Node.js 24.22.1, we took the median of six successive p50 measurements in microseconds. With 200 records, the first search for a numbered term in long sources fell from 537.245 to 94.605. In the English tests, the first search fell from 1760.505 to 545.320 and changing terms fell from 431.850 to 185.130. Changing numbered terms in long sources rose from 57.105 to 76.260. Changing terms across 1,000 short records rose from 51.255 to 57.750.

For round seven, we ran `./scripts/bench-history.sh --compare fcb1ae461d96` seven times in sequence on the same platform and took the median of each percentile in microseconds. The benchmark reports 50 hits and 51 misses separately for both consecutive numbers and numbers spaced farther apart. With consecutive numbers in 1,000 short records, p50 fell from 51.61 to 5.14 and p95 rose from 71.82 to 79.50. Across 200 long sources, p50 fell from 77.17 to 6.58 and p95 rose from 98.42 to 117.24. For long translations, p50 fell from 24.95 to 3.03.

When 8 of 200 records contained the prefix, p50 rose from 17.75 to 23.59 for the first change to the final letter and fell from 17.74 to 2.99 for subsequent changes. When all records contained the prefix, subsequent edits rose from 21.07 to 21.62. Neither hits nor misses got faster when skipping between numbers.

In round eight we ran `./scripts/bench-history.sh --compare`, `./scripts/bench-history.sh --compare --reverse` and `./scripts/bench-history.sh --compare --self` eight times each in sequence on the same platform. Each run reports 33 cases. Both columns show the baseline followed by the working tree, with the median of eight p50 and eight p95 readings in microseconds. The last command compares two copies of the working tree.

| Case | p50/p95 | Reversed load order, p50/p95 |
|---|---|---|
| `new/1000` | 4.935/80.985 → 3.745/41.710 | 5.095/79.010 → 3.785/42.160 |
| `new-hit/1000` | 5.090/93.280 → 5.510/78.720 | 5.200/89.700 → 5.460/78.860 |
| `new-miss/1000` | 4.525/44.960 → 3.055/41.510 | 4.590/48.625 → 3.180/42.160 |
| `new-source/200` | 6.530/114.105 → 4.635/117.680 | 4.630/119.530 → 6.510/123.075 |
| `new-result/200` | 2.545/31.220 → 2.990/33.475 | 3.265/43.285 → 2.600/34.115 |
| `sparse-edit/200` | 23.630/33.995 → 17.580/21.225 | 23.615/33.560 → 17.490/23.930 |
| `broad-edit/200` | 26.805/36.800 → 20.820/25.700 | 26.530/37.330 → 20.680/31.390 |
| `sparse-tens-first/200` | 13.205/13.490 → 14.715/15.045 | 13.255/18.640 → 14.645/15.965 |
| `sparse-tens-next/200` | 13.655/13.895 → 3.380/3.480 | 13.630/24.765 → 3.285/3.430 |
| `overflow-tens-first/200` | 13.105/15.645 → 15.200/16.845 | 13.095/18.160 → 15.260/19.285 |
| `overflow-tens-next/200` | 13.365/15.910 → 13.670/14.040 | 13.400/17.155 → 13.570/14.340 |

For consecutive numbers in 1,000 short records, p95 was below the baseline in every run in both orders. Median latency rose for hits and fell for misses. Replacing the last letter for the first time got faster with both sparse and broad prefixes. In the 200-row tests, changing the tens digit for the first time costs more. The next change benefits when six rows share the prefix. With 26 rows, the last row exceeds the 25-position limit and the list is discarded. For long sources, p95 rose by about 3% in both orders. For long sources and translations, the p50 differences reversed with load order and also appeared when comparing two copies of the same code.

For round nine we ran `./scripts/bench-history.sh --nine`, `./scripts/bench-history.sh --nine --reverse` and `./scripts/bench-history.sh --nine --self` in sequence on CPU 2 with Linux x86_64 and Node.js 24.22.1. The default baseline is local revision `8ed7cbc27f86`. Append a compatible commit hash to either of the first two commands to change it. Each command runs 39 cases in nine separate Node processes, one at a time. The last column counts rounds where the second version had a strictly lower p50 or p95, using unrounded times. The table shows selected medians of the nine readings for each percentile in microseconds, with the baseline first in both columns.

When `Shelf 00` changes to `Shelf 01`, a small previous result can prompt a search for the prefix without the last two digits. The search for `Shelf 10` can reuse those candidates. The `edit`, `first` and `next` cases time just the change to `01`, `10` and `20` respectively. Each `sequence` sample sums all six queries on one snapshot, `00 → 01 → 10 → 11 → 20 → 21`, including the cost of collecting candidates early. Six rows share the sparse prefix. In the overflow case the last row takes the count to 26, above the limit of 25. Long source and translation sequences use six consecutive numbers starting with a number ending in 8.

| Case | Forward p50/p95 | Reversed order p50/p95 |
|---|---|---|
| `new/1000` | 4.86/41.21 → 3.20/23.12 | 3.46/40.40 → 3.22/24.98 |
| `new-hit/1000` | 5.66/77.14 → 3.36/23.12 | 3.58/76.83 → 5.23/24.98 |
| `new-miss/1000` | 2.53/41.21 → 2.77/40.62 | 3.07/40.40 → 2.19/39.83 |
| `jump/1000` | 46.97/64.60 → 56.25/66.84 | 47.89/69.20 → 55.65/70.13 |
| `sparse-tens-edit/200` | 13.82/15.84 → 13.76/16.05 | 13.67/17.06 → 13.75/17.89 |
| `sparse-tens-first/200` | 14.65/17.14 → 2.11/2.25 | 14.53/20.46 → 2.07/2.19 |
| `sparse-tens-next/200` | 3.32/3.80 → 2.01/2.52 | 3.27/3.87 → 2.00/2.50 |
| `sparse-tens-sequence/200` | 85.92/100.11 → 73.77/85.14 | 89.05/102.29 → 68.91/81.87 |
| `overflow-tens-edit/200` | 13.59/24.97 → 14.54/22.19 | 13.56/21.51 → 14.57/28.85 |
| `overflow-tens-first/200` | 15.24/18.79 → 14.94/18.15 | 15.15/20.62 → 14.86/17.86 |
| `overflow-tens-next/200` | 13.58/13.96 → 13.74/14.11 | 13.49/22.32 → 13.63/13.95 |
| `overflow-tens-sequence/200` | 121.18/134.13 → 97.25/109.87 | 124.73/164.65 → 93.30/130.62 |
| `new-source/200` | 5.00/113.31 → 6.62/122.01 | 5.10/117.54 → 5.61/129.66 |
| `source-sequence/200` | 288.52/326.95 → 239.86/300.51 | 287.64/378.20 → 238.59/299.47 |
| `first-result/200` | 29.55/62.41 → 29.17/65.18 | 28.77/55.81 → 28.73/66.81 |
| `new-result/200` | 4.37/34.77 → 3.34/34.61 | 2.56/33.10 → 3.83/36.99 |
| `result-sequence/200` | 97.70/127.31 → 76.48/100.12 | 95.05/130.34 → 75.41/96.24 |
| `first-cjk/200` | 18.33/187.30 → 18.23/307.01 | 18.19/198.98 → 18.16/307.07 |

For the sparse prefix, p50 fell by 85.6%–85.8% on the first change of tens digit. Across the four six-query sequences, p50 fell by 14.1%–25.2%. Two copies of the same version differed by at most 1.3% on those sequences. For hits on consecutive numbers, p95 fell by 67.5%–70.0% while the p50 difference changed sign with load order. Both the first digit edit in the overflow case and jumps between numbers took longer at p50. Changing numbers in long sources raised p50 by 10.0%–32.4% and p95 by 7.7%–10.3%. The first Chinese or Japanese search also took longer at p95. Of the 39 cases, 18 had a lower p50 in both orders, six had a higher p50 in both, and 15 tied or changed direction. These short runs cover synthetic data and a simulated DOM.

For round ten we pinned `./scripts/bench-history.sh --ten`, `./scripts/bench-history.sh --ten --reverse` and `./scripts/bench-history.sh --ten --self` to CPU 2 in sequence on Linux x86_64 with Node.js 24.22.1. The default baseline is local revision `158e609ac02f`. Each command runs ten processes in sequence. For each case we average the middle two p50 values and the middle two p95 values separately. Both columns show baseline → working tree in microseconds.

When a row's source, translation and app name all lack the last digit of an ID, the search remembers that absence. Later queries can skip the text checks if that digit occurs anywhere in the trailing run of digits. The snapshot allocates two bytes per row on demand. The original 39 cases are joined by a six-jump total starting with an empty cache, jumps in long sources and translations, and a dense case with every two-digit pair in every source.

| Case | Forward p50/p95 | Reversed p50/p95 |
|---|---|---|
| `jump/1000` | 55.85/69.81 → 9.04/24.74 | 55.93/69.87 → 8.86/22.59 |
| `jump-hit/1000` | 57.08/72.63 → 9.38/30.56 | 57.46/71.68 → 9.15/28.15 |
| `jump-miss/1000` | 29.05/41.87 → 8.98/16.60 | 29.05/45.58 → 8.81/21.48 |
| `jump-sequence/1000` | 434.33/626.64 → 453.35/831.95 | 435.34/504.89 → 449.91/524.44 |
| `source-jump/200` | 58.03/87.68 → 12.84/62.27 | 57.51/92.02 → 12.66/53.47 |
| `result-jump/200` | 20.41/35.22 → 20.65/34.53 | 19.97/24.08 → 19.90/33.28 |
| `dense-digits/200` | 62.51/86.71 → 62.05/86.53 | 47.90/68.43 → 69.68/101.90 |
| `new-hit/1000` | 5.17/17.20 → 5.24/14.24 | 5.14/26.17 → 5.04/15.63 |
| `new-source/200` | 5.82/118.60 → 5.30/122.76 | 5.31/116.11 → 5.74/115.37 |
| `first-source/200` | 92.43/152.80 → 91.60/119.01 | 90.27/133.24 → 90.26/117.01 |
| `source-sequence/200` | 240.65/303.06 → 240.81/298.13 | 232.98/292.31 → 233.80/292.92 |
| `result-sequence/200` | 75.07/109.07 → 75.66/107.81 | 72.38/90.60 → 72.50/109.10 |
| `sparse-tens-sequence/200` | 69.34/103.26 → 69.71/82.96 | 69.72/85.97 → 69.24/81.95 |
| `overflow-tens-first/200` | 14.90/18.55 → 14.95/23.58 | 15.00/19.19 → 14.91/21.85 |
| `overflow-tens-sequence/200` | 93.45/123.10 → 93.52/114.36 | 93.86/112.93 → 93.36/108.21 |
| `first-cjk/200` | 18.29/310.90 → 18.35/310.13 | 18.20/306.65 → 18.26/309.26 |
| `first-en/200` | 1186.80/3514.57 → 1159.71/9632.04 | 1163.19/3249.07 → 1140.52/3670.17 |

Jump p50 fell 83.8%–84.2% and long-source jump p50 fell 77.9%–78.0%. Both improved in all ten runs in each order. Starting with an empty cache, the six-jump total rose 3.3%–4.4% at p50. Dense p50 fell 0.7% forward and rose 45.5% in reverse, with a 15.1% gap between identical builds. First English search p95 rose 13.0%–174.1%. Of 43 cases, p50 fell in both orders for 8, rose for 7 and tied or changed direction for 28. These short synthetic and mock DOM measurements cannot predict whole-page speedups.

For round eleven we pinned `./scripts/bench-history.sh --eleven`, `./scripts/bench-history.sh --eleven --reverse` and `./scripts/bench-history.sh --eleven --self` to CPU 2 on Linux x86_64 with Node.js 24.22.1. Each command runs 11 processes in sequence and takes the median of each percentile separately. Both columns show local baseline `941d3b04e775` → working tree in microseconds.

The first jump checks only the final digit. On later jumps, if all three lowercase fields together fit in 64 UTF-16 code units, the search records every missing ASCII digit in the same two bytes per row. Each remaining row still needs a full match within one field. The new `jump-edit` case times only the first ID change. `jump-pair` includes the initial search. `varied×2` and `varied×6` sum two and six searches with IDs distributed across source, translation and app name.

| Case | Forward p50/p95 | Reversed p50/p95 |
|---|---|---|
| `jump/1000` | 8.94/25.08 → 5.88/13.12 | 8.82/23.57 → 5.88/16.35 |
| `jump-hit/1000` | 9.32/29.33 → 5.92/19.66 | 8.51/29.06 → 5.91/19.78 |
| `jump-miss/1000` | 8.85/17.75 → 5.89/9.00 | 8.82/13.47 → 5.80/13.81 |
| `jump-edit/1000` | 58.24/78.67 → 59.61/95.26 | 57.59/70.09 → 58.64/70.00 |
| `jump-pair/1000` | 270.50/348.95 → 275.58/345.94 | 272.30/296.16 → 270.48/315.25 |
| `jump-sequence/1000` | 459.38/723.45 → 436.32/644.40 | 445.12/528.86 → 422.00/521.58 |
| `varied×2/200` | 155.53/202.32 → 169.34/232.91 | 167.59/190.26 → 162.52/181.91 |
| `varied×6/200` | 215.19/2688.26 → 191.19/1996.90 | 223.95/2551.57 → 184.55/1963.21 |
| `source-jump/200` | 12.05/62.31 → 12.40/90.63 | 12.20/75.41 → 11.00/50.12 |
| `result-jump/200` | 20.93/38.52 → 21.00/35.95 | 20.17/31.19 → 20.40/32.85 |
| `dense-digits/200` | 74.12/105.80 → 64.82/89.74 | 59.87/77.72 → 70.69/89.31 |
| `first/1000` | 142.91/214.45 → 143.33/215.68 | 143.02/208.43 → 142.62/210.33 |
| `first-en/200` | 1039.53/3492.56 → 1016.00/5164.78 | 989.05/5121.94 → 1000.09/2676.31 |
| `first-cjk/200` | 18.37/297.66 → 18.14/302.05 | 18.05/309.21 → 18.18/299.19 |
| `new-source/200` | 5.68/116.04 → 5.53/115.98 | 5.55/118.74 → 5.68/121.71 |
| `overflow-tens-first/200` | 14.93/19.54 → 15.06/23.55 | 14.98/18.27 → 14.91/18.25 |
| `input×5/200` | 1249.69/2702.30 → 1199.65/2516.63 | 1214.77/2469.04 → 1180.75/2547.79 |

Repeated jumps reduced p50 by 33.3%–34.2%. Six searches starting with an empty cache took 5.0%–5.2% less time at p50, or 11.2%–17.6% less with IDs spread across fields. The first ID change cost 1.8%–2.4% more at p50. Two searches gave mixed results. Dense digits reduced p50 by 12.5% in forward order and raised it by 18.1% in reverse, with a 15.7% gap between copies of the same build. The first English search raised p95 by 47.9% in forward order and lowered it by 47.7% in reverse. Of 47 cases, 12 had lower p50 in both orders, 5 had higher p50 and 30 were mixed or tied. Synthetic rows and a mock DOM cannot predict whole-page speedups.

Round twelve only changed how history search returns an exact cache hit. Empty and single hits get fresh array literals. For more hits, a helper allocates the result at its final length and fills it with the original objects in order. Restoring 111 rows on backspace and repeating queries with 100 and 1,000 hits were faster at p50 in all 12 rounds in each order. The paired reductions were 44.09% / 45.56%, 79.47% / 79.73% and 84.42% / 84.80%, respectively.

Run `./scripts/bench-history.sh --twelve`, `./scripts/bench-history.sh --twelve --reverse` and `./scripts/bench-history.sh --twelve --self` to repeat the comparison. We ran 51 cases in 12 serial rounds per group on Linux x86_64, Node.js 24.22.1, CPU 2. Both columns show baseline `aae0cfffc11d` → working tree in µs for selected cases. Each value is the median of the round percentiles. We calculated percentage changes within each round before taking the median.

| Case | Forward p50/p95 | Reversed p50/p95 |
|---|---|---|
| `backspace/1000` | 1.95/3.02 → 1.09/1.65 | 1.95/2.91 → 1.07/1.71 |
| `repeat-0/1000` | 0.17/0.20 → 0.16/0.18 | 0.17/0.19 → 0.15/0.16 |
| `repeat-1/1000` | 0.21/0.24 → 0.17/0.19 | 0.20/0.22 → 0.16/0.19 |
| `repeat-100/1000` | 2.33/2.52 → 0.48/0.63 | 2.32/2.61 → 0.47/0.66 |
| `repeat-1000/1000` | 13.93/15.56 → 2.21/2.55 | 13.81/15.30 → 2.12/2.48 |
| `mixed/1000` | 0.85/3.12 → 0.80/3.10 | 0.84/3.11 → 0.81/3.03 |
| `mixed/5000` | 0.79/2.64 → 0.74/2.99 | 0.78/3.08 → 0.74/2.19 |
| `sparse-prefix/200` | 2.32/2.41 → 2.32/2.45 | 2.30/2.43 → 2.31/2.41 |
| `first-source/200` | 95.54/186.46 → 96.00/173.00 | 93.76/143.48 → 96.14/152.54 |
| `new-cjk/200` | 16.86/186.43 → 16.97/189.50 | 16.97/188.47 → 16.95/197.44 |
| `jump-miss/1000` | 6.00/10.07 → 5.86/13.16 | 6.04/11.75 → 5.87/13.81 |
| `new-hit/1000` | 4.52/22.49 → 4.95/98.15 | 4.98/94.12 → 4.18/19.54 |
| `input×5/200` | 1233.36/3698.61 → 1216.90/2385.85 | 1183.97/2462.72 → 1251.86/3304.57 |

We reverted two versions. Calling a helper for every hit increased mixed-query p50 by 5.35% / 5.91% for 1,000 rows and 5.12% / 6.32% for 5,000. Inlining the loop raised backspace p50 by 108.04% / 105.97% and sparse-prefix p50 by 23.66% / 24.10%. The final version calls the helper only for multiple hits. Four p50 and nine p95 cases still got slower in both orders. A first search of long sources took 12.49% / 11.72% longer at p95, with a median absolute same-build difference of 43.18%. New-term hits changed by +353.15% / −77.96% at p95 and five input events by −1.24% / +4.29% at p50. No case met the preset threshold for a consistent slowdown. These results do not establish a page-wide speedup.

Run `./scripts/bench-history-batch.sh` to compare pinning, unpinning and deleting 8 of 200 synthetic entries individually and in one batch. The script needs local commit `40410fe28cd9` and cached Cargo dependencies. It alternates the two paths for 2 warm-up pairs and 21 measured pairs per action, reporting p50 / p95 in milliseconds per batch. Timings include atomic writes and exclude IPC and rendering. After each pair the script reloads both files and compares their bytes.

Add `--compare` to compare batch operations against local commit `20baad62b1a5` by default and test pinning entries that are already pinned. You can pass the hash of another local commit that supports batch operations. To measure the effect of sharing records with snapshots, run `./scripts/bench-history-batch.sh --compare 7d47d71b039e` four times in sequence. Take the median of the four p50 values and the median of the four p95 values separately.

To measure selection validation and snapshot ID formatting, run `./scripts/bench-history-batch.sh --compare 3ca947cc5f24` five times in sequence. Take the median of each percentile across the five runs. The script compares snapshots, change counts and removal counts. It checks that a batch writes once if anything changed and skips the write otherwise.

Run `./scripts/bench-history-batch.sh --six` to measure sparse ID checks and batch JSON encoding against local commit `d6362d2b4c26`. Append a local commit hash to change the baseline. Each of six rounds starts with 2 warm-up pairs and measures 21 pairs per operation. The script reports the median of the six p50 values and the median of the six p95 values. The bracketed counts show how often the working tree was faster for each percentile.

Run `./scripts/bench-history-batch.sh --seven` for a seven-round stability pass against local commit `203675b0ad4e` by default. Append a compatible local revision, or use `--seven --self` for a same-source control. Each operation runs seven serial rounds with 2 warm-up pairs and 21 measured pairs per round. The script takes separate medians of the seven p50 and p95 values. On Linux x86_64 on 2026-12-29, both the default baseline path and `--self` passed 90/90 isolated tests. The four same-source p50 ratios in the default run ranged from 0.98× to 1.06×, which is measurement variation and does not establish an overall speedup.

Run `./scripts/bench-history-batch.sh --eight` to compare short-text batch encoding with the seventh-round commit `ddf0e5ad4096`. Append a compatible local commit hash or use `--eight --self` for a same-source control. Each action runs for 8 serial rounds of 2 warm-up pairs and 21 measured pairs, alternating which version runs first. The script reports separate medians of the 8 p50 and 8 p95 values. Brackets count rounds in which the working tree was strictly faster for each percentile.

Two runs on 2026-12-29 used Linux x86_64. Excluding atomic writes, p50 fell by 32.4–33.4% for pin, 33.0–35.2% for unpin and 27.6–34.6% for delete. All three improved in every round. Same-source p50 ratios for the four actions ranged from 0.98× to 1.02×. Repinning made no writes. With writes included, unpin p95 rose by 7.1–9.3% and total times showed no consistent gain.

Run `./scripts/bench-history-batch.sh --nine` to compare with the eighth-round commit `54ef3b3e45b2`. Append a compatible local commit hash or use `--nine --self` for a same-source control. The 200 synthetic rows share a mode and source app, and each row has a distinct cache tag. The benchmark selects 8 rows. Each action runs for 9 serial rounds of 2 warm-up pairs and 21 measured pairs, alternating which version runs first. The script reports separate medians of the 9 p50 and 9 p95 values. Brackets count rounds in which the working tree was strictly faster for each percentile.

In two runs on 2026-12-29 on Linux x86_64, p50 excluding atomic writes fell by 8.2–9.0% for pin, 7.2–11.5% for unpin and 2.4–9.6% for delete. The four same-source p50 ratios were 0.99–1.02×. Pinning already pinned rows caused no writes. Including writes, unpin p95 rose by 4.8–42.2%. Total latency showed no consistent improvement.

Run `./scripts/bench-history-batch.sh --twelve` to compare against local commit `11dd76c9f5fc`. Append `--reverse` to start the first pair with the baseline or `--self` to compare two copies of the working tree. Each action selects 8 of 200 synthetic rows for 12 rounds of 2 warm-up pairs and 21 timed pairs each.

On 2026-12-30 we tested building snapshots from two queue slices on Linux x86_64 and **reverted the change**. Excluding atomic writes, repeat pin p50 fell 4.37% in the default order and 4.84% in reverse. The two copies of the same code differed by 4.29%. Pin, unpin and delete p50 rose 1.52%–6.06% in both orders. Including response encoding, repeat pin p95 rose 10.59% and 1.45%, respectively. The working tree uses the original implementation.

The first line measures the batch call in milliseconds, including snapshot creation, file serialization and the durable write when data changes. The next two lines subtract each sample’s `atomic_write` time and report microseconds. The last line also includes encoding the JSON response and releasing the snapshot. No line measures IPC or rendering.

Run `./scripts/bench-cache.sh` from the repository root to compare the working tree with `d9e68f2fa6ff`. Pass another local Git revision as the first argument to change the baseline. Only Git, Bash and `rustc` are needed.

This lower-level benchmark precomputes tags by hashing 48-byte synthetic sources. It fills 512 slots, then alternates both versions over identical reads. It reports p50 and p95 of **batch averages** in ns per read. The separate `bucket-hit` and `bucket-miss` cases put all four combinations of two tags and two sources in each occupied bucket. After each round, the benchmark replays the reads and checks every complete translation or expected miss. Timing excludes tag generation, replay checks, history, OCR, network requests and rendering.

**Selecting a Subtitle Lens area across displays.** Press Tab to switch displays. Reselect starts on the previous display. Esc keeps the previous area and pause state. The label shows points and backing pixels. Each selection stays on one display. Glance clips the drag to that display, checks the 24 × 12 pt minimum, then rounds the edges outward. On a 2× Retina display, 300 × 60 pt covers 600 × 120 backing pixels. Capture coordinates stay in points.

On pointer down, the selector records the viewport, scale ratios and anchor bounds and keeps references to the box and label styles. It reads each coordinate once per move and skips a new frame if all four edges stay the same after clipping and rounding outward. A pending frame still uses the latest position. Switching displays, resizing the window or canceling discards pending previews. On release, the selector rechecks the viewport and tests the unrounded distances at the release position against the 24 × 12 pt minimum.

The overlay keeps the last two distinct clipped endpoints of a drag. When the pointer stays at the same corner, it skips reading the box bounds. If the size changes from A to B and back to A, the overlay reuses A’s label only when both dimensions match. Changing the language redraws the label and clears the old text. Switching displays starts a fresh selection.

**Multi-display selection, round 12.** The experiment was reverted. `./scripts/bench-selection.sh --twelve` compares round 11 (`2e1234fc5f48`) with the working tree. Append `--reverse` to swap the order or `--self` to measure same-version variation. Among the 16 synthetic paths, ↪ marks a pointer that leaves and returns to the displayed rectangle within one frame. Both sides use identical selector code by default after the revert.

The trial skipped coordinate mapping when the last move in a batch returned to the displayed rectangle. These figures are median per-round changes from baseline with local bindings, in forward / reversed order. At 1.5×, returning to the 24 × 12 pt minimum reduced p50 by 9.47% / 11.96%. At 1×, returning to the rectangle raised p50 by 11.96% / 11.63%. Returning from a corner to a fixed point at 1.5× raised p50 by 7.61% / 7.28% and p95 by 45.18% / 71.96%. Median absolute same-version variation for that p95 was 53.21%. This measures only pointer moves and frame callbacks in a simulated DOM.

Run `./scripts/bench-selection.sh --ten` offline to compare round nine (`2f99bdf0bedf`) with the working tree. Use `./scripts/bench-selection.sh --ten --reverse` to swap the order and `./scripts/bench-selection.sh --ten --self` to measure variation with identical code. The forward and reversed commands accept a local hexadecimal commit ID at the end. Earlier modes remain available via `./scripts/bench-selection.sh --nine`, `./scripts/bench-selection.sh --nine --reverse`, `./scripts/bench-selection.sh --nine --self` (round eight, `ad86c3912e2d`) and single runs via `./scripts/bench-selection.sh --compare`, `./scripts/bench-selection.sh --compare --reverse`, `./scripts/bench-selection.sh --self` (round seven, `eb94b030d9b6`).

The ten-round mode adds two paths to the previous ten, alternating between opposite corners and sliding along the right edge. Untimed replays check each preview, labels in all three languages, reads, writes, frame requests and submissions. Releasing below the minimum height still cancels a 24 × 12 pt preview. A separate count of label recalculations per 16 warm frames fell from 16 to 0 at opposite corners and from 16 to 8 on varying re-entry. Sliding along the edge still required 16. Label writes stayed the same.

Linux x86_64, Node.js v24.22.1, pinned to CPU 2. Ten processes ran sequentially. Each round used both window creation orders, each with 96 warm-up pairs and 50 timed pairs in alternating order. Each batch covered 16 frames with 1, 4 or 8 moves per frame. We computed p50/p95 JS time (µs/frame) from 100 paired batch means, then averaged the fifth and sixth sorted values for each percentile across ten rounds. A/B use the original scripts. The table shows `A*/B*` with local bindings for selector functions and common globals. The reversed column restores baseline → working tree order. The script counts strict `B < A` and `B* < A*` wins before rounding in printed order.

| Trajectory | Forward | Reversed | Identical code A → B |
|---|---:|---:|---:|
| Primary 2× | 1.063/1.199 → 1.018/1.094 | 1.041/1.098 → 1.046/1.110 | 1.025/1.119 → 1.047/1.514 |
| Tab 1× | 1.906/6.630 → 1.876/6.922 | 1.906/6.863 → 1.949/6.893 | 1.472/6.367 → 1.436/7.047 |
| Zoom 1.5× | 2.112/5.588 → 2.142/5.433 | 2.154/5.524 → 2.133/6.062 | 2.295/6.598 → 2.313/6.970 |
| Clipped 2× | 0.477/0.578 → 0.474/0.523 | 0.475/0.592 → 0.474/0.560 | 0.478/0.904 → 0.477/0.818 |
| Small moves 1.5× | 0.503/0.525 → 0.508/0.540 | 0.503/0.579 → 0.506/0.574 | 0.507/0.526 → 0.507/0.599 |
| Horizontal reversal 1× | 1.180/1.366 → 1.198/1.567 | 1.168/1.318 → 1.177/1.356 | 1.213/1.485 → 1.209/1.354 |
| Fixed re-entry 1.5× | 0.807/2.095 → 0.691/1.296 | 0.751/1.695 → 0.691/1.791 | 0.655/1.851 → 0.654/1.418 |
| Reverse jitter 1.5× | 0.456/0.525 → 0.390/0.413 | 0.461/0.491 → 0.392/0.416 | 0.401/0.425 → 0.402/0.423 |
| Varying re-entry 1.5× | 1.387/1.922 → 1.330/1.644 | 1.384/1.953 → 1.347/1.825 | 1.344/1.963 → 1.357/1.822 |
| Both axes at minimum 1.5× | 0.544/0.642 → 0.548/0.612 | 0.542/0.609 → 0.547/0.582 | 0.548/0.671 → 0.548/0.672 |
| Opposite corners 1.5× | 1.305/1.975 → 1.186/1.839 | 1.280/1.448 → 1.189/1.539 | 1.336/1.993 → 1.324/1.982 |
| Right edge slide 1.5× | 1.150/1.315 → 1.131/1.264 | 1.160/1.622 → 1.133/1.538 | 1.155/1.458 → 1.154/1.447 |

Across both orders, p50 fell by 14.5%–15.0% for reverse jitter, 7.1%–9.1% at opposite corners and 0.2%–0.6% at the clipped edge. On varying re-entry, p95 fell by 6.6%–14.5% in the control and 1.2%–4.9% in the original scripts. Horizontal reversal p95 rose by 2.9%–14.7%, and p50 near both minima rose by 0.7%–0.9%. Fixed re-entry p95 fell by 38.1% in the forward run and rose by 5.7% in reverse. Identical code differed by 23.4% on that measure.

The simulated DOM times only pointer moves and frame callbacks. It excludes pointer down, release, display switching, frame waits, layout, painting and IPC. Real multi-display latency still needs measurement on macOS.

Run `./scripts/bench-selection.sh` with Bash, Git, Rust and Node.js for a short offline benchmark. It runs the selection tests and checks capture arguments for a 2× primary display and displays to the right, left and above. Each case warms up for 10 batches and times 101 batches of 128 operations. It reports p50 / p95 batch means in nanoseconds for display lookup and clipping, formatting and copying the argument each frame at `d68354f434c0`, and copying the cached argument. It uses synthetic data and excludes desktop access, IPC, screen capture and OCR.

Run `./scripts/bench-capture.sh` for a short source display benchmark using Git, Bash and Node.js. It compares the source handler at `caf8b1af9425` (or a local revision passed as the first argument) with the working tree. It checks first-frame text, final text and word count, then reports cumulative JS time to each stage over 101 alternating pairs (p50 / p95 in µs). Synthetic input and a mock DOM exclude capture, Vision, IPC, frame waits and painting. Captures with English letters and at least 512 UTF-16 code units show the full text first and add word links and highlighting on the next frame.

To measure **shortcut to selection ready** on macOS, grant Screen Recording access, quit Glance and run `./scripts/bench-capture.sh --hotkey`. Press the screenshot shortcut, wait until the crosshair appears, then press Esc without clicking or dragging. Repeat for 10 valid samples. Only the global shortcut counts. Results print after exit from each selection. This mode skips OCR, history and translation.

Timing starts in the shortcut callback and stops at the first new on-screen selector window detected for the capture process or its helper. This estimates readiness. It cannot confirm the first displayed frame or acceptance of input. `total_us` includes app preparation, the baseline window scan (`scan_us`), process launch and the wait for the overlay (4 ms poll interval plus scheduling and query time). Early exits, mouse presses and missing window signals within 2 s of launch are skipped. Each batch reports nearest-rank p50 and p95 in µs (p95 is the maximum for 10 samples). Quit and relaunch normally when done.

On macOS, quit any running instance, run `./scripts/bench-capture.sh --live` and use the screenshot shortcut to select the same synthetic text repeatedly. Avoid extra clicks after releasing the left button. In this mode automatic screenshot processing stops at source display, skipping vocabulary scans and translation. The last left-button release during capture estimates selection time. Timing ends when Rust receives the first visible source frame’s `requestAnimationFrame` acknowledgement, including return IPC. Actual screen presentation may differ. The terminal reports capture, capture-ready to acknowledgement and total time, with p50 / p95 in µs every 20 valid samples. Cancellations, OCR failures, invalid releases and stale acknowledgements are excluded. Quit and restart normally to restore translation.

Run `./scripts/bench-ocr.sh` with Bash, Git and Rust for a short offline OCR language benchmark. It alternates automatic and manual request setup against `4f7b9b35dabd` and separately checks language estimates on synthetic text. Each case warms up for 10 batches and measures 101 batches of 128 calls. Results are p50 / p95 of batch averages in nanoseconds. Capabilities and model candidates are simulated. Timings exclude capture, Vision OCR and system model inference.

**OCR language round twelve · Japanese mixed with ASCII**

Run `./scripts/bench-ocr.sh --twelve` to compare with round eleven at `d2b2ac76af53`. An optional final argument selects a compatible local commit. The mixed scan now counts common hiragana and katakana as it goes. Both versions use the same 33 previous samples and two new ones. Hangul at Unicode scalar 512 requires a simulated model call. At 513 it falls outside the sample and the detector returns Japanese directly.

Linux x86_64, Rust 1.99.1, one pinned core, 12 rounds with process order reversed on even rounds. Each case warms up for 10 batches and measures 101 batches of 128 calls. The separate builds show each side’s median p50/p95 in ns per call. Wins count strictly faster rounds before rounding. Changes compare the two medians. Positive values mean slower calls. Forward and reverse both show baseline → working tree. Same-source variation is the median of |B/A − 1| across rounds.

Both primary cases passed, so we kept the change. In all three layouts, `ja+ASCII` and `ASCII+ja` each had lower p50 in at least 11/12 rounds. Each drop exceeded both 5% and same-source variation. Across 35 cases in separate builds, p50 fell in 19, rose in 15 and tied in one. The p95 fell in 21 and rose in 14.

| Sample | Round 11 p50/p95 | Round 12 p50/p95 | Separate wins p50/p95 | Separate change p50/p95 | Forward p50 | Reverse p50 | Same-source variation p50 |
|---|---:|---:|---:|---:|---:|---:|---:|
| `ja+ASCII` | 2015.02/2599.10 | 1666.09/2112.00 | 12/10 | -17.32%/-18.74% | -21.25% | -20.03% | 0.27% |
| `ASCII+ja` | 2564.32/3373.74 | 2013.18/2420.43 | 12/10 | -21.49%/-28.26% | -21.00% | -20.64% | 0.11% |
| `ASCII+ja+ko@512` | 2323.96/2887.81 | 1855.88/2333.70 | 11/10 | -20.14%/-19.19% | -22.62% | -22.80% | 1.19% |
| `ASCII+ja+ko@513` | 2284.68/2729.14 | 1744.26/2107.30 | 11/12 | -23.65%/-22.79% | -24.13% | -23.42% | 0.71% |
| `ja` | 31.45/33.02 | 31.30/32.62 | 5/5 | -0.50%/-1.21% | +4.76% | -1.44% | 0.48% |
| `ko` | 36.62/36.70 | 34.04/34.35 | 8/7 | -7.05%/-6.39% | -2.44% | -17.83% | 0.00% |
| `fr` | 59.03/59.70 | 58.61/59.54 | 7/5 | -0.72%/-0.26% | -2.60% | -1.06% | 0.14% |
| `ASCII-8k` | 64.16/64.67 | 64.75/65.33 | 3/2 | +0.91%/+1.03% | -0.36% | -0.30% | 0.12% |
| `0–9` | 82.54/83.09 | 82.47/82.59 | 4/5 | -0.09%/-0.61% | -40.59% | +0.29% | 0.25% |
| `ASCII-late` | 149.01/181.99 | 181.68/283.35 | 1/2 | +21.92%/+55.69% | -30.89% | -17.22% | 19.10% |
| `zh` | 67.09/67.56 | 67.80/68.74 | 3/3 | +1.05%/+1.75% | +4.85% | +2.12% | 0.29% |
| `es` | 82.35/83.76 | 82.51/87.25 | 5/5 | +0.19%/+4.16% | +2.55% | -1.04% | 0.10% |
| `zh+ASCII` | 1200.86/1748.72 | 1204.50/1520.02 | 2/8 | +0.30%/-13.08% | -15.47% | -9.04% | 0.06% |
| `ja-long` | 1161.20/1735.73 | 1163.82/1480.70 | 3/6 | +0.23%/-14.69% | +5.22% | +0.20% | 0.21% |
| `ko-long` | 1281.18/1591.72 | 1181.93/1548.38 | 11/8 | -7.75%/-2.72% | -0.06% | -22.45% | 0.02% |
| `zh+quotes` | 1808.14/2154.05 | 1885.65/2326.46 | 1/3 | +4.29%/+8.00% | -5.40% | -3.89% | 0.79% |
| `ja+ko@512` | 1245.58/1571.46 | 1244.17/1706.47 | 5/5 | -0.11%/+8.59% | +1.78% | -0.24% | 0.16% |
| `UTF-8` | 1578.58/2045.10 | 1573.61/2057.35 | 8/5 | -0.31%/+0.60% | -2.13% | -5.44% | 0.35% |
| `de+ASCII` | 970.25/1154.43 | 937.15/1134.59 | 11/7 | -3.41%/-1.72% | -13.16% | -3.36% | 0.04% |
| `es-long` | 983.82/1276.14 | 981.36/1359.90 | 6/7 | -0.25%/+6.56% | -18.09% | -0.82% | 0.04% |
| `zh+fr` | 1046.26/1326.80 | 1026.54/1375.34 | 7/5 | -1.88%/+3.66% | -10.48% | -7.53% | 0.04% |
| `fr@512` | 1944.88/2318.32 | 1964.52/2387.77 | 2/6 | +1.01%/+3.00% | -17.09% | -12.02% | 0.22% |
| `ja+ko@513` | 1458.05/1850.98 | 1480.74/1753.61 | 4/7 | +1.56%/-5.26% | +0.96% | +2.25% | 0.81% |
| `ja+U3007` | 38.61/39.04 | 35.60/35.68 | 11/11 | -7.80%/-8.61% | +1.51% | -6.66% | 2.35% |
| `zh+UTF-8@512` | 1168.52/1599.36 | 1168.40/1591.38 | 6/6 | -0.01%/-0.50% | +23.11% | -0.17% | 0.27% |
| `zh+codes` | 1182.44/1720.39 | 1187.60/1611.41 | 2/8 | +0.44%/-6.34% | -17.30% | -11.64% | 0.30% |
| `zh+fr@512` | 2252.13/2885.78 | 2522.70/3173.87 | 0/5 | +12.01%/+9.98% | -9.89% | +12.16% | 0.54% |
| `zh+emoji` | 2280.57/2774.71 | 2283.94/2771.31 | 7/5 | +0.15%/-0.12% | +0.04% | -7.14% | 0.59% |
| `es+digits` | 990.90/1241.67 | 995.05/1208.10 | 0/6 | +0.42%/-2.70% | -19.78% | -1.32% | 0.05% |
| `ja+digits` | 49.41/51.17 | 44.05/45.61 | 11/10 | -10.86%/-10.86% | +2.20% | -5.39% | 0.19% |
| `ja+latin` | 24.61/24.88 | 24.77/24.84 | 7/8 | +0.63%/-0.17% | +4.06% | +1.95% | 0.00% |
| `ja+ko-short` | 62.20/63.73 | 61.23/69.91 | 9/5 | -1.57%/+9.70% | -0.26% | +0.57% | 0.39% |
| `zh+id` | 64.67/65.41 | 63.69/64.35 | 8/8 | -1.51%/-1.62% | +1.99% | -1.80% | 0.12% |
| `mixed` | 20.97/21.09 | 20.97/21.16 | 6/5 | +0.00%/+0.37% | +2.13% | +0.00% | 0.00% |
| `8k` | 1148.99/1370.15 | 1154.50/1431.52 | 1/6 | +0.48%/+4.48% | +23.52% | +0.15% | 0.08% |

In separate builds, `ASCII-late` p50/p95 rose 21.92%/55.69%. Both fell in the forward and reverse layouts. The p50 for `zh+fr@512` rose 12.16% in reverse and 12.01% in separate builds, slower in 12/12 rounds each, but fell 9.89% in forward order. Forward p50 rose 23.52% for `8k` and 23.11% for `zh+UTF-8@512`. No p50 or p95 was slower in at least 9/12 rounds with a rise above both 5% and its same-source variation in all three layouts. The benchmark covers language detection only. It excludes capture, Vision recognition and system model inference. Older tables below retain their original results.

Run `./scripts/bench-ocr.sh --eleven` with Bash, Git, Rust and awk to compare against OCR language round ten at `92ad2cc1b7cd`. An optional final argument selects a compatible local commit. Round eleven inlines the initial Han and kana scan and caps it at 512 three-byte groups. Scanning resumes after the last complete match. Punctuation still takes a slot and 〇 counts as another letter. Both versions run the same 29 existing cases and four new short labels covering Japanese with digits, Latin letters or Hangul, and a Chinese order number.

Linux x86_64, Rust 1.99.1, one pinned core. Each layout is built once. Five processes run sequentially per round, in reverse order on even rounds. Each case uses 10 warm-up batches and 101 timed batches of 128 calls. After timing, the benchmark checks the result, model invocation, input pointer and length. The table shows separate builds in ns/call, taking the median of 11 rounds independently for p50 and p95 of batch means. Wins count strictly lower working-tree times before rounding. The last four columns divide baseline p50 by working-tree p50 for each layout. Reverse columns are normalized. The same-source ratio divides the left working-tree result by the right. Synthetic text and a simulated model exclude capture, Vision and system model inference.

| Case | Round ten p50 / p95 | Round eleven p50 / p95 | Separate wins p50 / p95 | Separate | Forward | Reverse | Same source |
|---|---:|---:|---:|---:|---:|---:|---:|
| `ja` | 28.95/29.11 | 27.77/28.33 | 8/7 | 1.04× | 1.05× | 1.06× | 1.01× |
| `ko` | 29.58/29.73 | 27.62/28.17 | 9/7 | 1.07× | 1.15× | 1.06× | 1.05× |
| `fr` | 50.70/51.33 | 50.62/52.03 | 5/4 | 1.00× | 1.00× | 1.00× | 1.00× |
| `ASCII-8k` | 60.17/63.53 | 59.78/61.27 | 6/7 | 1.01× | 1.01× | 1.01× | 1.00× |
| `0–9` | 47.65/48.05 | 43.03/43.90 | 9/8 | 1.11× | 0.96× | 1.08× | 0.79× |
| `ASCII-late` | 116.74/119.47 | 116.20/118.15 | 6/6 | 1.00× | 1.01× | 1.04× | 0.90× |
| `zh` | 61.97/62.83 | 60.88/61.73 | 7/6 | 1.02× | 1.03× | 1.02× | 1.00× |
| `es` | 67.45/68.54 | 66.51/66.90 | 9/8 | 1.01× | 1.01× | 1.02× | 1.00× |
| `zh+ASCII` | 1092.49/1427.22 | 1073.72/1324.64 | 8/9 | 1.02× | 0.99× | 1.00× | 1.00× |
| `ja-long` | 1012.06/1317.45 | 1013.23/1195.62 | 4/6 | 1.00× | 1.00× | 1.02× | 1.00× |
| `ko-long` | 888.20/1357.27 | 883.20/1066.98 | 9/4 | 1.01× | 1.19× | 0.99× | 1.22× |
| `ja+ASCII` | 1163.93/1442.55 | 1201.33/1502.25 | 3/5 | 0.97× | 1.08× | 1.00× | 1.11× |
| `zh+quotes` | 1429.41/1736.27 | 1424.40/1620.40 | 9/9 | 1.00× | 1.00× | 1.00× | 1.00× |
| `ja+ko@512` | 1101.26/1437.70 | 1143.66/1392.71 | 1/6 | 0.96× | 1.00× | 0.99× | 1.01× |
| `UTF-8` | 1349.84/1751.84 | 1349.68/1643.01 | 6/5 | 1.00× | 1.01× | 1.00× | 1.00× |
| `de+ASCII` | 691.97/923.02 | 695.89/924.74 | 4/6 | 0.99× | 1.00× | 1.01× | 1.00× |
| `es-long` | 717.64/940.40 | 712.16/948.84 | 5/4 | 1.01× | 1.00× | 1.01× | 1.00× |
| `zh+fr` | 862.70/1156.50 | 859.41/1112.99 | 8/7 | 1.00× | 1.00× | 1.00× | 1.00× |
| `fr@512` | 1416.11/1970.84 | 1411.88/1725.87 | 5/6 | 1.00× | 1.00× | 1.00× | 1.00× |
| `ja+ko@513` | 1316.43/1693.31 | 1315.17/1592.46 | 9/6 | 1.00× | 1.00× | 1.00× | 1.00× |
| `ASCII+ja` | 1485.81/1841.43 | 1555.92/2087.50 | 1/5 | 0.95× | 1.02× | 0.99× | 1.04× |
| `ja+U3007` | 49.92/50.23 | 29.66/29.88 | 10/9 | 1.68× | 1.61× | 1.66× | 1.00× |
| `zh+UTF-8@512` | 926.62/1244.60 | 858.00/1095.08 | 11/9 | 1.08× | 0.81× | 1.03× | 1.00× |
| `zh+codes` | 1024.50/1215.41 | 1007.45/1220.97 | 10/8 | 1.02× | 1.00× | 1.01× | 1.00× |
| `zh+fr@512` | 1700.20/2143.60 | 1619.14/2075.38 | 10/9 | 1.05× | 1.00× | 1.00× | 1.00× |
| `zh+emoji` | 1844.25/2089.93 | 1819.52/2365.03 | 10/5 | 1.01× | 1.07× | 1.01× | 0.98× |
| `es+digits` | 726.87/903.30 | 723.11/912.38 | 7/6 | 1.01× | 1.00× | 1.00× | 1.00× |
| `ja+digits` | 32.86/32.95 | 31.77/31.92 | 11/7 | 1.03× | 1.13× | 1.08× | 1.07× |
| `ja+latin` | 23.95/24.02 | 22.38/22.46 | 11/11 | 1.07× | 1.07× | 1.07× | 1.00× |
| `ja+ko-short` | 56.96/57.20 | 55.71/58.30 | 10/6 | 1.02× | 1.02× | 1.02× | 1.00× |
| `zh+id` | 60.01/60.33 | 58.76/58.92 | 11/9 | 1.02× | 1.03× | 1.04× | 1.00× |
| `mixed` | 20.27/20.34 | 18.70/18.78 | 11/10 | 1.08× | 1.08× | 1.09× | 1.00× |
| `8k` | 890.40/1186.55 | 829.37/1012.77 | 11/9 | 1.07× | 0.75× | 1.06× | 0.94× |

In separate builds, 28 of 33 cases had lower p50 and 24 had lower p95. The p50 for short mixed text (`mixed`), a short Japanese sentence (`ja`) and Japanese with 〇 (`ja+U3007`) fell by 7.7%, 4.0% and 40.6% respectively. All three also improved in both paired orders.

In separate builds, p50 rose by 3.2% for `ja+ASCII` and 4.7% for `ASCII+ja`. Their p95 rose by 4.1% and 13.4% respectively. The p50 for `ja+ko@512` rose by 3.9% and p95 for `zh+emoji` rose by 13.2%. For `8k`, p50 rose by 34.0% in forward order and fell by 5.4% in reverse order. The right side of the same-source run was also 5.8% higher. Results vary with build layout. Older tables below retain their original results. Reruns use the current working tree.

Run `./scripts/bench-ocr.sh --ten` with Bash, Git, Rust and awk to compare with OCR language round nine at `ec9d2713b191`. Append a compatible local commit to change the baseline. After the initial run of Han and kana, round ten scans ASCII, Latin-1, common Han and selected punctuation if at least 32 bytes remain. The Unicode iterator resumes at the first unhandled character. All three passes share a limit of 512 Unicode scalars, including punctuation. The model receives the original text. Four new cases cover Chinese with codes, an accent at the limit, Chinese with emoji and Spanish with digits.

On Linux x86_64 with Rust 1.99.1 pinned to one CPU, each layout was compiled once. Five processes ran in sequence per round, in reverse order on even rounds. Each case used 10 warm-up batches and 101 timed batches of 128 calls. Every batch checked the result, model invocation, input address and length. The first two timing columns show separate builds in ns/call. For each percentile of batch means, average the fifth and sixth sorted values across ten rounds. Wins count strictly faster rounds before rounding. The last four columns divide baseline p50 by working-tree p50 within each layout, restoring column order for reverse builds. Same-source ratios divide the left working-tree p50 by the right. The benchmark uses synthetic text and a simulated model. It excludes capture, Vision and the system language model.

| Case | Round 9 p50 / p95 | Round 10 p50 / p95 | Separate wins p50 / p95 | Separate | Forward | Reverse | Same source |
|---|---:|---:|---:|---:|---:|---:|---:|
| `ja` | 25.90/27.59 | 28.99/29.18 | 0/2 | 0.89× | 0.92× | 0.91× | 0.99× |
| `ko` | 28.63/28.71 | 29.11/29.27 | 0/2 | 0.98× | 0.94× | 0.86× | 0.92× |
| `fr` | 50.81/51.17 | 50.82/52.07 | 4/4 | 1.00× | 1.00× | 1.00× | 1.00× |
| `ASCII-8k` | 59.78/61.54 | 60.56/62.28 | 3/3 | 0.99× | 0.99× | 1.00× | 1.00× |
| `0–9` | 43.23/43.82 | 43.19/44.09 | 3/3 | 1.00× | 0.94× | 1.01× | 1.03× |
| `ASCII-late` | 115.84/116.74 | 118.38/119.59 | 0/0 | 0.98× | 1.01× | 1.01× | 1.00× |
| `zh` | 59.42/59.82 | 62.24/65.05 | 0/0 | 0.95× | 0.94× | 0.95× | 1.00× |
| `es` | 65.34/65.61 | 67.91/69.45 | 0/1 | 0.96× | 0.97× | 0.98× | 0.98× |
| `zh+ASCII` | 1337.55/1594.74 | 957.21/1216.20 | 10/9 | 1.40× | 1.20× | 1.35× | 1.00× |
| `ja-long` | 1003.85/1132.40 | 1024.59/1178.18 | 0/4 | 0.98× | 0.95× | 0.93× | 1.00× |
| `ko-long` | 1071.22/1250.78 | 890.55/1009.41 | 10/10 | 1.20× | 0.95× | 0.78× | 0.82× |
| `ja+ASCII` | 1399.25/1585.74 | 1294.79/1483.28 | 10/9 | 1.08× | 1.09× | 0.89× | 0.91× |
| `zh+quotes` | 1742.54/1950.94 | 1345.22/1564.57 | 10/10 | 1.30× | 1.31× | 1.08× | 1.00× |
| `ja+ko@512` | 1144.92/1390.02 | 1153.41/1364.98 | 4/6 | 0.99× | 1.03× | 1.01× | 1.01× |
| `UTF-8` | 1379.18/1622.20 | 1344.91/1573.21 | 8/6 | 1.03× | 1.00× | 1.00× | 0.96× |
| `de+ASCII` | 803.28/938.24 | 687.71/846.93 | 10/7 | 1.17× | 0.82× | 1.12× | 1.00× |
| `es-long` | 1119.02/1283.37 | 715.49/907.07 | 10/9 | 1.56× | 1.19× | 1.56× | 1.00× |
| `zh+fr` | 1130.21/1255.59 | 765.29/933.63 | 10/10 | 1.48× | 1.05× | 1.27× | 1.00× |
| `fr@512` | 2986.63/3487.42 | 1305.59/1528.39 | 10/10 | 2.29× | 2.00× | 1.85× | 1.00× |
| `ja+ko@513` | 1314.16/1503.90 | 1319.36/1472.21 | 0/6 | 1.00× | 0.99× | 0.98× | 1.00× |
| `ASCII+ja` | 1658.66/1945.54 | 1637.22/1902.16 | 7/6 | 1.01× | 1.14× | 0.85× | 0.96× |
| `ja+U3007` | 43.54/43.70 | 49.29/49.73 | 2/2 | 0.88× | 0.93× | 0.92× | 0.99× |
| `zh+UTF-8@512` | 1031.04/1180.48 | 932.57/1124.85 | 6/6 | 1.11× | 1.02× | 1.01× | 1.00× |
| `zh+codes` | 1211.35/1401.48 | 923.57/1093.52 | 9/9 | 1.31× | 1.05× | 1.20× | 1.00× |
| `zh+fr@512` | 2975.72/3371.94 | 1483.40/1855.67 | 10/10 | 2.01× | 2.19× | 2.16× | 1.00× |
| `zh+emoji` | 1955.79/2303.61 | 1894.99/2114.34 | 9/6 | 1.03× | 0.99× | 0.94× | 0.97× |
| `es+digits` | 1458.29/1630.02 | 722.18/866.14 | 10/10 | 2.02× | 1.55× | 2.00× | 1.00× |
| `mixed` | 17.72/17.77 | 20.27/20.34 | 0/1 | 0.87× | 0.92× | 0.92× | 1.00× |
| `8k` | 894.11/1269.21 | 868.53/1013.83 | 9/10 | 1.03× | 0.99× | 1.02× | 1.00× |

Chinese with digits, mixed Chinese and French, Chinese notices and long Spanish text had lower p50 in all ten rounds in forward, reverse and separate builds. In separate builds, p50 fell 28.4%, 32.3%, 22.8% and 36.1%, respectively. The corresponding p95 reductions were 23.7%, 25.6%, 19.8% and 29.3%.

In separate builds, p50 rose 14.3% for short mixed text (`mixed`), 13.2% for Japanese with 〇 (`ja+U3007`) and 2.1% for long Japanese text. For German with ASCII, p50 rose 21.4% in forward builds and fell 10.7% in reverse builds. Long Korean text took 27.8% longer at p50 in reverse builds, with a 22.6% increase on the right even in same-source builds. Interpret each layout separately. The round-nine table below preserves historical results. Rerunning it uses the current working tree.

Run `./scripts/bench-ocr.sh --nine` with Bash, Git, Rust and awk to compare against OCR language round eight at `806ac8f657b0`. Append a compatible local commit to change the baseline. Round nine measures text detection with a simulated model. Each leading common Han character, kana character or supported punctuation mark takes three UTF-8 bytes. Scanning resumes one scalar at a time at the first other character. Punctuation still uses a slot in the 512-scalar sample. The model receives the same original text.

On Linux x86_64 with Rust 1.99.1 pinned to one CPU, each layout was compiled once. Each round started five processes in sequence for forward, reverse, same-source and two separate builds. Even rounds reversed the order. Each case used 10 warm-up batches and 101 timed batches of 128 calls. Checks after timing covered the result, model invocation and input slice. Times are the nine-round medians of the separate builds’ p50 and p95 batch means in ns per call. Ratios divide round-eight p50 by round-nine p50, restoring the original order for reverse runs. Same-source ratios divide the left working-tree result by the right. The command’s last column counts rounds where the right side was strictly faster for p50 and p95 respectively.

| Case | Round 8 p50 / p95 | Round 9 p50 / p95 | Separate | Forward | Reverse | Same source |
|---|---:|---:|---:|---:|---:|---:|
| `ja` | 34.73/35.84 | 26.13/26.38 | 1.33× | 1.26× | 1.37× | 0.98× |
| `ko` | 28.01/28.09 | 26.99/27.08 | 1.04× | 1.03× | 1.04× | 1.00× |
| `fr` | 50.23/51.95 | 50.30/52.42 | 1.00× | 0.99× | 0.98× | 1.00× |
| `ASCII-8k` | 59.93/61.88 | 58.61/60.16 | 1.02× | 0.99× | 0.94× | 1.01× |
| `0–9` | 45.61/45.93 | 44.76/45.07 | 1.02× | 0.96× | 1.07× | 1.02× |
| `ASCII-late` | 119.87/131.05 | 117.67/149.84 | 1.02× | 1.00× | 1.04× | 1.01× |
| `zh` | 65.88/69.02 | 58.76/59.78 | 1.12× | 1.12× | 1.13× | 1.00× |
| `es` | 66.90/67.76 | 64.94/65.80 | 1.03× | 1.01× | 1.02× | 1.00× |
| `zh+ASCII` | 1129.98/1364.70 | 1014.88/1396.55 | 1.11× | 0.85× | 0.87× | 1.12× |
| `ja-long` | 1529.40/1854.89 | 975.21/1230.28 | 1.57× | 1.43× | 1.61× | 0.97× |
| `ko-long` | 1062.45/1237.33 | 895.71/1211.50 | 1.19× | 1.13× | 1.18× | 1.06× |
| `ja+ASCII` | 1334.34/1618.68 | 1148.75/1534.48 | 1.16× | 0.94× | 1.11× | 1.07× |
| `zh+quotes` | 1777.82/1921.40 | 1410.23/2273.72 | 1.26× | 1.08× | 1.11× | 1.04× |
| `ja+ko@512` | 1680.02/1908.09 | 1120.74/1512.58 | 1.50× | 1.18× | 1.51× | 0.98× |
| `UTF-8` | 1408.83/1603.41 | 1349.60/1600.52 | 1.04× | 0.99× | 1.02× | 1.01× |
| `de+ASCII` | 822.95/1077.79 | 762.70/1069.88 | 1.08× | 1.05× | 1.09× | 1.00× |
| `es-long` | 1143.43/1371.82 | 1088.35/1776.33 | 1.05× | 0.93× | 1.06× | 1.00× |
| `zh+fr` | 996.02/1180.05 | 927.25/1189.20 | 1.07× | 0.90× | 0.91× | 1.09× |
| `fr@512` | 2830.64/3471.61 | 2592.56/3220.84 | 1.09× | 1.10× | 1.10× | 1.04× |
| `ja+ko@513` | 2380.20/2990.88 | 1359.23/1688.70 | 1.75× | 1.82× | 1.85× | 1.00× |
| `ASCII+ja` | 1638.08/2265.42 | 1394.91/1969.82 | 1.17× | 0.94× | 1.18× | 1.05× |
| `ja+U3007` | 48.59/48.91 | 44.37/44.68 | 1.10× | 1.10× | 1.10× | 0.98× |
| `zh+UTF-8@512` | 1050.33/1387.39 | 916.45/1342.48 | 1.15× | 1.21× | 1.16× | 1.02× |
| `mixed` | 19.17/19.25 | 17.68/17.77 | 1.08× | 1.05× | 1.05× | 1.00× |
| `8k` | 1025.52/1325.27 | 888.21/1088.04 | 1.15× | 1.41× | 1.16× | 1.00× |

With separate builds, p50 fell 36.2% for long Japanese text (`ja-long`) and 33.3% for Hangul at position 512 (`ja+ko@512`). Both were faster in all nine rounds. Hangul at position 512 can still veto a direct Japanese result. Position 513 is outside the sample. For Japanese with quotes and digits (`ja+ASCII`), p50 fell 13.9% in separate builds, rose 6.7% in the forward build and fell 9.9% in reverse.

For Chinese with digits (`zh+ASCII`) and mixed Chinese and French (`zh+fr`), p50 fell 10.2% and 6.9% in separate builds. Both paired layouts showed increases of 15.4%–17.2% and 9.8%–10.7% respectively. The same-source columns for Chinese with digits differed by 10.9% at p50. Separate-build p95 rose 29.5% for long Spanish text (`es-long`), 18.3% for the Chinese notice (`zh+quotes`) and 14.3% for `ASCII-late`. These short runs cannot establish Vision accuracy or end-to-end latency.

Run `./scripts/bench-ocr.sh --compare` against OCR language round seven at `42ecb504ba3a`. Use `--reverse` to swap both modules and columns or `--self` to use the working tree on both sides. For separate builds of the text detector, run `./scripts/bench-ocr.sh --text 42ecb504ba3a` and `./scripts/bench-ocr.sh --text`. Both `--compare` and `--reverse` also accept a compatible local commit.

Round eight used one pinned CPU on Linux x86_64 with Rust 1.99.1. The five commands ran sequentially in each of eight rounds, in reverse order on even rounds. Times are the medians of the per-run p50 and p95 batch averages in ns per call, measured in separate builds. Ratios divide the round seven median p50 by round eight's after restoring column order. The self comparison divides left by right.

| Synthetic text | Round seven p50 / p95 | Round eight p50 / p95 | Separate builds | Forward | Reverse | Self |
|---|---:|---:|---:|---:|---:|---:|
| French with emoji | 2824.620/3193.695 | 1393.225/1691.870 | 2.03× | 2.02× | 2.01× | 0.99× |
| German opening hours | 1874.375/2043.535 | 849.990/1105.365 | 2.21× | 2.30× | 2.33× | 0.98× |
| Spanish paragraph | 2434.515/2728.975 | 1146.330/1383.715 | 2.12× | 2.14× | 2.13× | 0.99× |
| Chinese and French | 2374.105/2637.160 | 1000.955/1312.395 | 2.37× | 2.37× | 1.93× | 1.01× |
| Short Spanish sentence | 90.330/90.885 | 66.860/67.680 | 1.35× | 1.35× | 1.35× | 1.00× |
| œ at position 512 | 13959.730/15938.405 | 2852.520/3363.210 | 4.89× | 4.87× | 4.32× | 1.06× |
| Hangul at position 512 | 1317.760/1515.790 | 1347.765/1645.045 | 0.98× | 1.20× | 1.00× | 1.00× |
| Japanese paragraph | 1364.900/1524.120 | 1359.660/1636.285 | 1.00× | 1.24× | 1.00× | 1.00× |
| Korean paragraph | 1063.590/1297.340 | 1055.570/1284.935 | 1.01× | 1.17× | 1.00× | 0.97× |
| Chinese with digits | 1155.835/1503.700 | 1143.630/1392.870 | 1.01× | 1.20× | 1.01× | 1.00× |
| Traditional Chinese notice with brackets | 1755.175/2103.585 | 1775.085/2117.355 | 0.99× | 1.16× | 1.02× | 0.99× |
| Japanese with quotes and digits | 1247.340/1410.125 | 1245.615/1521.975 | 1.00× | 1.20× | 1.00× | 1.00× |
| 8,000 Han characters | 1035.225/1255.985 | 1032.915/1241.200 | 1.00× | 1.37× | 1.00× | 1.02× |
| Digits only | 42.760/43.345 | 42.835/43.235 | 1.00× | 1.01× | 1.05× | 0.94× |

Within U+00C0 through U+024F the detector skips × and ÷ and counts all remaining characters as letters. In the first four rows, both p50 and p95 fell in all eight runs in both module orders and in separate builds. The œ case places 508 multiplication and division signs between abc and œ to test the fourth letter at the model cutoff.

In separate builds, Hangul at position 512 increased p50 by 2.3% and p95 by 8.5%. Japanese paragraph and quoted Japanese p95 rose by 7.4% and 7.9%, respectively. For 8,000 Han characters the forward ratio was 1.37×, while reversed and separate builds both measured 1.00×. These timings cannot predict total OCR latency or accuracy. Subtitle frames still expire when the raw language list changes.

Run `./scripts/bench-recognition.sh` to compare OCR line merging and subtitle deduplication with `5295cc07c75d` or a local revision passed as the first argument. It checks output equality and reports p50 and p95 of batch averages in ns per call over 3 × 101 alternating batches. Screen capture, Vision, translation and rendering are excluded.

Run `./scripts/bench-recognition.sh --selection [REV]` for three short rounds of region OCR post-processing (Bash, Git and Rust). Round nine defaults to the revised round eight (`60545cae1e4e`). To compare earlier versions, use `7390d9efb2b6` for the original round eight, `864736549a6c` for the revised round seven, `44ab34115b2e` for the original round seven, `2b9fa6aa0f71` for round six, `e77c42612c6e` for round five or `eeb794571caa` for round four.

**Region OCR round thirteen review · Chinese and Japanese line boundaries**

Run `./scripts/bench-recognition.sh --selection --round13 13b08efa38da` against the original round thirteen build. Swap the builds with `./scripts/bench-recognition.sh --selection --round13 --reverse 13b08efa38da` or compare the working tree with itself using `./scripts/bench-recognition.sh --selection --round13 --self`. The merge checks UTF-8 prefixes to distinguish kana from ideographic spaces and to join common Han and kana characters without inserting a space.

All 104 cases ran on Linux x86_64 with rustc 1.99.1 pinned to CPU 2. Each round alternated build order over 2 warm-up pairs and 21 timed pairs. Values are the 13-round medians of batch-average p50 / p95 times in ns/call. Both orders show original → working tree. Same-build values show the change from A to B.

| Case | Forward | Swapped | Same build |
|---|---:|---:|---:|
| `capture/cjk` | 1001.5 / 1291.6 → 904.8 / 1157.1 | 980.8 / 1314.2 → 875.7 / 1163.3 | +1.9% / -20.4% |
| `capture/han2` | 83.3 / 84.8 → 80.7 / 115.1 | 81.5 / 125.7 → 80.3 / 116.3 | +0.4% / +2.5% |
| `lens/han2` | 91.5 / 126.6 → 87.4 / 90.4 | 89.4 / 123.3 → 87.6 / 113.0 | -0.8% / +0.1% |
| `capture/pair` | 84.1 / 85.4 → 82.7 / 84.5 | 81.1 / 148.7 → 82.5 / 133.5 | +0.5% / -0.6% |
| `capture/pad2` | 91.0 / 105.6 → 88.2 / 100.4 | 89.0 / 118.8 → 89.9 / 128.6 | -0.9% / -0.4% |
| `lens/pad2` | 97.1 / 129.0 → 93.8 / 99.3 | 95.5 / 151.5 → 95.4 / 152.8 | -2.1% / -15.7% |
| `lens/far3` | 847.8 / 945.1 → 866.0 / 936.2 | 862.5 / 973.1 → 879.9 / 1029.9 | -2.7% / -0.9% |

For the 32-line Chinese and Japanese case `capture/cjk`, p50 fell by 9.7% and 10.7%. Omitting the revision selects the revised round twelve build `a425d9372e31`, against which p50 fell by 10.9% and 7.4%. Against the original round thirteen build, p50 fell in both orders for 24 cases, rose for 25 and tied or changed direction for 55. `lens/far3` was about 2% slower. Same-build p95 differed by 20.4% for `capture/cjk`. Timing covers merging and dropping synthetic inputs and results only. It cannot establish end-to-end OCR latency.

**Region OCR round thirteen · Trimming two lines**

Run `./scripts/bench-recognition.sh --selection --round13` against the revised round twelve build `a425d9372e31`. Run `./scripts/bench-recognition.sh --selection --round13 --reverse` to swap builds or `./scripts/bench-recognition.sh --selection --round13 --self` to measure same-build variation. The suite keeps all 84 cases and adds ten two-line inputs for both capture and subtitles, bringing the total to 104. Lines with clean edges pass through unchanged. Other lines lose ASCII padding first, then any remaining Unicode whitespace.

On Linux x86_64 with rustc 1.99.1 pinned to CPU 2, both outputs matched for 2,048 inputs before timing. Each round alternates build order with 2 warm-up pairs and 21 timed pairs. Values are the medians over 13 rounds of batch-mean p50 / p95 in ns/call. Both orders show baseline → working tree. The last column compares B with A for the same build.

| Case | Forward | Swapped | Same build |
|---|---:|---:|---:|
| `capture/pair` | 80.9 / 115.1 → 79.5 / 81.0 | 80.7 / 82.0 → 79.9 / 82.0 | -1.0% / +35.4% |
| `capture/hyphen` | 96.8 / 125.6 → 86.1 / 89.0 | 98.2 / 98.9 → 87.8 / 90.9 | +0.3% / +30.1% |
| `capture/pad2` | 100.3 / 132.9 → 88.9 / 125.0 | 100.9 / 125.6 → 88.6 / 91.7 | +0.0% / +0.4% |
| `lens/pad2` | 106.3 / 137.9 → 95.1 / 126.9 | 107.2 / 132.1 → 94.5 / 97.2 | +0.7% / -23.1% |
| `capture/mix2` | 109.7 / 111.8 → 110.7 / 113.4 | 110.4 / 115.1 → 111.7 / 144.4 | -0.9% / -10.7% |
| `capture/none2` | 75.7 / 107.5 → 69.3 / 70.7 | 76.0 / 77.4 → 69.7 / 71.0 | -0.3% / +0.1% |
| `lens/none2` | 76.9 / 77.6 → 70.1 / 71.6 | 76.8 / 80.6 → 70.7 / 72.9 | -0.3% / -11.4% |
| `capture/cjk` | 954.6 / 1236.5 → 979.0 / 1264.7 | 973.0 / 985.9 → 1006.5 / 1231.8 | -0.5% / -12.5% |
| `capture/32` | 969.3 / 1251.9 → 952.4 / 1073.2 | 989.3 / 1010.6 → 1007.1 / 1289.8 | -2.9% / -1.7% |
| `lens/dense32` | 552.2 / 620.6 → 559.2 / 641.0 | 565.9 / 617.5 → 561.6 / 607.6 | -1.2% / -0.4% |

Across both orders, p50 fell 10.5%–12.2% for ASCII-padded capture and subtitle inputs (`pad2`) and 10.6%–11.1% for hyphenated capture. Of 104 cases, 35 had lower p50 in both orders and 24 had higher p50 in both. The 32-line Chinese and Japanese capture (`capture/cjk`) was 2.6%–3.4% slower and remained 2.4%–3.2% slower in a 12-case recheck. For `capture/pair`, same-build p95 differed by 35.4% and the p50 direction reversed on recheck. These timings cover synthetic text merging and disposal only. They do not establish end-to-end OCR latency.

**Region OCR round twelve review**

Run `./scripts/bench-recognition.sh --selection --round12 2eadb3e9e381` against the original round twelve build. Use `./scripts/bench-recognition.sh --selection --round12 --reverse 2eadb3e9e381` to swap builds or `./scripts/bench-recognition.sh --selection --round12 --self` to measure same-build variation. For each 16-byte block, subtitle processing uses one XOR to check for a full block of line feeds (LF) and locate the first differing byte. The limit on repeated in-place moves remains 512 bytes.

Linux x86_64, rustc 1.99.1, pinned to CPU 2. The benchmark checks both capture and subtitle outputs for 2,048 inputs before timing the same 84 cases. Each round alternates which build goes first across 2 warm-up pairs and 21 timed pairs. The table gives the median of 12 rounds of batch-mean p50 and p95 times (ns/op). Reversed columns show original → revised. Timing covers synthetic text merging and release, excluding capture, Vision and display.

| Case | Original p50 / p95 | Revised p50 / p95 | Reversed p50 | Reversed p95 |
|---|---:|---:|---:|---:|
| `lens/run18` | 66.5 / 105.5 | 62.9 / 63.3 | 66.8 → 63.2 | 67.4 → 64.2 |
| `lens/run19` | 67.3 / 69.9 | 63.4 / 64.1 | 67.7 → 63.6 | 68.2 → 64.3 |
| `lens/run34` | 69.5 / 70.3 | 63.8 / 64.5 | 69.8 → 64.2 | 70.5 → 64.8 |
| `lens/run35` | 70.5 / 71.2 | 64.5 / 65.0 | 70.9 → 64.8 | 71.7 → 65.2 |
| `lens/odd255` | 143.6 / 181.8 | 90.5 / 109.8 | 142.3 → 91.0 | 183.6 → 96.9 |
| `lens/long-run` | 143.2 / 179.8 | 90.3 / 101.5 | 142.5 → 91.2 | 193.4 → 97.2 |
| `lens/more-runs` | 418.9 / 466.8 | 305.6 / 346.0 | 425.5 → 308.7 | 483.1 → 359.7 |
| `lens/dense32` | 554.3 / 681.7 | 559.4 / 627.7 | 552.9 → 561.0 | 643.0 → 670.1 |
| `lens/wide512` | 904.5 / 1041.8 | 923.7 / 1080.5 | 905.7 → 928.6 | 1026.0 → 1177.9 |
| `capture/pair` | 82.2 / 83.5 | 81.7 / 119.1 | 81.7 → 82.3 | 85.2 → 102.8 |

For runs of 255 and 256 LFs, p50 fell 36.0%–37.0% across both orders. Same-build p50 varied by less than 0.7%. The p95 for `run35` fell 8.7%–9.1%. Of 84 cases, 31 had lower p50 in both orders and 15 had higher p50 in both. The rest were mixed or tied. The p50 rose 0.9%–1.5% for `dense32` and 2.1%–2.5% for `wide512`. The p95 for `capture/pair` rose 20.7%–42.6%, with increases ranging from 1.5% to 58.0% across two repeats of a 20-case subset. These short runs cannot predict end-to-end OCR time.

**Region OCR round twelve**

Run `./scripts/bench-recognition.sh --selection --round12` against the revised round eleven build `8ed7cbc27f86` or append a local revision. Use `./scripts/bench-recognition.sh --selection --round12 --reverse` to swap builds or `./scripts/bench-recognition.sh --selection --round12 --self` to measure same-build variation. Subtitle processing skips consecutive line feeds (LF) in 16-byte blocks. A partial final block can overlap confirmed LFs to locate the first different byte. The limit on repeated in-place moves remains 512 bytes.

Linux x86_64, rustc 1.99.1, pinned to CPU 2. The benchmark compares both capture and subtitle outputs for 2,048 inputs before timing 84 cases. Each round alternates which build goes first across 2 warm-up pairs and 21 timed pairs. The table shows the median of 12 rounds of batch-mean p50 and p95 times (average of the sixth and seventh sorted values, ns/op). Reversed results are shown as baseline → working tree. Timing covers synthetic text merging and release only. Capture, Vision and display are excluded.

| Case | Baseline p50 / p95 | Working tree p50 / p95 | Reversed p50 | Reversed p95 |
|---|---:|---:|---:|---:|
| `lens/odd255` | 201.9 / 258.6 | 187.8 / 239.2 | 203.0 → 190.5 | 267.5 → 260.1 |
| `lens/long-run` | 204.1 / 250.0 | 189.6 / 243.5 | 203.9 → 191.0 | 258.0 → 245.6 |
| `lens/near-run` | 201.5 / 249.4 | 187.3 / 242.9 | 206.1 → 190.1 | 269.8 → 244.1 |
| `lens/more-runs` | 564.5 / 624.8 | 532.4 / 612.6 | 564.5 → 522.1 | 733.3 → 598.2 |
| `lens/run18` | 94.4 / 135.0 | 93.0 / 97.6 | 92.9 → 90.8 | 97.0 → 93.1 |
| `lens/run19` | 93.2 / 104.6 | 93.7 / 105.8 | 91.7 → 92.1 | 111.1 → 112.8 |
| `lens/run35` | 97.8 / 101.5 | 97.5 / 155.5 | 95.9 → 96.2 | 117.2 → 145.9 |
| `lens/dense16` | 1010.6 / 1210.1 | 937.6 / 1118.1 | 1029.6 → 1011.6 | 1150.6 → 1160.5 |
| `lens/four512` | 191.3 / 322.8 | 193.8 / 245.0 | 183.0 → 182.2 | 237.8 → 228.2 |
| `lens/one-lf` | 67.4 / 69.0 | 70.2 / 72.4 | 69.5 → 69.6 | 70.8 → 108.3 |
For 255 and 256 consecutive LFs, p50 fell 6.2–7.1% in both orders, with same-build differences of at most 0.3%. A ten-case rerun showed about a 2% drop for these cases in the original order and a 1% increase in reverse. The full run showed a 24.5–53.2% increase in `run35` p95. The ten-case rerun showed a 4.5% drop and a 5.9% increase. Same-build p50 differed by 4.7% for `dense16`, and `four512` p50 moved in opposite directions. Results depend on the case mix and build order. They do not establish an overall OCR speedup.

**Region OCR round eleven revisited**

Run `./scripts/bench-recognition.sh --selection --round11 07b2d74eedb0` against the original round eleven, `./scripts/bench-recognition.sh --selection --round11 --reverse 07b2d74eedb0` to swap the builds and `./scripts/bench-recognition.sh --selection --round11 --self` to measure variation between identical builds. Subtitle processing checks the first 32 possible pair positions exactly, then skips groups of 32 that cannot contain adjacent line feeds (LF). Exact matching resumes at the first candidate group. The 512-byte limit on repeated moves is unchanged.

Linux x86_64, rustc 1.99.1, pinned to one CPU. Each run checks capture and subtitle output on 2,048 inputs before timing 66 cases. Each round alternates build order across 2 warm-up pairs and 21 timed pairs. Values are the medians of eleven rounds of batch-mean p50 and p95 in ns/call. The last column restores the original → revised order. Timing covers merging and dropping synthetic inputs and results.

| Case | Original p50 / p95 | Revised p50 / p95 | Faster rounds p50 / p95 (of 11) | Swapped p50 |
|---|---:|---:|---:|---:|
| `lens/no-fifth` | 493.1 / 563.5 | 428.9 / 472.2 | 11 / 11 | 495.9 → 428.7 |
| `lens/no-third` | 449.9 / 509.2 | 384.7 / 441.9 | 11 / 9 | 445.2 → 379.4 |
| `lens/block` | 365.7 / 432.9 | 291.3 / 347.0 | 11 / 11 | 365.8 → 289.6 |
| `lens/crlf` | 238.2 / 280.6 | 190.6 / 226.9 | 11 / 11 | 236.4 → 189.1 |
| `lens/four512` | 135.0 / 165.9 | 135.0 / 170.5 | 5 / 4 | 134.0 → 135.5 |
| `lens/four513` | 143.5 / 176.6 | 144.8 / 176.1 | 0 / 6 | 146.5 → 145.6 |
| `lens/dense16` | 823.9 / 883.0 | 834.6 / 903.0 | 5 / 3 | 818.4 → 841.0 |

In both orders, p50 fell by 13.0%–13.6% for `no-fifth`, where four LF pairs are followed by isolated line feeds. At the exact move limit, `four512` showed no consistent p95 improvement. It rose 2.8% in the first run, fell 2.3% with the builds swapped and differed by 12.8% between identical builds. At the precision shown, p50 fell in both runs for 12 cases and rose in both for 13, including a 1.3%–2.8% increase for `dense16`. These figures cover text processing alone.

**Original round eleven comparison**

Run `./scripts/bench-recognition.sh --selection --round11` against the reviewed round-ten code (`f8efd8d57512`), or append a local revision. Use `./scripts/bench-recognition.sh --selection --round11 --reverse` to swap the two builds and `./scripts/bench-recognition.sh --selection --round11 --self` to compare two copies of the working tree. The script checks capture and subtitle output byte for byte on 2,048 inputs before timing 66 cases.

Round eleven skips long gaps without line feeds (LF) after the first run of two or more LFs. Only repeated moves caused by later pairs count toward the 512-byte budget. When a new string is needed, the copy loop handles each remaining run at once and keeps half its LFs, rounded up.

Linux x86_64, rustc 1.99.1, pinned to one CPU. Each round alternates which version runs first across 2 warm-up pairs and 21 timed pairs. Each round yields the p50 and p95 of batch means. The table shows the median of eleven rounds for each metric in ns/call. The last column restores the order to round ten → round eleven. Timing covers merging and dropping inputs and results. It excludes setup, screen capture, Vision, translation and display.

| Case | Round 10 p50 / p95 | Round 11 p50 / p95 | Faster rounds p50 / p95 (of 11) | Swapped p50 |
|---|---:|---:|---:|---:|
| `lens/wide1k` | 247.4 / 289.9 | 198.2 / 234.0 | 11 / 11 | 275.1 → 209.0 |
| `lens/wide4k` | 1032.0 / 1157.8 | 779.3 / 858.7 | 11 / 11 | 1048.1 → 825.7 |
| `lens/wide-five` | 1088.8 / 1190.8 | 806.9 / 878.8 | 11 / 10 | 1100.8 → 810.1 |
| `lens/runs512` | 1115.9 / 1264.1 | 847.0 / 918.9 | 11 / 11 | 1043.8 → 850.8 |
| `lens/runs516` | 1119.4 / 1290.5 | 902.6 / 1062.8 | 11 / 8 | 1081.9 → 905.5 |
| `lens/second-run` | 1714.4 / 1851.6 | 503.0 / 574.1 | 11 / 11 | 1730.2 → 530.9 |
| `lens/more-runs` | 2734.7 / 3308.6 | 459.4 / 526.1 | 11 / 11 | 2700.9 → 451.4 |
| `lens/four512` | 136.8 / 161.5 | 136.2 / 168.4 | 11 / 5 | 136.4 → 134.6 |
| `lens/four513` | 145.2 / 148.7 | 143.7 / 178.3 | 11 / 6 | 145.6 → 146.4 |
| `lens/gap-four` | 167.8 / 206.1 | 161.9 / 204.9 | 11 / 8 | 167.8 → 161.8 |
| `lens/dense` | 1427.7 / 1629.9 | 1307.6 / 1391.6 | 11 / 11 | 1418.9 → 1308.8 |
| `lens/no-fifth` | 501.7 / 563.3 | 510.9 / 559.2 | 3 / 6 | 508.5 → 528.6 |
| `capture/wrap` | 853.5 / 1095.4 | 857.8 / 917.3 | 7 / 6 | 888.2 → 886.9 |

For gaps of 1 KiB and 4 KiB, p50 fell by 19.9%–24.5% in both build orders. In `second-run`, a 1 KiB gap precedes 256 LFs. In `more-runs`, eight runs contain 63 LFs each. The respective decreases were 69.3%–70.7% and 83.2%–83.3%. Four pairs at the 512-byte limit improved by just 0.4%–1.3%. Of the 66 cases, 30 were faster in both orders at the precision shown and 13 were slower, including a 1.8%–4.0% increase for `no-fifth`. The largest p50 difference between identical builds was 3.7%.

Run `./scripts/bench-recognition.sh --selection --round10` for ten short rounds against round nine (`fcb1ae461d96`). Append a local revision to change the baseline. Use `./scripts/bench-recognition.sh --selection --round10 --reverse` to swap the compiled versions or `./scripts/bench-recognition.sh --selection --round10 --self` for two copies of the working tree. The script checks screenshot and subtitle text on 2,048 synthetic inputs and times 56 cases. Each round alternates the starting version over 2 warm-up and 21 timed batch pairs. The timer includes merging and releasing the inputs and results. It excludes fixture setup, capture, Vision, translation and display.

Subtitles remove half the line feeds (LF) in the first run of two or more, rounding down. With at most 47 bytes left, the code removes later pairs from right to left in place. For longer suffixes, the last LF limits the number of possible pairs. If the worst case fits the 512-byte budget for repeated moves, the same in-place path applies. Otherwise, the code checks up to three more pairs before deciding whether to allocate.

Linux x86_64, rustc 1.99.1, one CPU. Each round yields a p50 and p95 from the 21 timed batch averages in ns/call. For each percentile, sort the ten results and average the fifth and sixth. Counts use unrounded times. The last column restores baseline → working tree order after swapping.

| Case | Round nine p50 / p95 | Round ten p50 / p95 | Lower p50 / p95 (of 10) | Swapped p50 |
|---|---:|---:|---:|---:|
| `lens/three` | 71.2 / 72.6 | 67.6 / 68.3 | 10 / 8 | 72.1 → 67.1 |
| `lens/six` | 83.6 / 87.0 | 77.9 / 78.6 | 10 / 7 | 85.3 → 78.7 |
| `lens/five-pairs` | 124.8 / 138.0 | 81.3 / 94.9 | 10 / 10 | 126.2 → 79.4 |
| `lens/short47` | 125.5 / 127.4 | 94.5 / 111.8 | 10 / 6 | 127.8 → 93.5 |
| `lens/short48` | 126.1 / 143.7 | 94.5 / 109.2 | 10 / 9 | 128.4 → 94.0 |
| `lens/long-run` | 1397.9 / 1485.2 | 151.1 / 183.7 | 10 / 10 | 1399.4 → 154.0 |
| `lens/near-run` | 1393.4 / 1427.7 | 154.7 / 195.0 | 10 / 10 | 1392.9 → 158.0 |
| `lens/four512` | 129.0 / 164.3 | 135.5 / 171.4 | 0 / 3 | 130.0 → 136.0 |
| `lens/wide1k` | 241.8 / 280.5 | 248.0 / 286.2 | 1 / 4 | 238.5 → 246.9 |
| `capture/wrap` | 892.1 / 905.9 | 894.3 / 907.9 | 3 / 5 | 900.2 → 899.6 |

Across both runs, p50 fell by 5.1–6.9% for three separate pairs, 6.8–7.7% for six consecutive LFs and 89.0–89.2% for 256 consecutive LFs. Four pairs at the move limit and a 1 KiB gap took 2.6–5.0% longer.

To isolate the change to suffix handling, append `bdb235b73f74` after `--round10` or `--round10 --reverse`. The 48-byte case fell from 131.0 to 95.6 ns and from 130.4 to 95.0 ns at p50. In both same-version checks the p50 gap for this case was 0.2%. For `lens/odd-runs`, the same-version difference was +57.4% on the first run and +0.2% on a repeat. These are synthetic text timings only.

Run `./scripts/bench-recognition.sh --selection --round9 28a8abd31769` to compare the working tree with the original round nine. The following table records the earlier round-nine revision. Omit the revision for the round eight baseline or use `--self` to compare two copies of the working tree. The script runs the text tests, checks exact screenshot and subtitle output on 2,048 synthetic inputs and times 48 cases. Each round alternates the two versions for 2 warm-up pairs and 21 timed pairs. The table reports the median across rounds of each round’s p50 and p95 batch averages in ns per call. Lower times are counted before rounding. Timing includes merging and dropping inputs and outputs. It excludes fixture setup, screen capture, Vision, language detection, subtitle deduplication, translation and display.

Round nine collapsed non-overlapping pairs of adjacent line feeds (LF). With up to four pairs, that version added the byte lengths of the suffixes following each pair from the second onward. It reused the string if the sum was at most 512 bytes. Larger sums or a fifth pair triggered a single allocation. After each of the first four pairs, the search skipped to the next LF if at least 128 bytes remained in the search range.

Linux x86_64, rustc 1.99.1, one CPU. The last column shows a second run with the versions swapped, still listed as baseline → working tree.

| Case | Original round nine p50 / p95 | Revised p50 / p95 | Lower p50 / p95 (of 9) | Swapped p50 |
|---|---:|---:|---:|---:|
| `lens/four-pairs` | 125.7 / 156.6 | 86.2 / 87.3 | 9 / 9 | 126.0 → 87.0 |
| `lens/four512` | 140.7 / 177.1 | 131.0 / 133.1 | 9 / 8 | 139.6 → 130.0 |
| `lens/four513` | 141.3 / 175.5 | 140.3 / 173.3 | 8 / 4 | 140.1 → 141.9 |
| `lens/five-pairs` | 138.5 / 172.0 | 124.8 / 159.7 | 9 / 5 | 136.7 → 123.7 |
| `lens/dense` | 1627.3 / 1725.3 | 1428.1 / 1512.4 | 9 / 9 | 1621.6 → 1416.0 |
| `lens/long-run` | 1642.8 / 1750.4 | 1399.3 / 1432.1 | 9 / 9 | 1644.4 → 1379.3 |
| `lens/dense16` | 882.1 / 1001.5 | 893.8 / 937.0 | 2 / 3 | 885.0 → 885.4 |
| `lens/block` | 441.6 / 530.0 | 371.0 / 423.9 | 9 / 9 | 443.0 → 379.0 |
| `lens/crlf` | 282.9 / 321.7 | 233.2 / 269.6 | 9 / 9 | 281.4 → 234.2 |
| `lens/far4` | 1337.7 / 1439.0 | 944.0 / 999.2 | 9 / 9 | 1344.8 → 925.3 |
| `lens/far5` | 1344.0 / 1441.4 | 937.2 / 987.2 | 9 / 9 | 1347.9 → 906.4 |
| `lens/no-fifth` | 535.6 / 604.7 | 481.5 / 538.1 | 9 / 9 | 552.6 → 497.9 |
| `lens/three` | 69.4 / 99.4 | 70.9 / 72.1 | 0 / 4 | 69.6 → 72.7 |
| `lens/six` | 81.9 / 87.9 | 83.4 / 84.7 | 0 / 5 | 81.6 → 84.8 |
| `capture/wrap` | 873.2 / 1122.0 | 880.7 / 1153.3 | 3 / 4 | 872.6 → 857.2 |

Both runs were faster for four pairs in a short subtitle, dense line feeds and a 4 KiB gap before the fourth or fifth pair. For three pairs in a short subtitle, p50 rose by 1.5 and 3.1 ns. English screenshot wrapping showed no consistent change in p95. It rose from 1122.0 to 1153.3 ns in the first run and fell from 919.2 to 882.9 ns after swapping the versions.

The [macOS CI and signature drafts](docs/ci/README.md) are inactive. The distribution check inspects a signed, stapled app without modifying it.

### Release checks

- Run Rust and Node tests and require a clean `cargo clippy --all-targets -- -D warnings` run.
- Dynamic linking restricted to `/System/Library` and `/usr/lib`
- Bundle verification checks `Identifier=app.glance.translator`, bound Info.plist, and sealed resources

## Documentation

- [CHANGELOG.md](CHANGELOG.md)
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/RELEASE.md](docs/RELEASE.md)

## License

Glance is released under the [MIT License](LICENSE). Copyright © 2026 lyinet.

---

<div align="center">
  <strong>Understand the moment. Remember what you meet.</strong><br/>
  <sub>Glance · Rust + Tauri 2 · Apple Vision OCR · BYOK</sub>
</div>
