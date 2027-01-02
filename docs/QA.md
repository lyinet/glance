# Practice and reading checks · 补练与阅读验收 · 補練與閱讀驗收

## English

Use an isolated profile with synthetic cards and a local dictionary. Start without a language preference and verify English. Save Simplified Chinese, then Traditional Chinese, reopening after each save to check persistence. Cancel a language change and confirm the previous choice remains.

<a id="word-family-en"></a>

### Word family explorer

Open **Wordbook → Word family explorer** with an empty book. Find `happy`, expand `unhappy`, open **Example** for `unhappiness` and select **Queue**. Collapse the branch. Expect five remaining new words. Select **Queue family**, then **Today’s queue**. Start the review and reveal a card. Check that no word was added twice.

`tests/word-family.test.js`

<a id="grammar-clinic-en"></a>

### Grammar clinic

Open **Wordbook → Grammar clinic**. Check `She go to school in Monday. I ate a apple.` Expect three suggestions and `She goes to school on Monday. I ate an apple.` Practice the time preposition, answer three questions and check feedback and score. Return, apply one suggestion, then apply all. Expect no matches. Leave and reopen to verify the input is empty.

`tests/grammar-clinic.test.js`

<a id="grammar-practice-en"></a>

### Grammar practice

1. Start with an empty Wordbook and fresh practice data as in `tests/grammar-practice.test.js`. Open **Wordbook → Grammar practice**. Select **Type an answer**. Check that a blank answer does not count, then submit `zzz`. Expect the solution, an English explanation and one miss.
2. Select **Weak topics only**. Answer four questions correctly to reach 4/5. Finish both remaining questions. Expect 6/6 for this round and 6/7 (86%) for that topic. Reopen and verify the score and feedback. Choose **New mixed round** and check for two questions per topic.

<a id="etymology-cards-en"></a>

### Etymology cards

1. Use the synthetic cards in `tests/root-stories.test.js`. Open **Wordbook → Etymology cards**. Select `port`, then `transport`. Verify the split, the porter memory tip and the absence of `sport` and archived `support`. With `portable` mastered and two future reviews, select **Add to today’s queue (2)**. Only `import` and `export` should move into **Today’s queue**. Reopen and verify there is no duplicate.
2. Expand `biography` in a book containing `biology` and `photograph`. Type a draft note. Open **Etymology card**. Switch from `bio` to `graph` and verify the related word changes from `biology` to `photograph`. Press Esc and verify the draft survives. Remove a relative and reopen to check that cached splits do not restore it.

<a id="minimal-pairs-en"></a>

### Minimal pairs

1. Use the fixed first question in `tests/pair-training.test.js` with an empty Wordbook. Open **Wordbook → Minimal pairs**. Select **Play word**. Pressing **1** during playback must have no effect. After hearing `sheep`, choose `ship`. Expect the meanings, the example for `sheep`, 0/1 for this group and only `sheep` in **Today’s queue**.
2. Simulate a lost queue reply and choose **Retry saving**. Expect one answer and one card. Reopen and verify the same feedback. With speech unavailable, check that `/ʃiːp/` allows a choice without audio. Check that history distinguishes phonetics from audio.
3. Complete 12 questions. All 8 groups must appear in the first 8. Use the fixed draws in the weighting test to compare groups with 9 misses and 9 hits respectively. The first gets more than four times as many draws. After 52 answers, expect 50 history entries and 52 attempts in the group totals.

<a id="timed-reading-en"></a>

### Timed reading

1. Use the simulated clock in `tests/timed-reading.test.js`. Open **Wordbook → Timed reading → The last bus home**. Confirm each paragraph after 10 seconds. Expect 21/63 words and 126 wpm after the first confirmation, then 63/63 and 126 wpm after 30 seconds.
2. Wait 90 seconds in the quiz. Choose **Bread**, **Ten minutes**, **False**. The correct verdict is **True**. Choose **See results** and expect 2/3, 67/100 and 126 wpm. Repeat at the same speed with all answers correct. Expect a best of 100 and a change of +33.
3. Reopen the first result from history. Save `loaf`, then choose **Add all new words**. Expect `queue` and `shared` with their original sentences, one card per word and no extra attempt. Simulate a failed save and retry only the missing word.
4. In a fresh attempt, confirm only the first paragraph and leave. Reopen at 50 seconds. Expect the quiz, 21/63 words and 25 wpm. Reopen after answering the first question. Confirm that the answer is locked and feedback remains visible.

<a id="shadowing-en"></a>

