<div align="center">

<img src="docs/assets/hero.svg" alt="Glance on macOS translates a selected English caption into Chinese and marks the third encounter with the word beacon." width="100%" />

**English** · [简体中文](README.md) · [繁體中文](README.zh-TW.md)

</div>

# Glance

Glance is a macOS menu bar app for reading in another language. Capture a subtitle or copy a sentence, click a word to see its meaning in context, then review it in the sentence where you found it.

**v0.99.0** · Release Candidate · macOS 11.0+ · [MIT](LICENSE)

Apple Vision reads text on your Mac. Online translation sends the text and relevant context to the OpenAI-compatible service you configure. You can also run a local model or install a dictionary pack.

- [Install on macOS](#install-on-macos) · [Translation and word lookup](#translation-and-word-lookup) · [Wordbook and tags](#wordbook-and-tags)
- [SRS review](#srs-review) · [Mistakes and dictation](#mistakes-and-dictation) · [Anki and study lists](#anki-and-study-lists)
- [Stats and reports](#stats-and-reports) · [History and backups](#history-and-backups)
- [Settings and shortcuts](#settings-and-shortcuts) · [Known limitations](#known-limitations) · [Development and license](#development-and-license)

## Install on macOS

### Build the app from source

The version above identifies the source tree. You need the Xcode Command Line Tools, a Rust toolchain with Cargo and the Tauri 2 CLI.

```bash
xcode-select --install
cargo install tauri-cli --version "^2" --locked
```

Skip tools you already have. Wait for the system tools to finish installing before running Cargo. If you already have a checkout, skip the first two lines below and run the remaining commands from its root.

```bash
git clone https://github.com/lyinet/glance.git
cd glance
./scripts/package-check.sh --bundle
open src-tauri/target/release/bundle/macos/Glance.app
```

The packaging script builds and checks Glance.app. Once it launches, look for Glance in the menu bar.

### First translation

1. Glance starts in **English**. Choose **English**, **简体中文** or **繁體中文** under **Settings → Interface language**. Click **Save** to keep your choice across restarts.
2. Choose **Set up service**. Enter the **API base URL**, **Model** and the key required by your provider. A local service such as Ollama can run without a key.
3. Click **Test connection**, then **Save**. The **Configured** badge alone does not confirm that the service is reachable.
4. Copy `The beacon flashed twice.` and press **⌘⇧2**. Clipboard translation works without Screen Recording permission.

**Settings** lets you set three languages independently. The interface starts in English, **OCR language** uses automatic detection and **Translate to** defaults to Simplified Chinese.

Translation targets include Simplified and Traditional Chinese, English, Japanese and Korean. Choose **Auto (Chinese ↔ English)** to switch direction with the source text.

### Allow screen capture

For screen capture and **Subtitle Lens**, choose **Open System Settings** and allow Glance to record the screen in the privacy settings.

If the app is missing, use **Show Glance.app** and add it with **+**. Return to Glance and click **Check again**. Quit and reopen the app if the permission still appears off.

## Translation and word lookup

| What you are reading | Default shortcut | What to do |
| --- | --- | --- |
| Image, PDF or video frame | ⌘⇧1 | Drag around the text for local OCR. |
| Selectable text | ⌘⇧2 | Select and copy text in the other app first. |
| Changing subtitles | ⌘⇧3 | Draw a box around the subtitle area for repeated OCR. |

### Look up a word in context

Click an English word such as `beacon` in the source to look it up in context. You can also press Tab to reach the source, use ← → to select a word and press Enter or Space. Choose **‹ Back to sentence** to return.

- Use **Edit source** to fix OCR errors, then press **⌘↩** to translate the corrected text.
- Choose **Explain** for a fuller explanation. Switch model profiles to compare translations.
- Press **⌘S** for the source or **⌘⇧S** for the completed translation. Press again to stop.

### Follow subtitles

When selecting an area for **Subtitle Lens**, press Tab to switch displays. Frame just the subtitle lines. Click a word in the source subtitles to look it up.

The floating bar lets you pause, reselect the area, hide the source, resize text and change opacity. Adjust **Subtitle sampling interval** in **Settings** to change how often Glance reads the screen.

### Try the offline dictionary

1. In **Settings → Offline dictionary**, click **Open dictionary folder**. Copy the sample [dictionary.tsv](docs/dictionary.tsv) there with its original name.
2. Click **Reload pack**. Set the target to Simplified Chinese, save and look up `glance` in dictionary mode. The sample returns `n. 一瞥`.
3. To prevent online fallback for lookups, enable **Use only the offline pack in dictionary mode** and save. This setting applies only to dictionary mode. Sentences, explanations and subtitles can still use the service.

A match uses the pack’s definition without a service request or a new history record. A miss can fall back to the cache, local history and then the service unless you enable the option above.

Use UTF-8 with no header. Each line contains a target code (`zh-CN`, `zh-TW`, `en`, `ja` or `ko`), a term and a plain-text meaning separated by tabs. Reload after edits.

## Wordbook and tags

Press **⌘B** to open the **Wordbook**. By default, Glance saves eligible English words and short phrases after a successful dictionary lookup. To choose what to keep, turn off **Save words I look up to my wordbook** in **Settings**.

To save a phrase manually, select up to 80 characters in the source and click **Save word**. With no selection, Glance uses the entire source in dictionary mode or for texts of four words or fewer. The same 80-character limit applies.

Open `beacon` to see its saved sentences and source apps. Glance keeps up to six example sentences per entry. Edit the meaning, add a note and tag it `travel`.

Star words to find them again. Archive a word to take it out of review while keeping the entry. Seeing a familiar word near its due time can advance the schedule without counting as a rating.

### Find words by due date

**Due date** uses the local calendar on your Mac. Counts cover all matching pages. Each word counts once per filter, even when the date ranges overlap.

| Filter | Included words |
| --- | --- |
| **Overdue** | Due before local midnight at the start of today |
| **Due today** | The entire day, including later today |
| **Due tomorrow** | Tomorrow from midnight to midnight |
| **This week** | From today through Sunday |
| **All** | No date restriction, including mastered and archived words |

Combine with **Due** to see only words ready now. If you see **No matches**, use **Clear filters** to reset search and filters while keeping the sort order.

### Organize by tag

In the **Wordbook**, choose **Group by tag**. Search, tag filters and **All**, **Starred**, **Due** or **Archived** narrow the list before grouping.

Tags and words appear in A–Z order, with **No tags** last. A word with two tags appears in both groups. Choose **Show as a list** to restore your previous order.

**Copy Markdown** copies matching words from all pages in the displayed order. Use the flat list for one row per word or the grouped view to keep the tag headings.

### Edit or export a selection

1. In **Wordbook**, choose **Batch tags**. Click words or use **Select all matches** across all pages. A word in multiple groups counts once.
2. Enter one tag of 1–24 characters and choose **Add tag** or **Remove tag**. Tags are trimmed and lowercased. Each word holds up to 10 tags.
3. To export without editing, choose **Copy selected as Markdown** or **Export selected Anki TSV**. The TSV columns are Front, Back and Tags.
4. Click **Done** or press Esc. Changing search or filters clears the selection. Paging, sorting and grouping preserve it.

### Bring in a list

Choose **Paste words…** to paste rows from a spreadsheet as TSV or CSV. Include a word and meaning, optionally followed by an example. Try this CSV with two sample entries.

```csv
word,meaning,example
harbor,港口,We sailed into the harbor.
tide,潮汐,The tide is rising.
```

Use **Preview words** to check the list, then **Add words**. Existing words keep their saved details.

For a file, choose **Import words…** and select Glance wordbook JSON or UTF-8 CSV or TSV. Use headers `word` and `meaning` with an optional `example` column, separated by commas or tabs. All six Glance export columns also work. JSON can carry review progress for new entries.

The table preview shows the first 10 valid records, up to 10 invalid row numbers and counts for the whole file. **Skip duplicates** keeps local entries and the first valid occurrence in the file. **Merge meanings** appends distinct meanings up to 500 characters, keeping notes, tags and review dates. Repeated or oversized additions are skipped.

Only **Confirm import** writes changes. Cancel leaves the wordbook untouched. The result counts additions, merged rows, skipped duplicates and invalid rows. New table entries start a fresh schedule.

### Merge wordbooks

Open **Wordbook → Merge wordbooks**. Use the current wordbook as the first book or select a file, then choose the second file. Use distinct **Export words JSON** files (up to 20 MiB each). With two files, existing local words are protected. The combined local book can hold up to 20,000 words for this operation.

Choose **Preview merge**. Matching ignores case and extra whitespace. The first occurrence in each file wins. Compare duplicate words 12 at a time and choose **Meaning** and **Review progress** independently, for all pages or individual words. The first book supplies notes, tags, stars and archive status for shared words. Daily totals and dictation history stay local.

**Confirm merge** writes one batch. **Cancel** leaves the book untouched. For the latest batch, open **Import history** → **Preview undo** → **Confirm undo**. This removes additions and restores original entries and schedules, protecting later ratings and edits.

### Import history

In **Wordbook → Import history**, select a file, paste or wordbook merge batch to see its time, source, additions, merged rows, skipped duplicates and invalid rows. The details show the affected words and how meanings and schedules changed, 20 words per page. Multiple rows can merge into one word. Undo counts that word once. Only imports that change the wordbook create a record.

For the latest batch, choose **Preview undo**. Check how many words will be removed and how many entries will be restored, then choose **Confirm undo** or **Cancel**. Words reviewed or changed since import, including automatic Echoes, are kept. Deleted words stay deleted. If nothing can be undone safely, confirmation is disabled. If the book changes after preview, refresh history and preview again.

Undo works once for the latest batch. Earlier batches remain available to inspect. Local snapshots stay in the wordbook file even after undo and are excluded from exported backups. Restoring a backup that changes the book closes the previous undo.

## SRS review

Glance uses spaced repetition (SRS). A word you save for the first time is due one day later. Your ratings determine subsequent intervals. Archived and mastered words stay out of the regular queue.

### Choose a starting point

| Goal | Where to start | Order |
| --- | --- | --- |
| Review right away | **⌘3** → **Echo** | Earliest due first |
| Plan a session | **Wordbook → Today’s queue** | Time overdue relative to the review interval |
| Catch up | **Today’s queue → Review overdue words only** | Oldest local due date first |

**Today’s queue** separates words due now from those due later today (UTC). For example, a word one day overdue on a two-day interval ranks ahead of one two days overdue on a ten-day interval.

The start button shows the batch size. For example, **Review first 10** starts a round of 10 words. Each batch takes up to 30 words due now. Overdue-only review keeps the current tag scope and includes only words due before local midnight at the start of today.

### Review decks

Open **Wordbook → Review decks**. Choose **New deck**, enter a unique name (1–48 characters), then combine a tag (including **No tags**), a mastery stage and a due date. Choose **All tags** or **All active stages** to leave that filter open. **All due now** includes every active word already due, including overdue words. **Today so far** starts at midnight UTC, **Before today** covers earlier dates, and **At least 7 days late** means seven full days.

The preview shows matches and how many fit today’s tag limits. Choose **Save deck**, then **Review deck**. Each round takes up to 30 matching words in the usual risk order. **Undo last rating** restores the schedule and allowance. Continuing stays in this deck. Use **Refresh** if no words are available yet.

Saved filters survive restarts and pick up changes to the wordbook. Select a deck to edit or rename it and save again. Names ignore case and surrounding spaces. **Delete deck** asks for confirmation and keeps the words and ratings.

### Roots and affixes

Open **Wordbook → Roots and affixes**. Glance uses a built-in word list and spelling rules to recognize 36 common word parts. Choose a group under **Roots**, **Prefixes** or **Suffixes** to see its meaning, a sample sentence and your matching words. Each entry shows its definition, Echo stage and most recent usable example when available. If the list is empty, save a word such as `prediction` and choose **Refresh**.

`prediction` belongs to `pre-`, `dict` and `-tion`. It counts once in the overall total and once in each matching group. The mastery percentage is the share of words at Echo stage 8. Archived words are excluded. Mastered words remain visible in the group.

Choose **Practice this group** for up to 30 unmastered words, due words first, within daily tag limits. Recall the highlighted part and the whole word, then choose **Show answer**. **Good** keeps the original due date for early practice. **Again** makes the word due immediately in **Today’s queue**. **Skip** leaves progress unchanged. Use **Undo last rating** before moving on. If a save fails, retry the rating. If a word or group changed, choose **Refresh**.

### Mistakes by cause

After a miss, choose **Spelling**, **Meaning**, **Listening** or **Context** under the word. Change the label by choosing another, or select it again to remove it. Open **Wordbook → Mistakes by cause** to see each cause’s share and the most frequent ones. The window keeps up to 1,000 tags and retries on this device.

Choose a cause’s practice button for up to 30 active words, most missed first. Type the spelling, recall a meaning, play the word or fill in the original sentence. If no sentence fits, make your own. Ratings update the review schedule and respect daily limits. **Recent retries** shows whether each word improved. A correct retry removes that word from just that cause’s queue. Skipping leaves it pending.

[How it works](docs/ARCHITECTURE.md#cause-practice-en) · [Verification steps](docs/QA.md#cause-practice-en)

### Guess from context

Open **Wordbook → Guess from context**. You need four distinct Chinese meanings and at least one word in progress with a usable English example. Glance tries recent encounters first, then dictionary examples. Archived words are excluded. Mastered words can supply distractors.

For example, in `The ____ lit our path.`, choose **灯笼** for `lantern`. Each round covers up to 10 words. The other three choices favor the same part of speech and a similar meaning length. After 3 correct answers in a row, the initial disappears and you get the three closest choices. A miss restores the hint.

Each answer reveals the original sentence, the correct meaning and your time. **See results** shows your round score. Recent accuracy uses the last 50 answers saved on this device, including unfinished rounds. After a miss, **Add to today’s queue** makes the word due now. Answering alone leaves your review schedule unchanged.

### Leech repair plan

Open **Wordbook → Leech repair plan**. A word in progress with an unresolved lapse qualifies after 3 lifetime **Again** ratings or 2 drops from an interval longer than one day to one day. Drop tracking starts with this version. Each row shows the lapse count, last lapse in local time, interval drops and progress toward graduation.

- Expand a word and use **Save note** to update its Wordbook mnemonic (up to 500 characters).
- **Reset and relearn** clears the interval and correct streak, restores default ease and makes the card due now. It keeps your notes and review history.
- **Suspend** temporarily archives the word and removes it from **Today’s queue** and focused review. **Resume today** or unarchiving returns it to the queue immediately with its previous interval.
- **Start focused review** includes up to 30 active words, even before they are due. Ratings update the schedule. In any review, 3 consecutive **Good** or **Easy** ratings graduate the word. **Hard** or **Again** breaks the streak.

The plan is saved locally. Graduation clears the drop count and removes the word from the plan. The **Stubborn words** list still uses lifetime lapses, so a later miss can qualify the word again. See [context questions and leech repair](docs/ARCHITECTURE.md#context-and-leech) for storage and scheduling details.

### Article preview

Open **Wordbook → Article preview**, paste up to 128 KiB of English text and choose **Analyze article**. Glance matches words and common inflections against your current Wordbook. Every occurrence counts. For example, in `Trees glow. Lantern glows. Lantern.`, if you have mastered **tree**, are learning **glow** and have never added **lantern**, new word density is 40%, Wordbook coverage is 60% and the mastered share is 20%. **lantern** appears once in the list with a frequency of 2.

Coverage includes archived words. To estimate difficulty, Glance adds one tenth of the share of learning and archived words to new word density. Scores up to 5% are easy, above 5% through 15% are moderate and above 15% are challenging. This measures vocabulary familiarity only.

Check words in frequency order, across pages if needed, then choose **Add to Wordbook and SRS**. If a lookup fails, enter a meaning or retry. New cards are due in one day. Existing cards keep their schedule. Analysis runs locally. Adding words may send selected words to your translation service and saves up to 220 characters of context per card. The last 12 analyses store only timestamps and counts on this device. They reflect the Wordbook before you added words.

### Personal review intervals

Open **Wordbook → Stats → Personal review intervals** and choose **Check retention**. Each sample uses two consecutive ratings of the same word at least 24 hours apart. Only **Again** counts as a miss. Older histories use graded dictations that can be paired by word. Skips and anonymous ratings are excluded.

Glance needs at least 20 samples, with at least 5 in each of two or more interval bands. Below that threshold you can see your results and reset a saved setting, but no multiplier is suggested. The target is 85%. For example, 18/20 recalled gives 90% and a suggested 1.10×. Suggestions stay within 0.80×–1.20×.

Compare the current, suggested and default schedules for 7 days starting today in UTC. The preview assumes you rate every due word **Good** on time and review overdue words now. It counts repeat reviews and ignores daily limits. Parentheses show the difference from your current schedule. Choose **Apply suggestion** or **Reset to 1.00×**. Glance saves the setting locally and adjusts future **Good** and **Easy** intervals only, within 1–365 days. Existing due dates stay in place.

### Vocabulary level

Open **Wordbook → Vocabulary level** and choose **Start assessment**. You can start with an empty wordbook. Glance samples 20 words across five approximate frequency bands and adjusts the difficulty as you answer. Choose **I know it** to check your answer against four meanings, or **I don’t know** to score zero for that word. **Back** or Esc discards an unfinished round.

The result shows an estimated vocabulary size from 0 to 8,000 words and the band containing that estimate. A correct choice earns 1 point and a wrong choice costs 1/3 point. Each band has a minimum score of zero. The adjusted percentages account for guessing. Treat small changes between samples cautiously.

Glance reserves room for SRS reviews before suggesting new words. With a goal of 15, 4 reviews completed and 9 due today (including overdue cards), the suggestion is **2** new words (`15 − 4 − 9 = 2`). The count uses the UTC day. A full schedule gives zero. If the load is unavailable, Glance suggests 3 as a starting point. Your goal and schedule stay unchanged.

Open **Assessment history** and expand a result to see its band scores, review load and suggestion. This device keeps the last 50 completed rounds and shows how each estimate changed from the previous one.

### Confusing words

Open **Wordbook → Confusing words**. Glance picks up to 8 pairs of active English words with distinct meanings. Expand a pair to see the highlighted spelling differences, definitions, available pronunciations and examples. Try `form / from` or `adapt / adopt` for **Similar spelling**, and `flour / flower` for **Similar sound**. Matching is approximate. If the list is empty, save both words with separate meanings and check that neither is archived or mastered.

Choose **Practice pairs**. In `Please fill in this ____.`, pick `form`. Check the comparison, then choose **Next question**. Each word gets one turn. Glance uses a saved sentence when possible, then a built-in example or a definition with a blank.

A miss brings both words into **Today’s queue** without a grade. If the update is unconfirmed, choose **Retry saving**. If a card changed, reopen the exercise. Confirmed misses appear in **Pairs to review** on this device and take priority next time. Choose **See results**, then **Practice again** to keep going. Three correct answers in a row for the pair, in either direction and across rounds, remove it from the list. Another miss resets the count. Removing a pair leaves its scheduled reviews intact.

### Sentence writing

Open **Wordbook → Sentence writing**. Choose **From today’s queue** or **Wordbook** to practice active English words. If the queue has no targets, Glance uses the wordbook. **Next word** skips the current target without saving a sentence.

Write 5–30 words (up to 500 characters) and choose **Check and save**. For `run`, try `We ran through the park.` Glance recognizes `ran` and checks length, initial capitalization, final punctuation and obvious typos. Try `we ran through teh park` to see what to revise. The checks run locally and cover common forms and spelling errors. They cannot judge meaning or grammar.

If Glance cannot match the target, it makes that word due in **Today’s queue** without recording a grade. The other suggestions leave the schedule alone. Expand an entry in **Writing history** to revisit the sentence and feedback. This device keeps the last 100 entries.

### Sentence practice

Open **Wordbook → Sentence practice**. Each round uses up to 30 active words with usable examples, starting with due words and respecting daily tag limits. Glance picks the latest example with a single clear answer. If none qualify, add a sentence containing the word to an active entry and choose **Refresh**.

Type the form that appeared in the sentence. For the entry `run` and the example “We were ___ fast.”, enter `running`. One answer fills all repeated blanks. Grading ignores case and extra spaces and treats straight and curly apostrophes as equivalent. Press Enter or choose **Check answer**. **Skip** leaves the word ungraded.

A correct answer counts as **Good** and keeps the original due date when you practise early. A miss counts as **Again** and puts the word back in **Today’s queue** immediately. Use **Undo last rating** before **Next word** or **Finish practice**. The summary shows correct, missed and skipped counts. If you missed any words, open the queue from the summary to review them.

If saving fails, your input stays in place for another try. If the entry or example changes, choose **Refresh** to start a new round.

### Article reader

Open **Wordbook → Article reader**. Paste an English article or choose **Open text file** for a UTF-8 .txt file up to 128 KiB. Choose **Start reading**. For example, in “A lantern shines. The lantern swings.”, an unlisted `lantern` counts as one new word with two occurrences.

Highlighted words are missing from your full Wordbook. Dotted underlines mark words in progress. Mastered and archived words have neither mark. Select a word or use Left and Right followed by Enter. Glance checks saved meanings and the offline dictionary first. If online lookup is allowed, only the selected word may go to your translation service. You can enter a meaning if lookup fails. **Add to Wordbook** saves the word, its meaning and up to 220 characters around that occurrence.

The reader saves the latest article on this device, 100 words per page. Reopen it to restore your position, lookup and addition counts, and highlights based on current mastery. Choose **Mark as read** on the last page. Starting a new article replaces the previous one. Confirm **Clear article** to remove the article and its progress. Saved words stay in Wordbook.

### Reading guide

Open **Wordbook → Article reader → Reading guide** after importing an article. Each line with English words is one paragraph, even across pages. **Recommended order** starts with the easiest. Switch to **Article order** or **Challenging only**, then select a paragraph to jump to it. A vertical bar in the article marks challenging paragraphs.

For example, if you have mastered *tree* and *bud* is new, “Tree bud bud” has 66.7% new word density and 33.3% Wordbook coverage. The score adds one tenth of the share of learning and archived words to the density. A score above 15% marks a challenging paragraph.

Preview frequent words from challenging paragraphs first. Select a word to find its example, choose **Add to Wordbook** for one word, or add the visible page of up to 8 words. The guide uses saved meanings and the local dictionary. Adding a word without a meaning may send that word to your configured translation service. You can type a meaning if the lookup fails. Coverage updates after saving.

[How it works](docs/ARCHITECTURE.md#reading-guide-en) · [Verification steps](docs/QA.md#reading-guide-en)

### Reading quiz

Open **Wordbook → Article reader → Reading quiz** with an article open. A round has up to 6 questions with 2 or 3 choices each. If Glance needs more material, select a new word to look it up and try again. The quiz uses the latest article, in-progress Wordbook entries, up to 128 saved lookup meanings and the local dictionary. Generating questions makes no online requests.

For example, read “Two lanterns lit the path. Maya crossed the frozen bridge. The boat carried a compass.” A meaning question can ask what `lanterns` means. A detail question can ask which sentence comes just before Maya crosses the bridge. Shorter passages can ask you to match the start and end of a sentence. After each answer, check the explanation and the highlighted word in the original text. Choose **See results** for your score or **Return to article** to resume reading.

A miss saves the tested word with up to 220 characters of context and makes it due in **Today’s queue**. The queue and review card show **Reading quiz** until your next rating. A word that was already overdue keeps its earlier due time. Quiz answers do not change review grades or count toward your daily goal. If saving fails, choose **Retry saving**.

### Word family explorer

Open **Wordbook → Word family explorer** and search for `happy`. Expand a branch and choose **Example** to see the word in context. **Queue** adds one word. **Queue family** includes collapsed branches and shows how many new words will be saved. Select **Only include saved words in the batch** to limit the batch to your Wordbook. Archived, mastered and already due cards keep their schedules.

[How it works](docs/ARCHITECTURE.md#word-family-en) · [Verification steps](docs/QA.md#word-family-en)

### Grammar clinic

Open **Wordbook → Grammar clinic** and enter up to 1,000 characters of English. **Check grammar** marks possible errors and shows a proposed revision. Choose **Practice this type** for three questions or use **Apply** or **Apply all** to revise the text. Rules can miss errors or flag valid wording. Leaving clears the text.

[How it works](docs/ARCHITECTURE.md#grammar-clinic-en) · [Verification steps](docs/QA.md#grammar-clinic-en)

### Grammar practice

Open **Wordbook → Grammar practice**, even with an empty Wordbook. Try 24 original sentences on verb tenses, prepositions, articles and subject–verb agreement. Choose an option or select **Type an answer** and **Check answer**. Each answer reveals the completed sentence and an English explanation. The Chinese interfaces also show a translation and a localized explanation.

**All topics** gives you two questions per topic. **Accuracy by topic** shows totals and mistakes. **Weak topics only** starts a new round for attempted topics below 80% accuracy. Switching keeps your stats. Reopen to resume and see your last 20 completed rounds on this device.

[How it works](docs/ARCHITECTURE.md#grammar-practice-en) · [Verification steps](docs/QA.md#grammar-practice-en)

### Etymology cards

Open **Wordbook → Etymology cards** to browse 28 roots and stems, or expand a word and select **Etymology card**. For example, `transport` combines `trans` (across) and `port` (carry). Read the memory tip and explore related words in your Wordbook. Choose **All roots** to return to the catalog.

**Add to today’s queue** brings eligible family members forward without grading. A word card excludes the word you opened. Archived words stay out of matches. Mastered and already due words keep their schedules. Glance caches spelling splits locally and flags words it cannot reliably split.

[How it works](docs/ARCHITECTURE.md#etymology-cards-en) · [Verification steps](docs/QA.md#etymology-cards-en)

### Minimal pairs

Open **Wordbook → Minimal pairs**. You can start with an empty Wordbook. Choose **Play word**, wait for the audio to finish, then click a word or press **1** or **2**. Try listening for the vowel in `ship/sheep` or the first sound in `rice/lice` and `think/sink`. With **No sound? Use text**, match a phonetic transcription such as `/ʃiːp/` to a word. Glance also switches to this mode if playback fails.

Each round has 12 questions. The first 8 cover all 8 sound groups. The last 4 favor groups with higher error rates. Both modes count toward group accuracy. Feedback shows both pronunciations, meanings and an example for the target. If you choose `ship` when the target is `sheep`, Glance adds `sheep` to **Today’s queue** without grading it. Use **Retry saving** if needed. Reopen the lesson to resume and see the last 50 answers on this device.

[How it works](docs/ARCHITECTURE.md#minimal-pairs-en) · [Verification steps](docs/QA.md#minimal-pairs-en)

### Timed reading

Open **Wordbook → Timed reading** and choose one of six English passages. A2 gives you 50 seconds, B1 gives you 55 and B2 gives you 60. The clock starts when you choose a passage and keeps running if you leave. Select **Paragraph read · Next** after each paragraph, then **Finish reading and take the quiz**. Live words per minute (wpm) count only confirmed paragraphs. When time runs out, the quiz starts with the words you have confirmed.

Answer two multiple-choice questions and one true-or-false question at your own pace. Choose **See results** to check your score, personal best and change since your last attempt on this passage. Completion, accuracy and speed all matter. The speed bonus stops at 100, 150 or 200 wpm for A2, B1 or B2 respectively.

Use **Review the passage** to reread the text. Save one of the three featured words or choose **Add all new words** to save the remaining ones with their original sentences. Reopen a passage to resume or choose **Start this passage over**. The last 50 attempts on this device let you revisit results and save words later.

[How it works](docs/ARCHITECTURE.md#timed-reading-en) · [Verification steps](docs/QA.md#timed-reading-en)

### Shadowing

Open **Wordbook → Shadowing** with an active word that has a saved example. Choose **Slow 0.75×**, **Normal 1×** or **Fast 1.25×**, then **Play segment** and speak along. If speech is unavailable, follow the highlighted words. You can switch to this mode with **No sound? Use text**.

After playback, choose **Fluent**, **Stumbled** or **Couldn’t keep up**. The last two mark the segment as difficult and bring its word into **Today’s queue** without grading it. Finish up to 12 segments, then choose **Repeat difficult segments**. Reopen the lesson to resume. This device keeps your speed, progress and last 50 ratings.

[How it works](docs/ARCHITECTURE.md#shadowing-en) · [Verification steps](docs/QA.md#shadowing-en)

### Role-play

Open **Wordbook → Role-play** and choose one of seven scenes, from **Ordering dinner · Diner** to **Project meeting · Team lead**. Each scene lasts three turns. Pick a reply or write in English and choose **Send reply**. Your response changes the next prompt. Use the hints to try all three target words.

The summary shows turns completed, distinct targets used in your replies and words to try next. Add individual words or all new words to Wordbook with the supplied examples. Reopen a scene to continue or view its summary. For written replies, only the branch and matched target words are saved on this device.

[How it works](docs/ARCHITECTURE.md#roleplay-en) · [Verification steps](docs/QA.md#roleplay-en)

### Sentence listening

Open **Wordbook → Sentence listening** and choose a question type. With “At dawn, we reached the harbor.”, **Choose the meaning** asks what `harbor` means in context. **Find the missing word** plays the full sentence, then shows “At dawn, we reached the ____.” Select one of three answers with the mouse or keys 1–3. No typing is needed.

Choose **Slow 0.75×**, **Normal 1×** or **Fast 1.25×**, then **Play sentence**. You can change speed before **Play again**. If speech is unavailable, fails or stalls, the page shows **Text simulation · No audio**. You can also choose **No sound? Use text**. Read the sentence and choose **Hide sentence and choose** to see the answers.

Each round has up to 10 questions, with due words first. Glance uses saved encounters and original dictionary examples. The headword must occur exactly once. All three words need the same unambiguous part of speech and distinct meanings. To try it, save the sentence above with `harbor` (`n. sheltered port`), then add `lantern` (`n. portable light`) and `blanket` (`n. warm cover`). Choose **Refresh**.

Feedback shows the full sentence, word and meaning. Correct and total counts are saved separately for each question type, including text practice. A miss makes the source word due in **Today’s queue** immediately, preserving any earlier due date. Tag limits still apply. Listening adds no Echo rating or check-in credit. If saving fails, **Retry** sends the same choice again.

### Collocation cloze

**Wordbook → Collocation cloze** tests which word goes with the underlined cue. With “We ___ a decision.”, choose `make` from the three base forms. The feedback restores the original phrase, for example `made a decision`. Use the mouse or keys 1–3, then choose **Next question** or **New round**.

Each round uses up to 10 examples from active, unmastered entries, with due words first. Glance looks for known verb–noun, adjective–noun and adverb–adjective pairs in saved encounters and dictionary examples. Both distractors must come from the wordbook and have the same part of speech as the missing word. If no questions qualify, try saving `attention` with “Please pay attention.” and two other verbs such as `swim` and `print` with meanings starting with `v.`, then choose **Refresh**.

**Easy** shows the phrase pattern and first letter. **Standard** shows only the pattern. **Expert** hides both hints and favors similar spellings. Glance saves the correct and total answer counts for each level after every answer. A correct choice keeps the schedule. A miss makes the entry that supplied the example due in **Today’s queue**, keeping any earlier due date. Daily tag limits still apply. Practice adds no Echo rating or check-in credit. If saving fails, **Retry** resubmits the same choice.

### Spelling race

Open **Wordbook → Spelling race**. A round draws up to 10 active, unmastered words. Each needs 3–24 English letters and a definition that still gives a clue after the word itself is hidden. If no words qualify, add a word and its meaning, then choose **Refresh**.

| Difficulty | Seconds per word | Clues |
| --- | ---: | --- |
| **Easy** | 15 | Meaning, first letter and length |
| **Standard** (default) | 10 | Meaning and length |
| **Expert** | 6 | Meaning only |

Choose **Start race**, type the word and press Enter or choose **Check spelling**. Capitalization and surrounding spaces are ignored. Each correct answer in a streak earns 5 more points than the last, up to 35 per word (`10 → 15 → 20 → 25 → 30 → 35`). A mistake or timeout earns zero and resets the streak. The next word starts automatically.

Finishing saves the score and makes missed or timed-out words due immediately. Open **Today’s queue** from the result to review them within your daily tag limits. Correct words keep their schedule. Racing does not count as an Echo rating. **Quit race** discards an unfinished round.

**Recent races** shows the last 20 finishes in UTC, including scores, accuracy, timeouts and longest streaks. Each difficulty keeps its all-time best. Typed answers are never saved. If saving fails, choose **Retry** to save the same result. If the words or round changed, choose **Refresh** before starting again.

### Focus session

Open **Wordbook → Today’s queue → Focus session**. Preview the number of words planned and carried over. Glance fills the remaining daily goal (UTC) with up to 30 words due now, respecting tag limits. After you meet the goal, you can review up to 5 more per session. If no cards are available, use **Refresh** when more are due.

Choose **Start focus** for 10 minutes of review and a 2-minute break. Select the interval before starting to switch to 25/5 or 5/1 minutes. **Pause** keeps your place. During a break, **Skip break** starts the next interval. Otherwise, choose **Resume focus** when ready. Pause and break time are excluded from the summary.

Choose **End** or press Esc to see saved ratings, focused time, breaks and unfinished words. The next focus session prioritizes unfinished words that are still due and eligible, even after restarting Glance. Their due dates stay unchanged. **Undo last rating** restores the card and its place in the plan. Only completed rounds get a full review receipt.

### Answer a card

1. In **Echo**, switch between **Fill the blank** and **Recall word**. Use ← → to browse available sentences in a fill-in-the-blank question.
2. Press **Space** to reveal the answer. Check the next interval shown for each rating.
3. Press **1** for **Again**, **2** for **Hard**, **3** for **Good** or **4** for **Easy**. The next card appears once the rating is saved.
4. Choose **Continue review** for the next batch. Choose **Practice missed words** to revisit this round’s **Again** cards without changing the schedule or daily count.

Choose **Undo last rating** on the next card or the summary to return to the last rated card. This restores its due date, review counts and streaks. Reveal the answer and rate it again. Only the latest saved rating in this round can be undone. Practice and skipped dictation questions do not save ratings.

The **Review session summary** shows **Questions**, **Ratings saved**, **Correct rate**, **Time**, **Best correct streak** and **Stubborn words conquered**. Counts for **Again**, **Hard**, **Good** and **Easy** include only saved ratings. Use **Copy Markdown** to keep a copy. It compares results with the previous session and omits unfinished rounds.

### Due tomorrow

Open **Wordbook → Due tomorrow** to preview the whole book for tomorrow on your Mac’s calendar. The UTC forecast can show a different count. Previewing leaves the schedule unchanged.

- **Due time** lists earlier times first and breaks ties in A–Z order. Choose **A–Z** to sort by word.
- **Copy Markdown** copies the checklist in view order, including local due times and available meanings.
- Use **Refresh** after a time zone change. If returning fails, choose **Retry** or use **Back** or Esc again to see the previous list.

### Mastered words

**Wordbook → Mastered** lists unarchived words at stage 8 or higher. The total matches **Stats**. Search by word or meaning to narrow the list.

- Under **Mastery date**, choose **All** (default), **Last 7 days** or **Last 30 days**. Both periods include today and use local calendar days. **All** includes older words and words with unknown dates.
- Under **First letter**, choose **All** (default) or **A–Z** (case-insensitive). Words starting with a number, symbol or other character outside A–Z appear only under **All**. Press Tab to reach the group, then ← or → to switch letters.
- Under **Completeness**, choose **All** (default), **Has meaning**, **Has note** or **Neither**. A word with both a meaning and a note counts toward both options and appears once in the list. Whitespace alone counts as empty. If the short meaning is blank, Glance checks the full definition.
- Under **Word length**, choose **All** (default), **Short ≤4**, **Medium 5–8** or **Long ≥9**. Glance counts Unicode letters only, ignoring spaces, digits and punctuation. For example, `can't` has four letters and `ice cream` has eight. If no words match the length, choose **All** in this group to keep the other filters.
- Under **Sort by**, choose **Recently mastered** (default), **Earliest mastered** or **Word A–Z**. The date sorts put unknown mastery dates last, sort by mastery time and use natural A–Z order for exact-time ties. **Word A–Z** shows one visible list in natural numeric order and leaves out date headings.

Each count shows how many words you’ll see if you choose that option, including 0. It reflects your search and the other three filters. **All** resets just its own group. **Clear filters** clears the search and resets all four groups while keeping the selected sort.

By default, groups use the first recorded local mastery date, newest first. **Earliest mastered** reverses the dated order. **Today** and **Yesterday** include YYYY-MM-DD. Entries without a date appear last under **Unknown mastery date**.

The ranges update at local midnight. **Refresh** keeps your filters and sort. These choices are temporary. Leaving and reopening **Mastered** restores the defaults. After a time zone change or an overnight sleep, check the updated list when prompted before retrying the copy or download.

The summary shows the visible count. All nine copy buttons and the eight download buttons use only the words shown after filtering and searching, in the order shown. Glance tells you whether the list is empty or no words match your filters. In either case, it creates no file and leaves the clipboard unchanged.

- **Copy Markdown** creates a bulleted list with meanings and saved examples. Date sorts keep the date headings. **Word A–Z** omits them.
  If a visible word is blank after formatting, Glance won’t copy or download a partial list. Filter out that entry and try again.
- **Download Markdown list** saves `Glance-mastered-list.md` in Downloads without changing the clipboard. The UTF-8 file has no BOM and matches **Copy Markdown** byte for byte, including the final newline. If the name is taken, Glance uses `Glance-mastered-list-2.md`, then `Glance-mastered-list-3.md`, and so on.
- **Copy plain text** copies just the words, one word per line, without dates, meanings or notes. Glance preserves punctuation, replaces line breaks and control characters with spaces, and trims each line. If a word is then blank, both plain text actions stop without writing anything. Filter out that entry and try again.
- **Download plain text** saves `Glance-mastered.txt` in Downloads without changing the clipboard. The UTF-8 file has no BOM and matches **Copy plain text** byte for byte, including the final newline (LF). If the name is taken, Glance uses `Glance-mastered-2.txt`, then `Glance-mastered-3.txt`, and so on.
- **Copy Markdown table** puts one word per row under four headers (`word`, `masteredAtUtc`, `meaning`, `note`). Dates use ISO 8601 UTC. Missing values leave cells blank. Glance escapes pipes as `\|` and replaces line breaks with spaces.
- **Download Markdown table** saves `Glance-mastered.md` in Downloads without changing the clipboard. Its contents exactly match **Copy Markdown table**. If the name is taken, Glance adds a number such as `-2`.
- **Copy Anki TSV** includes meanings, latest examples and tags as UTF-8 importable notes.
- **Copy JSON** creates an array with `word` and `masteredAtUtc` (ISO 8601 UTC), adding `meaning` and `note` when present. Unknown dates use `null`.
- **Copy compact JSON** puts the same array as **Download JSON** on a single line with no trailing newline. Line breaks inside fields are escaped so you can paste the array into a single-line input.
- **Download compact JSON** saves `Glance-mastered-compact.json` in Downloads without changing the clipboard. The UTF-8 file has no BOM, is one line with no trailing newline, and matches **Copy compact JSON** byte for byte. If the name is taken, Glance uses `Glance-mastered-compact-2.json`, then `Glance-mastered-compact-3.json`, and so on.
- **Download JSON** saves `Glance-mastered.json` in Downloads without changing the clipboard. The UTF-8 file has no BOM and matches **Copy JSON** byte for byte, including the final newline. If the name is taken, Glance saves `Glance-mastered-2.json`, then `Glance-mastered-3.json`, and so on.
- **Copy CSV** starts with `word,masteredAtUtc,meaning,note` and uses the same UTC dates as JSON. Missing values leave cells blank. Quoted fields keep commas, double quotes and line breaks in one cell. Glance prefixes formula-like values with an apostrophe (`'`).
- **Copy CSV without header** lets you append rows to an existing CSV. It copies the data rows from **Download CSV** without the BOM or header, preserving quoting, formula protection and CRLF row endings. Each word counts once even if a field spans several lines.
- **Download CSV without header** saves `Glance-mastered-rows.csv` in Downloads without changing the clipboard. The UTF-8 file has no BOM or header and matches **Copy CSV without header** byte for byte, including CRLF row endings. If the name is taken, Glance uses `Glance-mastered-rows-2.csv`, then `Glance-mastered-rows-3.csv`, and so on.
- **Download CSV** saves `Glance-mastered.csv` in Downloads without changing the clipboard. The UTF-8 file starts with a BOM and uses the same header and escaping as **Copy CSV**. If the name is taken, Glance adds a number such as `-2`.
- **Copy TSV** starts with a tab-separated header (`word`, `masteredAtUtc`, `meaning`, `note`). UTC dates, blank cells and formula protection follow the CSV rules. Each word takes one line. Within cells, tabs, carriage returns, line feeds and backslashes appear as `\t`, `\r`, `\n` and `\\`. For Anki imports, choose **Copy Anki TSV**.
- **Download TSV** saves `Glance-mastered.tsv` in Downloads without changing the clipboard. The UTF-8 file has no BOM and matches **Copy TSV** exactly, including the four columns and escaping. If the name is taken, Glance saves `Glance-mastered-2.tsv`, then `Glance-mastered-3.tsv`, and so on.

## Mistakes and dictation

### Work through recent mistakes

Rating a word **Again** puts it in **Wordbook → Wrong answers**, most recently forgotten first. **Start focused review** uses the same SRS schedule and counts toward your daily goal.

Three consecutive **Good** or **Easy** ratings remove the word. **Hard** breaks that streak even though it counts as correct in the accuracy statistics.

### Stubborn words

Open **Wordbook → Stubborn words** for words rated **Again** at least 3 times in total. **Hard** adds no lapses. Leaving **Wrong answers** keeps the lifetime count. Archived and mastered words are excluded.

**Start focused review** takes the first 30 words, most lapses first and then A–Z, even if they are not yet due. Ratings update the schedule.

### Consecutive misses

Open **Wordbook → Consecutive misses** after rating a word **Again** 2 times in a row. The list shows the queue size and each streak. Archived and mastered words are excluded. Older books start at zero.

Choose **Start focused review** for up to 30 eligible words, longest streak first. Select **Show answer**, then rate each word. **Again** keeps it in the queue. **Hard**, **Good** or **Easy** clears its streak and removes it. Early ratings count toward daily limits but keep the due date, interval and ease. Due words follow the usual schedule. **Undo last rating** restores the prior streak and queue membership.

If the queue is empty, add words from **Dictation history** without increasing their miss count. Select **Refresh** to retry loading the list or **Reload review** if a card changed.

### Practice spelling

Choose **Start dictation** from **Today’s queue** or **Wrong answers**. Type the word using the meaning and any definition clues. Case and surrounding whitespace are ignored.

- **Check spelling** saves **Good** for a match and **Again** for a mistake.
- **Skip** leaves the schedule and daily count alone. The summary separates correct, incorrect and skipped words.

### Dictation history

Choose **Start dictation** in **Today’s queue**, **Wrong answers** or **Review by tag**. Open **Wordbook → Stats → Dictation history** for the last 50 completed rounds on this device. Each row shows finish time (UTC), **Words**, correct, incorrect, skipped, **Correct rate** and **Time**. The rate includes skipped questions in the denominator. After two rounds, the trend compares the most recent group with the preceding group of the same size, up to 5 rounds each, weighted by word count.

**First error positions** shows the five most frequent first differences, counting characters from 1. **Top 10 weak words** ranks by mistakes, then skips. Choose **Add** for one word or **Add eligible words** for the list, then open **Consecutive misses**. Archived, mastered, removed and already queued words are skipped. Adding a word preserves its schedule and miss count. A correct rating removes it from training.

**Undo last rating** removes the score until you complete the round again. Retry a failed save on the same card with **Check spelling** or **Skip**, whichever you just used. Select **Refresh** if the list changed while adding words. Older books start with empty history. Missing times appear as —. History stays local and separate from wordbook exports. Typed answers are never stored.

### Dictation mistake practice

Open **Wordbook → Stats → Dictation history → Dictation mistake practice**. Glance looks at the last 50 completed rounds and selects up to 30 active words whose latest attempt was incorrect or skipped. High-risk words come first, followed by the most mistakes and skips. Tag limits apply.

If you delete a word and add it again, earlier attempts stay in **Dictation history**. Practice counts and queue order exclude attempts dated before you added the word again.

Choose **Check spelling** or **Skip** for each word. The last answer saves the round and updates the review schedule. Skips leave the schedule and daily count unchanged. When you practice early, a correct answer keeps the original due date. A mistake schedules the next review in 24 hours or at the original due time, whichever comes first.

Choose **Practise remaining words** to start another round. Choosing **End** before finishing discards the draft. If saving fails, retry the last question.

### Target weak words or one tag

In **Wordbook → Stats**, choose **Review weak words** to start **Weak word review**. Each batch takes up to 30 due words, lowest SRS `stage` first, then earliest due, then A–Z. Untagged words qualify. Each word appears once. If none qualify, you’ll see “**No weak words are due now.**”

Use **Review by tag** in **Stats** to compare active and due counts by tag. For example, pick `travel` to practice before a trip.

Choose **Start review** or **Start dictation**. Up to 30 due words follow **Today’s queue** order. A word with several tags appears once per round and shares one schedule across tags. Choose **End** to return.

### Daily tag plans (UTC)

On the home screen, choose **Manage plans**, or open **Wordbook → Stats → Daily tag plans (UTC)**. Select a **Study tag**, set **New word limit** and **Review limit** to whole numbers from 0 to 999, then choose **Save plan**. Zero pauses that category. If the list is empty, add a tag to a word in the Wordbook.

Home shows saved ratings against each limit. Choose **Start review** beside a tag. A word with no prior rating or automatic Echo counts as new. Other ratings count as reviews. Each saved rating uses one slot for each tag the word had at the time. If any matching plan shows **Limit reached**, that category waits until midnight UTC or a limit change, including in dictation and focused rounds. Due dates and exports stay intact. Undo returns the slot. Editing or using **Remove plan** and adding it back keeps today’s counts.

### Mastery and forgetting forecast

Open **Wordbook → Stats → Mastery and forgetting forecast** to see unarchived words grouped by stages 0, 1–2, 3–5, 6–7 and **Mastered**. Choose **7 days**, **14 days** or **30 days** for daily high-risk counts. Each active word counts on its next due date only. Today includes overdue words (UTC).

The daily bars count high-risk words among those due. The estimate flags 2 or more consecutive misses or a miss rate over 50% across at least 2 ratings. Older books can use lifetime counts. Switching windows leaves the schedule unchanged. Add or unarchive a word if the panel is empty. Select **Refresh** if the forecast is missing or out of date.

### Review backlog plan (UTC)

Open **Wordbook → Stats → Review backlog plan (UTC)**. **Keep due now** starts at your daily goal. Set it to 1–999 words and choose 2–14 **Future days** (default 5). **Preview plan** becomes available when more active words are due now than you chose to keep. Archived and mastered words are excluded. Words due later today stay in place.

The plan keeps high-risk words first, using the rule in the forgetting forecast. Within each risk group, a longer delay relative to the review interval takes priority. The plan fills lighter days first, then assigns the remaining words in risk order from the earliest date. Compare each day's original and final totals, batch size, high-risk count and up to three examples. Daily totals include work already scheduled and can exceed your goal.

Choose **Confirm new dates** to move only the overflow to 00:00 UTC on the listed dates. **Cancel** leaves all dates unchanged. If the preview expires, choose **Refresh** and preview again. Ratings, review intervals, tag limits and goals stay unchanged.

**Undo last plan** restores eligible dates once, even after restarting. Check the counts first. Words reviewed, rescheduled, archived, mastered or removed since confirmation are protected. Saving another plan replaces this undo record. The record stays on this device and is excluded from exported backups.

### Exam countdown

Open **Wordbook → Exam countdown**. Set **Exam date (UTC)** to today or a date up to 365 days ahead. Enter a whole number from 1 to 1,000,000 in **Target words**, then choose **Save plan**. The countdown excludes today. Quotas include today and exam day. An expired plan stops offering cards.

The daily total adds **New words** and **Review words**. **Scheduled reviews** are already part of the review count. Overdue reviews appear today. Glance keeps the existing SRS dates, fills lighter days first and reserves slots if you need to add words. Each distinct word counts once toward the target, even when it comes due again.

For example, with 12 new words, 4 days and no scheduled reviews, start with 3 per day. Skip the first day and the remaining quotas become `4 / 4 / 4`. Cover 7 words on day two and they become `0 / 3 / 2`. The plan explains how far you are ahead or behind. **Refresh** reads the latest progress.

Choose **Show answer**. For early reviews, **Good** keeps the due date. **Again** sends the word to **Today’s queue**. Both ratings count and respect tag limits. **Undo last rating** recalculates progress. Editing an active plan keeps progress. **Clear plan** followed by **Confirm clear** removes the plan and keeps review records.

### Review planner

Open **Wordbook → Review planner**. Enter **Minutes per day** (1–1440 whole minutes, initially 5) and choose **Update forecast** or press Enter. The bars show the next 14 UTC days including today. Each active, unmastered word counts once on its next due date. Overdue words count today. **At risk** counts words with repeated misses or a high lapse rate.

Compare the end-of-day backlog under **Current** and **Suggested**. Today's completed reviews use part of today's goal. Unfinished work carries forward each day. Unused time does not. The forecast assumes you reach the goal whenever enough words are due. It cannot predict later ratings.

The suggestion aims to cover the busiest day within the 5–100 goal range and your time budget. At about 9 seconds per review, 3 minutes allows 20 reviews. If tomorrow has 29 due, other days are lighter and your current goal is 15, choose **Set daily goal to 20**. This updates **Wordbook → Stats → Edit goal** and today's check-in target. Due dates and tag limits stay unchanged.

No button appears if nothing is due or the suggestion matches your goal. If the date, schedule or goal changes, update the forecast before applying.

### Review reminders

Open **Wordbook → Review planner → Review reminders**. Reminders start off. Select **Enable daily reminders**, set **Daily time (local)** and **Minimum words due** (1–9999, whole numbers). The defaults are 09:00 and 5 words. **Do not disturb** defaults to 22:00–07:00. Set different start and end times or turn quiet hours off.

Check **Message preview** for the current due count, daily goal and check time. Choose **Save reminder plan** to apply it on this device. For example, a 23:00 reminder during 22:00–07:00 quiet hours moves to 07:00 the next day. If only 4 words are due then, a threshold of 5 waits for the fifth word. Glance checks while running, including when its window is hidden, and alerts at most once per local day. macOS may silence notifications. Use **Today’s queue** in the in-app reminder to start reviewing.

While the panel is open, green marks highlight days meeting the threshold in the 14-day UTC forecast. Those totals include later reviews. The reminder counts only words already due. Changing the daily goal updates the preview. Saving a reminder leaves your review schedule intact.

### 14-day review load (UTC)

Home and **Wordbook → Stats** show today and the next 13 UTC days. Each active, unmastered word contributes only its next due date. Overdue words count today. A square marks a day above the dashed daily goal. The summary gives the peak date and count. Empty days count as zero.

Choose **Manage plans** and select a **Study tag**. **Apply and save limits** saves the suggested limits for that tag only, keeping ratings already counted today. The whole-book split between new words and reviews is for reference. Each tag uses its own 14-day totals, and a tag with no words due has no suggestion. Divide new words and reviews separately by 14 and round up. Reserve room for reviews first, with at least one slot. Fit the daily new words into the remaining goal and assign the rest to reviews. A new limit of 0 pauses new words until you change it. If the forecast or plan has changed, choose **Refresh** before applying.

## Anki and study lists

### Choose a file or a clipboard copy

| What you need | Action | Output |
| --- | --- | --- |
| Whole book, including archived words | **Wordbook → Export Anki TSV** | TSV file in Downloads |
| One tag, including words due later | **Export Anki TSV** beside the tag in **Stats** | TSV file |
| Handpicked words | **Batch tags → Export selected Anki TSV** | TSV file |
| Weak words or a dated queue | **Copy Anki TSV** in **Stats** | Clipboard |

For a clipboard copy, paste the text into a UTF-8 `.tsv` file and keep the header lines. Import the file into Anki as **Basic** notes with tab separation and HTML enabled. Check the three columns in the preview.

| Column | Book, tag or selection file | Queue copied from Stats |
| --- | --- | --- |
| Front | Word and latest example, with the word blanked where possible | Word |
| Back | Meaning, note and tag labels | Meaning and latest available example |
| Tags | Searchable tags | Searchable tags |

Open **Anki options** before a Wordbook export to choose **Include latest examples**, **Include notes** and **Include tags** independently. All three are on by default. The choices apply to whole-book, tag and selected-word TSV files. Stats queue copies keep their queue-specific fields.

### Copy a due list

**Wordbook → Stats** covers all pages and tags regardless of your Wordbook filters. These queues exclude mastered and archived words. Copying leaves the review schedule unchanged.

| Queue in Stats | Date range | Copy formats |
| --- | --- | --- |
| Beside **Review weak words** | All words due now, across all batches. Check the count beside the button. Lowest stage first, then earliest due, then A–Z. | Markdown, Anki TSV |
| **Today’s due queue (UTC)** | Overdue and due through the end of today, in queue order | Anki TSV |
| **Overdue queue (local dates)** | Before the start of today on your Mac | Markdown, Anki TSV |
| **Due tomorrow (local time)** | The next full local day | Markdown, Anki TSV |
| **Due in the next 7 days (local time)** | Seven full local days starting tomorrow | Anki TSV |

Choose **Copy Markdown** beside **Review weak words** for a checklist. The heading shows the total count. Each word has a checkbox and its meaning, if available. **Copy Anki TSV** uses the same words in the same order.

For example, on Monday the upcoming queue spans Tuesday through the following Monday. It includes tomorrow’s words. The UTC forecast starts today and reports counts.

The overdue Markdown table lists the oldest dates first, keeps queue order within each day and shows days overdue. Tomorrow’s table shows local due times. The three local Anki lists sort by exact due time, earliest first.

An empty queue or an outdated weak word list leaves the clipboard unchanged. Click **Refresh**, check the count and copy again.

### Print or copy today’s queue

For today’s Markdown list, open **Wordbook → Today’s queue**. Both actions below keep the current tag scope, include all pages and cover words due later today (UTC).

- **Copy Markdown** includes the word, meaning, UTC due date and days overdue. Words due today show zero.
- **Export printable flashcards** saves `Glance-flashcards-YYYY-MM-DD.html` to Downloads. Open it offline in a browser, print single-sided, cut along solid lines and fold along dashed lines.

## Stats and reports

### Compare tags

In **Wordbook → Stats → Mastery by tag**, a word counts once in each of its tags. Words without tags have a **No tags** row. Click a row to see its words. Click **Save** after editing. If you see **No matches**, return to **All tags**.

Use **Sort tags by** to rank by **Total words**, **Due today** or **Mastery rate**. Here, the due column counts words ready now, including overdue words. Click **Refresh** to include newly due cards. Choose **Review due words** to practice that group unless it shows **No words due now**.

**Mastered** counts unarchived words at `stage >= 8`, the 120-day interval threshold. The mastery rate divides that count by the row total, including archived words.

**Review accuracy** uses all saved ratings for the group’s current words. **Hard**, **Good** and **Easy** count as correct. If every rating was **Again**, accuracy is 0%. A group with no ratings shows **No reviews**.

**Copy Markdown table** copies all rows in order, including **No tags** when present. The six columns are **Tag**, **Total words**, **Due today**, **Mastered**, **Mastery rate** and **Review accuracy**. After UTC midnight, Glance refreshes before copying. “**No tag mastery data to copy.**” leaves the clipboard intact.

### Set a goal and track a streak

**Daily review goal (UTC)** shares its target with Echo and today’s queue. Choose **Edit goal**, enter 5–100 ratings (default 15) and click **Save**. In Echo, click the counter to cycle through 10, 15, 20 and 30. Ratings still count after “**Daily goal reached!**”

One saved rating per UTC day keeps the streak going, even **Again**. Before today’s first rating, the count runs through yesterday. A missed day breaks the streak. **Last 7 days** compares each day with your current goal.

**Best streak (days)** keeps your longest recorded streak even when older daily details expire.

**30-day review heatmap (UTC)** covers today and the previous 29 UTC days, including total reviews and **Days at goal**. Press Tab to enter, ← → to inspect a date, Home for the first day or End for today.

The five shades mark zero reviews, then four ranges starting at one review, half the goal, the goal and twice the goal. Changing the current goal updates colors and goal days while keeping the saved counts.

**Vocabulary trend (UTC)** switches between **Last 7 days** and **Last 30 days**. Each row shows words first added, first mastered and saved ratings on that UTC date. If the selected range has no events, Glance shows an empty-data message.

### Check-in calendar

Open **Wordbook → Check-in calendar**. Choose **Previous month**, **Next month** or **This month** to browse. Select a day with the mouse or arrow keys to see its saved review count and target. Check the date on the button before using a credit. For example, on February 29, 2024, selecting a missed February 28 would show **Use a make-up for 2024-02-28**. **Refresh** follows the new UTC month when viewing the current month and keeps a historical month open.

A day counts when saved ratings reach the daily review goal by midnight UTC. The goal defaults to 15 and can be set to 5–100 under **Wordbook → Stats → Edit goal**. Changes apply from the current UTC day. Earlier targets stay in effect for past days. Until today reaches its target, the check-in streak runs through yesterday. Echo separately tracks days with at least one saved rating.

The monthly totals separate **Goal met**, **Made up** and **Missed**. An unfinished current day and future dates do not count as misses. Each UTC month allows 2 make-ups for past missed dates in that same month. Unused credits expire at month-end. A make-up joins consecutive days without adding reviews or changing the schedule. For example, on January 31 you can make up January 30. On February 1, January is closed.

### Badge wall

Open **Wordbook → Badge wall**. Switch between **All**, **Unlocked** and **Locked** to see your progress toward each target. Glance announces new badges in the app and keeps earned badges on this device across restarts. The date is the first time Glance recorded that milestone (UTC).

| Milestone | Bronze / Silver / Gold / Platinum |
| --- | --- |
| Longest streak on the UTC check-in calendar, including make-ups | 1 / 3 / 7 / 30 days |
| Mastered words outside the archive | 1 / 10 / 50 / 100 words |
| Most correct words in one of the last 50 completed dictations, including training | 1 / 5 / 10 / 20 words |
| Distinct articles finished | 1 / 5 / 10 / 25 articles |

Choose **Mark as read** on the last page of the reader. Reading again or changing only whitespace counts once. Clearing the article keeps your credit. If you used the reader before badges were added, only the latest saved article marked as read can be credited retroactively. For example, archiving a word may lower the current total from 10 to 9. You keep the silver badge and progress toward gold shows 9 / 50. Choose **Refresh** to retry a failed save.

### Read the two weekly reports

**Weekly review report (UTC)** compares **This week** (the last 7 UTC days including today) with **Last week** (the preceding 7 days). It shows **Reviews completed** and **Days at goal** using the current goal. **Change** subtracts last week from this week, for example +7 reviews, -1 goal day or 0 for no change.

**Wordbook → Weekly** opens the **Latest 7 days** in **local calendar days**, including today. **Previous week** and **Next week** move by seven days. Pick a date under **Week containing** to jump to its reporting period. History is reconstructed from retained words, ratings and dictations. Removing a word can change past encounter and mastery totals.

**New words studied** counts ratings on words with no earlier rating or automatic Echo. Simply adding a word counts as an encounter. Each saved rating counts as a review, including first ratings. Hard, Good and Easy count as correct. Older ratings without a new-word marker leave the study count unavailable. Missing rating history also disables **Copy Markdown**.

**Dictation weak points** summarizes correct, incorrect and skipped answers from the last 50 completed rounds saved on this device. Up to five words are ranked by mistakes, then skips. **Suggested goals for the following week** uses the selected week's daily review average, scaled to 80% for accuracy below 80% or 110% otherwise. Round up and keep the daily suggestion between 5 and your current goal. With no ratings, start at 5. Practice up to three weak words in two dictations. These suggestions leave your settings unchanged.

**Copy Markdown** copies the selected period, including its weak words and goals. The share image is only available for the latest period.

The share image below it uses a rolling 168 hours for encounters and UTC days for review counts and streaks. Its totals may differ from the text.

### Export progress and plan ahead

Under **30-day review stats (UTC)**, choose **Copy Markdown** or **Download CSV**. Both show 30 UTC days in date order, each with reviews, the current daily goal and whether you met it.

The UTF-8 file `Glance-review-stats.csv` contains 30 daily rows and four summary rows for the full 30 days, both weeks and the change. A complete series of zeros is valid. With incomplete data, export is disabled. Try **Refresh**.

The **7-day review forecast (UTC)** counts each word once over today and the next six days, excluding mastered and archived words. Today’s bar includes overdue words and those due later today, so it may exceed **Due now**. **Copy Markdown** lists all seven dates (including zeros) and the **7-day total**. Copy is disabled for an empty or stale forecast.

After UTC midnight, if the automatic update is pending, copying refreshes the forecast first. Choose **Refresh** to update it manually.

In **14-day review calendar (UTC)**, choose **Download .ics**. Open `Glance-review-calendar.ics` in your calendar. Today and the next 13 days use all-day events with counts only, such as “Glance · 3 words due”. Empty days are skipped. If all 14 days are empty, download is disabled. Download a fresh copy when the schedule changes.

## History and backups

### Reopen a translation

Press **⌘4** to open **History**. Search or filter by **Pinned**, **Words** or **Sentences**. Expand a record and choose **Open translation** to read it again.

- **Select** lets you pin, unpin, export selected rows as CSV or delete them. **Export filtered** exports the current matches.
- **Be careful with Clear unpinned.** It removes all unpinned records, including those outside the current filter.
- The default **History limit** is 200 entries, adjustable from 50 to 1,000. Pinned entries can exceed the limit. Unpinning may cause older entries to be removed.

### Move data to another Mac

| Action | What it carries | How to use it |
| --- | --- | --- |
| **Export words JSON** | Entries, notes, tags, examples and per-word review progress | Use **Import words…** to add missing words. |
| **Export CSV** | A table for a spreadsheet | Use JSON to preserve schedules. |
| **Back up wordbook** | All words including archived ones, notes, schedules, tags, tag plans, daily goal and review progress | Choose **Restore** to preview a wordbook backup. |
| **Full backup** | Wordbook, history and redacted settings | **Restore** applies the wordbook and history only. |
| **Export settings** | Language, OCR, translation style, behavior and subtitle preferences | Use **Import settings…** to preview the changes. |

In **Wordbook**, **Back up wordbook** saves a JSON file in Downloads without translation history or settings. Add a word first. Choose **Restore** to check the word and plan counts, conflicts and daily goal. **Skip conflicts** keeps local matches and the local goal in an existing book. **Overwrite conflicts** takes the saved versions and goal. Both keep local-only items. Progress is combined when any words or plans are applied. If you skip every item, nothing changes. A fresh book takes the saved goal. Files are limited to 20 MiB and the resulting book to 20,000 words. A failed write leaves the entire book unchanged. If the book changes after preview, select the file again.

Before restoring, keep a separate backup. The same **Restore** button also opens a **Full backup**. This older format omits tag plans, daily goals and daily review totals. **Merge (recommended)** combines records. **Replace** replaces your local wordbook and history. A word export does not include daily review totals.

Set up service profiles and shortcuts separately on the new Mac. API keys are stored in macOS Keychain. Local data lives under `~/Library/Application Support/Glance/`.

Review exports before sharing. Examples, notes, app names and translation history may reveal what you were reading.

## Settings and shortcuts

Open **Settings** with **⌘,** and search with **⌘F**. Use **Model profile** to keep several service configurations. Set **Translation style** for sentences and subtitles.

Under **Software updates**, use **Check for updates** to look for a stable release on GitHub. Downloads and installation are manual.

**Window theme** follows the system by default. Light and dark choices apply immediately to the main window and stay on this Mac.

In **Shortcuts**, record or clear the three global shortcuts. Click **Save** to apply them. If a combination is already taken, use the menu bar while choosing another.

| In the main window | Keys |
| --- | --- |
| **Translate** / **Wordbook** / **Echo** / **History** | ⌘1 / ⌘2 / ⌘3 / ⌘4 |
| **Explain** / **Keep window on top** | ⌘E / ⌘P |
| Capture again | ⌘R |
| Copy the translation when no text is selected | ⌘C |
| Search settings or the wordbook | ⌘F |
| Dismiss a panel, go back or hide the window | Esc |

## Known limitations

- Glance runs on **macOS**. Screen capture and Subtitle Lens require screen access. For mixed text or short captions, try setting the OCR language manually.
- Split text longer than **50,000 characters** before translating.
- **Use dictionary mode for words and phrases** switches automatically for 1–3 words up to 40 characters in total. The term may contain English letters, spaces, hyphens and straight apostrophes. Automatic word saving uses the same rules.
- **Offline**, Glance can reuse matching cached translations and eligible local history. A miss can contact your configured provider. Check the service and retry with **⌘↩** if translation fails.
- **Dictionary packs** are limited to 16 MiB and 200,000 entries. A malformed line or duplicate term for the same target language prevents the pack from loading.
- **Wordbook import** accepts up to 20 MiB and 20,000 entries per file. Anki TSV is export-only. Use **Restore** for a full backup.

## Development and license

See [article preview and interval calibration](docs/ARCHITECTURE.md#article-and-calibration) for word matching, retention samples and the seven-day simulation.

See [vocabulary level and confusing words](docs/ARCHITECTURE.md#vocabulary-and-confusion) for the estimation formula, pair matching and queue updates.

See [sentence writing and exam countdown](docs/ARCHITECTURE.md#writing-and-exams) for the local checks, quota calculation and focused tests.

See [reading quiz and badge wall](docs/ARCHITECTURE.md#quiz-and-achievements) for question sources, progress calculations and focused tests.

See [article reading and review reminders](docs/ARCHITECTURE.md#reading-and-reminders) for the local data formats and scheduling rules.

See the developer notes on [sentence listening and the review planner](docs/ARCHITECTURE.md#listening-and-planning) and [collocations and check-ins](docs/ARCHITECTURE.md#wordbook-practice) for command inputs, storage and focused tests.

The Rust backend lives in [src-tauri](src-tauri/). Tauri 2 loads the static frontend from [ui](ui/). To start development mode from the repository root, run the following.

```bash
(cd src-tauri && cargo tauri dev)
```

For local checks, install Clippy and Node.js in addition to the build tools. [verify.sh](scripts/verify.sh) checks version consistency, runs Cargo checks, Clippy and Rust tests, then runs the Node.js tests.

```bash
./scripts/verify.sh
```

[Build checks](scripts/package-check.sh) · [Architecture](docs/ARCHITECTURE.md) · [Release guide](docs/RELEASE.md) · [Changelog](CHANGELOG.md)

[MIT License](LICENSE) · Copyright © 2026 lyinet