### Shadowing

1. Use one active card, `harbor`, due tomorrow, with the example “At dawn, we reached the harbor. All aboard!” Open **Wordbook → Shadowing**. Expect three segments. Play “At dawn,” at 0.75× and choose **Fluent**.
2. Reopen the lesson. Check that segment 2 and 0.75× are selected. Switch to 1.25× and choose **No sound? Use text**. Follow the highlights and choose **Stumbled**. Play the last segment and choose **Couldn’t keep up**.
3. Expect one fluent segment, two difficult segments and three history entries. Check **Repeat difficult segments** starts with “we reached the harbor.” In a separate run, open **Today’s queue** after the last rating. Expect one `harbor` card with its review count unchanged.

<a id="roleplay-en"></a>

### Role-play

1. Start without `station`, `route` or `map` in Wordbook. Open **Wordbook → Role-play → Asking for directions · Visitor**. Type “I need the train station near the blue fountain.” Choose **Send reply**. Expect the station branch and 1/3 targets. Pick the bus reply.
2. Reopen the scene in another interface language. Verify that two turns are complete and the transcript omits “blue fountain”. Choose the map reply. Expect 3/3 turns, 2/3 targets, 67% coverage and a hint to use `route`.
3. Add all three words. Check that the `station` card uses “How do I get to the train station?” Reopen the summary and confirm that no new words remain.

<a id="cause-practice-en"></a>

### Mistakes by cause

1. Start with no tags and one active card, `lantern`, due for review. Reveal it, choose **Again**, tag **Spelling**, then change to **Meaning**.
2. Open **Wordbook → Mistakes by cause**. Expect one tag, 100% Meaning, 0% Spelling and one pending word. Check that Listening and Context are available.
3. Practice Meaning and give a correct rating. Expect 1/1 correct, zero pending and a matching entry in **Recent retries**. Repeat from a clean fixture and choose **Undo last rating** before leaving review. End the round and verify the word is pending again with no retry credited.

<a id="reading-guide-en"></a>

### Reading guide

1. Mark `tree` mastered and leave `bud` outside Wordbook. In **Wordbook → Article reader**, paste `Tree bud bud.` and `Tree.` on separate lines. Choose **Start reading → Reading guide**.
2. **Recommended order** shows paragraph 2 before 1. **Challenging only** shows paragraph 1 with 66.7% density and 33.3% coverage. Select it and check the marked paragraph in the article.
3. Reopen the guide. Expect one `bud` row with two occurrences. Choose **Add to Wordbook** once. Expect one card, 0% density, 100% coverage and no challenging paragraphs. In a separate offline run, simulate a failed lookup and write. Verify the manual meaning can be edited and retried without a duplicate.

## 简体中文

使用隔离的测试配置、合成词卡和本地词典。无语言偏好时首次启动应为英文。依次保存简体中文、繁体中文，每次重开核对语言。取消更改后应保留上次选择。

<a id="word-family-zh-cn"></a>

### 词族树探索器

从空词本打开 **遇见本 → 词族树探索器**。搜索 `happy`，展开 `unhappy`，查看 `unhappiness` 的 **例句** 并点 **入队**。折叠分支后应剩 5 个新词。点 **整族入队**，打开 **今日队列**，开始复习并翻卡，确认没有重复收词。

`tests/word-family.test.js`

<a id="grammar-clinic-zh-cn"></a>

### 语法错误诊所

打开 **遇见本 → 语法错误诊所**，检查 `She go to school in Monday. I ate a apple.`。应有三条建议，预览为 `She goes to school on Monday. I ate an apple.`。选时间介词练习，答完三题核对反馈与成绩。返回后应用一条，再全部应用，应无命中。离开重开后输入为空。

`tests/grammar-clinic.test.js`

<a id="grammar-practice-zh-cn"></a>

### 语法专项训练

1. 按 `tests/grammar-practice.test.js` 使用空词本和全新练习记录。打开 **遇见本 → 语法专项训练**，点 **改用填空**。确认空答案不计分，再提交 `zzz`。应显示正确答案、英文讲解、简体译文和讲解，错题数为一。
2. 点 **只练薄弱类别**，连答对四题达到 4/5，再答对剩余两题。本轮应为 6/6，该类累计 6/7（86%）。重开核对成绩和反馈。点 **新一轮综合练习**，检查每类各两题。

<a id="etymology-cards-zh-cn"></a>

### 词源故事卡

1. 使用 `tests/root-stories.test.js` 的合成词卡。打开 **遇见本 → 词源故事卡**，依次选 `port` 和 `transport`。核对拆解和搬运工记忆提示，列表应排除 `sport` 和已归档的 `support`。设 `portable` 已掌握、另两词尚未到期，点 **加入今日复习（2）**。只有 `import` 和 `export` 应进入 **今日队列**。重开确认无重复。
2. 在含 `biology` 和 `photograph` 的词本中展开 `biography`，输入笔记草稿，点 **词源故事卡**。从 `bio` 切换到 `graph`，同根词应从 `biology` 变为 `photograph`。按 Esc 返回核对草稿。移除一个同根词后重开，确认缓存不会恢复它。

<a id="minimal-pairs-zh-cn"></a>

### 最小对立对听辨

1. 用 `tests/pair-training.test.js` 的固定首题和空词本，打开**遇见本 → 最小对立对听辨**。点**播放单词**，播放中按 **1** 应无效。听完 `sheep` 后选 `ship`，应显示两词释义、`sheep` 的例句和本组 0/1，**今日队列**里应只有 `sheep`。
2. 模拟入队回执丢失，点**重试保存**，应只有一次答题、一张词卡。重开后反馈应保留。停用语音时应能根据 `/ʃiːp/` 直接选词。检查历史能区分音标和听音。
3. 完成 12 题，前 8 题应覆盖全部 8 组。用权重测试的固定抽样，比较答错 9 次和答对 9 次的两组，前者抽中次数应超过后者的四倍。答满 52 题后，历史应保留 50 条，各组总题数相加仍为 52。

<a id="timed-reading-zh-cn"></a>

### 限时阅读

1. 使用 `tests/timed-reading.test.js` 的模拟时钟。打开**遇见本 → 限时阅读 → 回家的末班车**，每隔 10 秒确认一段。首次确认应显示已读 21/63 词、126 词/分钟，30 秒后应为 63/63 词、126 词/分钟。
2. 进入理解题后等待 90 秒，依次选**面包**、**十分钟**、**错误**。判断题正解应为**正确**。点**查看结果**，应答对 2/3，得 67/100，词速仍为 126 词/分钟。同速重练并全部答对，应显示最佳 100 分，分差 +33。
3. 从历史回看第一次成绩，核对英文原文和简体译文。先收录 `loaf`，再点**全部生词入本**，应补收 `queue` 和 `shared` 及英文原句。每词一张卡，成绩条数不变。模拟保存失败时，只重试未收录的词。
4. 新一轮只确认首段就离开，满 50 秒后重开，应进入理解题，已读 21/63 词，词速为 25 词/分钟。答完第一题再重开，应保留反馈且不能改答。

<a id="shadowing-zh-cn"></a>

### 影子跟读

1. 只保留一张明天到期的在学词卡 `harbor`，例句为“At dawn, we reached the harbor. All aboard!”。打开**遇见本 → 影子跟读**，应有三段。用 0.75× 播放“At dawn,”，选择**流畅**。
2. 重开后应停在第 2 段，语速仍为 0.75×。切到 1.25×，点击**没有声音？改用文本**，跟随高亮朗读后选择**卡顿**。播放末段，选择**跟不上**。
3. 应显示流畅 1 段、难段 2 段、历史 3 条。选择**重练难段**，首段应为“we reached the harbor.”。另起一次测试，在末段自评后打开**今日队列**，应只有一张 `harbor` 词卡，复习次数不变。

<a id="roleplay-zh-cn"></a>

### 情境对话

1. 确认遇见本没有 `station`、`route` 和 `map`。打开**遇见本 → 情境对话 → 问路 · 游客**，输入“I need the train station near the blue fountain.”，点击**提交回应**。应进入车站分支并命中 1/3 个目标词。选择乘公交车的回应。
2. 换一种界面语言重开情境。确认已完成两轮，记录中没有“blue fountain”。选择地图回应，应显示完成 3/3 轮、命中 2/3 个目标词、覆盖率 67%，并提示使用 `route`。
3. 一键添加三个生词。确认 `station` 词卡的例句为“How do I get to the train station?”。重开小结，应无待添加生词。

<a id="cause-practice-zh-cn"></a>

### 错因分析与补练

1. 从无错因标记、仅有一张到期在学卡 `lantern` 的状态开始。揭晓答案后选**忘了**，标为**拼写**，再改成**词义**。
2. 打开**遇见本 → 错因分析与补练**。应仅有一次标记，词义 100%，拼写 0%，待练一词。确认也能选择听辨和语境。
3. 开始词义补练并评为答对。应显示答对 1/1、待练零词，**最近补练记录**有对应结果。用新样本重做，在离开复习前点**撤销上次评分**。结束本轮后应恢复待练，补练答对次数不增加。

<a id="reading-guide-zh-cn"></a>

### 分级阅读指南

1. 将 `tree` 标为已掌握，保留 `bud` 未收录。在**遇见本 → 阅读标生词**分两行粘贴 `Tree bud bud.` 和 `Tree.`。选择**开始阅读 → 分级阅读指南**。
2. **推荐顺序**应为第 2 段、第 1 段。**只看难段**应只剩第 1 段，生词密度 66.7%，词本覆盖率 33.3%。点选后核对正文定位和难段标记。
3. 重开指南，预习表中 `bud` 仅一行，出现两次。点一次**加入遇见本**，应新增一张卡，密度降为 0%，覆盖率升为 100%，难段标记消失。另用离线样本模拟查词和写入失败，核对手填释义仍可编辑，重试不重复建卡。

## 繁體中文

使用隔離的測試設定、合成詞卡與本機辭典。無語言偏好時首次啟動應為英文。依序儲存簡體中文、繁體中文，每次重開核對語言。取消變更後應保留上次選擇。

<a id="word-family-zh-tw"></a>

### 詞族樹探索器

從空詞本開啟 **遇見本 → 詞族樹探索器**。搜尋 `happy`，展開 `unhappy`，查看 `unhappiness` 的 **例句** 並按 **加入佇列**。摺疊分支後應剩 5 個新詞。按 **整族加入佇列**，開啟 **今日佇列**，開始複習並翻卡，確認沒有重複收詞。

`tests/word-family.test.js`

<a id="grammar-clinic-zh-tw"></a>

### 語法錯誤診所

開啟 **遇見本 → 語法錯誤診所**，檢查 `She go to school in Monday. I ate a apple.`。應有三項建議，預覽為 `She goes to school on Monday. I ate an apple.`。選時間介系詞練習，答完三題核對回饋與成績。返回後套用一項，再全部套用，應無命中。離開重開後輸入為空。

`tests/grammar-clinic.test.js`

<a id="grammar-practice-zh-tw"></a>

### 語法專項訓練

1. 依 `tests/grammar-practice.test.js` 使用空詞本與全新練習紀錄。開啟 **遇見本 → 語法專項訓練**，按 **改用填空**。確認空答案不計分，再送出 `zzz`。應顯示正確答案、英文講解、繁體譯文與講解，錯題數為一。
2. 按 **只練薄弱類別**，連答對四題達到 4/5，再答對剩餘兩題。本輪應為 6/6，該類累計 6/7（86%）。重開核對成績和回饋。按 **新一輪綜合練習**，檢查每類各兩題。

<a id="etymology-cards-zh-tw"></a>

### 詞源故事卡

1. 使用 `tests/root-stories.test.js` 的合成詞卡。開啟 **遇見本 → 詞源故事卡**，依序選 `port` 和 `transport`。核對拆解和搬運工記憶提示，清單應排除 `sport` 和已封存的 `support`。設 `portable` 已掌握、另兩詞尚未到期，按 **加入今日複習（2）**。只有 `import` 和 `export` 應進入 **今日佇列**。重開確認無重複。
2. 在含 `biology` 和 `photograph` 的詞本中展開 `biography`，輸入筆記草稿，按 **詞源故事卡**。從 `bio` 切換到 `graph`，同根詞應從 `biology` 變為 `photograph`。按 Esc 返回核對草稿。移除一個同根詞後重開，確認快取不會恢復它。

<a id="minimal-pairs-zh-tw"></a>

### 最小對立對聽辨

1. 用 `tests/pair-training.test.js` 的固定首題和空詞本，開啟**遇見本 → 最小對立對聽辨**。按**播放單字**，播放中按 **1** 應無效。聽完 `sheep` 後選 `ship`，應顯示兩字釋義、`sheep` 的例句和本組 0/1，**今日佇列**裡應只有 `sheep`。
2. 模擬加入佇列後未收到回覆，按**重試儲存**，應只有一次答題、一張詞卡。重新開啟後應保留回饋。停用語音時應能根據 `/ʃiːp/` 直接選字。檢查歷史紀錄能區分音標和聽音。
3. 完成 12 題，前 8 題應涵蓋全部 8 組。用權重測試的固定抽樣，比較答錯 9 次和答對 9 次的兩組，前者抽中次數應超過後者的四倍。答滿 52 題後，歷史應保留 50 筆，各組總題數相加仍為 52。

<a id="timed-reading-zh-tw"></a>

### 限時閱讀

1. 使用 `tests/timed-reading.test.js` 的模擬時鐘。開啟**遇見本 → 限時閱讀 → 回家的末班車**，每隔 10 秒確認一段。首次確認應顯示已讀 21/63 詞、126 詞/分鐘，30 秒後應為 63/63 詞、126 詞/分鐘。
2. 進入理解題後等待 90 秒，依序選**麵包**、**十分鐘**、**錯誤**。判斷題正解應為**正確**。按**檢視結果**，應答對 2/3，得 67/100，詞速仍為 126 詞/分鐘。同速重練並全部答對，應顯示最佳 100 分，分差 +33。
3. 從歷史紀錄回顧第一次成績，核對英文原文和繁體譯文。先收錄 `loaf`，再按**加入所有生詞**，應補收 `queue` 和 `shared` 及英文原句。每個詞一張卡，成績筆數不變。模擬儲存失敗時，只重試未收錄的詞。
4. 新一輪只確認首段就離開，滿 50 秒後重新開啟，應進入理解題，已讀 21/63 詞，詞速為 25 詞/分鐘。答完第一題再開啟，應保留回饋且不能改答。

<a id="shadowing-zh-tw"></a>

### 影子跟讀

1. 只保留一張明天到期、學習中的詞卡 `harbor`，例句為「At dawn, we reached the harbor. All aboard!」。開啟**遇見本 → 影子跟讀**，應有三段。用 0.75× 播放「At dawn,」，選擇**流暢**。
2. 重開後應停在第 2 段，語速仍為 0.75×。切到 1.25×，點選**沒有聲音？改用文字**，跟著醒目提示朗讀後選擇**卡頓**。播放末段，選擇**跟不上**。
3. 應顯示流暢 1 段、難段 2 段、歷史 3 筆。選擇**重練難段**，首段應為「we reached the harbor.」。另開一次測試，在末段自評後開啟**今日佇列**，應只有一張 `harbor` 詞卡，複習次數不變。

<a id="roleplay-zh-tw"></a>

### 情境對話

1. 確認遇見本沒有 `station`、`route` 和 `map`。開啟**遇見本 → 情境對話 → 問路 · 遊客**，輸入「I need the train station near the blue fountain.」，點選**送出回應**。應進入車站分支並命中 1/3 個目標詞。選擇搭公車的回應。
2. 換一種介面語言重開情境。確認已完成兩輪，紀錄中沒有「blue fountain」。選擇地圖回應，應顯示完成 3/3 輪、命中 2/3 個目標詞、涵蓋率 67%，並提示使用 `route`。
3. 一次加入三個生詞。確認 `station` 詞卡的例句為「How do I get to the train station?」。重開小結，應無待加入的生詞。

<a id="cause-practice-zh-tw"></a>

### 錯因分析與補練

1. 從無錯因標記、只有一張已到期且仍在學習的卡片 `lantern` 開始。揭曉答案後選**忘了**，標為**拼寫**，再改為**詞義**。
2. 開啟**遇見本 → 錯因分析與補練**。應僅有一次標記，詞義 100%，拼寫 0%，待練一個單字。確認也能選擇聽辨與語境。
3. 開始詞義補練並評為答對。應顯示答對 1/1、待練零個單字，**最近補練紀錄**有對應結果。用新樣本重做，在離開複習前點選**復原上次評分**。結束本輪後應恢復待練，補練答對次數不增加。

<a id="reading-guide-zh-tw"></a>

### 分級閱讀指南

1. 將 `tree` 標為已掌握，保留 `bud` 未收錄。在**遇見本 → 閱讀標生詞**分兩行貼上 `Tree bud bud.` 和 `Tree.`。選擇**開始閱讀 → 分級閱讀指南**。
2. **推薦順序**應為第 2 段、第 1 段。**只看難段**應只剩第 1 段，生字密度 66.7%，詞本涵蓋率 33.3%。點選後核對正文定位與難段標記。
3. 重開指南，預習表中 `bud` 僅一列，出現兩次。點選一次**加入遇見本**，應新增一張卡片，密度降為 0%，涵蓋率升為 100%，難段標記消失。另用離線樣本模擬查詞與寫入失敗，核對手動輸入的釋義仍可編輯，重試不重複建卡。
