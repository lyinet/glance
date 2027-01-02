const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const read = file => readFileSync(join(__dirname, '..', file), 'utf8');

test('cause practice and reading guide instructions match the localized paths and controls', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, file] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const source = read(file);
    const section = key => source.split('### ' + messages[key][i] + '\n')[1]?.split('\n### ')[0];
    for (const [key, path, buttons] of [
      ['causeTitle', ['book', 'causeTitle'], ['causeSpelling', 'causeMeaning', 'causeListening', 'causeContext', 'causeHistory']],
      ['guideTitle', ['book', 'readerTitle', 'guideTitle'], ['guideOrder', 'guideOriginal', 'guideHard', 'readerAdd']],
    ]) {
      const part = section(key);
      assert.ok(part?.includes('**' + path.map(k => messages[k][i]).join(' → ') + '**'), file + ' ' + key);
      for (const button of buttons) assert.ok(part.includes('**' + messages[button][i] + '**'), file + ' ' + button);
    }
    assert.match(section('guideTitle'), /66\.7%.*33\.3%.*15%/);
  }
});

test('focus session guides match queue entry, timer controls and carry-over rules', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, file] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const section = read(file).split('### ' + messages.focusTitle[i] + '\n')[1]?.split('\n### ')[0];
    const path = ['book', 'queueTitle', 'focusTitle'].map(key => messages[key][i]).join(' → ');
    assert.ok(section?.includes('**' + path + '**'), file);
    for (const key of ['focusStart', 'pause', 'focusSkip', 'focusResume', 'quitReview', 'reviewUndo', 'queueRefresh']) {
      assert.ok(section.includes('**' + messages[key][i] + '**'), file + ' ' + key);
    }
    assert.match(section, /UTC.*30.*5/);
    assert.match(section, /10.*2.*25\/5.*5\/1/);
    assert.match(section, /restarting Glance|重启后|重新啟動後/);
    assert.match(section, /due dates stay unchanged|原到期日不[变變]/);
  }
});

test('Localized README covers share the same text fields and link to the MIT license', () => {
  const pages = [
    ['README.en.md', 'en', 'hero.svg'],
    ['README.md', 'zh-CN', 'hero.zh-CN.svg'],
    ['README.zh-TW.md', 'zh-TW', 'hero.zh-TW.svg'],
  ];
  assert.match(read('LICENSE'), /^MIT License\n/);
  assert.match(read('src-tauri/Cargo.toml'), /^license = "MIT"$/m);
  let reference;
  for (const [page, locale, image] of pages) {
    const doc = read(page);
    const cover = doc.match(/<img src="([^"]+)" alt="([^"]+)"/);
    assert.equal(cover?.[1], `docs/assets/${image}`, page);
    assert.ok(doc.includes('](LICENSE)'), page);
    const svg = read(cover[1]);
    assert.ok(svg.includes(`lang="${locale}"`), page);
    const fields = [...svg.matchAll(/<(title|desc|text|tspan)\b([^>]*)>([^<]*)/g)];
    assert.ok(fields.some(([, tag]) => tag === 'text'), page);
    assert.ok(fields.every(([, , , value]) => value.trim()), page);
    const keys = fields.map(([, tag, attrs]) => tag + attrs);
    reference ??= keys;
    assert.deepEqual(keys, reference, page);
  }
});

test('review forecasts describe the seven UTC days, overdue words and localized controls', () => {
  const messages = require('../ui/lib/messages.js');
  const rules = [
    /today.*next six days.*mastered and archived.*Today’s bar includes overdue words/,
    /今天.*6 天.*已掌握.*已归档.*逾期词并入今天/,
    /今天.*6 天.*已掌握.*已封存.*逾期詞併入今天/,
  ];
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const paragraphs = read(page).split('\n\n');
    const index = paragraphs.findIndex(p => p.includes(messages.statsForecast[i]));
    const paragraph = paragraphs[index];
    assert.ok(paragraph, page);
    assert.match(paragraph, rules[i], page);
    for (const key of ['statsDue', 'statsCopyMarkdown', 'statsForecastTotal']) {
      assert.ok(paragraph.includes('**' + messages[key][i] + '**'), key);
    }
    assert.match(paragraph, /(including zeros|含 0).*(disabled|禁用|停用)/, page);
    const refresh = paragraphs[index + 1];
    assert.ok(refresh.includes('**' + messages.queueRefresh[i] + '**'), page);
    assert.match(refresh, /UTC.*(refreshes the forecast first|先刷新预报|先重新整理預報)/, page);
  }
});

test('review calendar guides match the localized download, example and empty state', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const paragraph = read(page).split('\n\n').find(p => p.includes('**' + messages.statsCalendarTitle[i] + '**'));
    assert.ok(paragraph, page);
    assert.ok(paragraph.includes('**' + messages.statsDownloadIcs[i] + '**'), page);
    assert.ok(paragraph.includes(messages.statsCalendarMany[i].replace('{count}', '3')), page);
    assert.match(paragraph, /Glance-review-calendar\.ics.*13.*(all-day|全天).*(skipped|跳过|略過).*14.*(disabled|禁用|停用)/, page);
  }
});

test('daily review instructions name the localized controls, range, presets and success message', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const paragraph = read(page).split('\n\n').find(p => p.includes(messages.reviewGoalMet[i]));
    assert.ok(paragraph, page);
    for (const key of ['reviewGoalEdit', 'save']) assert.ok(paragraph.includes('**' + messages[key][i] + '**'), key);
    assert.match(paragraph, /5\D+100\D+15\D+10\D+15\D+20\D+30/);
  }
});

test('wordbook date guides name all five options, the week boundary and the reset action', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const guide = read(page).split('\n### ').find(s => s.includes('**' + messages.lexDueDate[i] + '**'));
    assert.ok(guide, page);
    for (const key of ['lexOverdue', 'lexDueToday', 'tomorrowTitle', 'lexDueWeek', 'all', 'due', 'noMatches', 'lexClearFilters']) {
      assert.ok(guide.includes('**' + messages[key][i] + '**'), page + ' ' + key);
    }
    assert.match(guide, [/today through Sunday/, /今天算到周日/, /今天算到週日/][i]);
  }
});

test('wordbook grouping guides name the localized controls and all-page copy scope in every README', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const section = read(page).split('\n### ').find(s => s.includes('**' + messages.groupByTag[i] + '**'));
    assert.ok(section, page);
    for (const key of ['book', 'flatList', 'all', 'starred', 'due', 'archived', 'statsCopyMarkdown']) {
      assert.ok(section.includes('**' + messages[key][i] + '**'), page + ' ' + key);
    }
    const copyScope = [/matching words from all pages/i, /所有页的匹配词条/, /所有頁中符合篩選條件的詞條/];
    assert.match(section.replaceAll('**', ''), copyScope[i], page);
  }
});

test('tag mastery guides match each language’s controls, thresholds and rating rules', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const path = ['book', 'statsButton', 'tagMastery'].map(key => messages[key][i]).join(' → ');
    const section = read(page).split('**' + path + '**')[1]?.split('\n\n').slice(0, 4).join(' ');
    assert.ok(section, page);
    for (const key of ['untagged', 'tagMasterySort', 'statsTotal', 'tagMasteryDue', 'tagMasteryRate',
      'tagMasteryReview', 'tagReviewNoneDue', 'mastered', 'tagAccuracy', 'tagNoReviews', 'again', 'hard', 'good', 'easy', 'queueRefresh',
      'noMatches', 'allTags', 'save']) {
      assert.ok(section.includes('**' + messages[key][i] + '**'), page + ' ' + key);
    }
    assert.match(section, /stage >= 8.*120.*0%/s, page);
    assert.match(section, /archived|已归档|已封存/, page);
  }
});

test('tag mastery copy guides match the six localized columns and empty state', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const path = ['book', 'statsButton', 'tagMastery'].map(key => messages[key][i]).join(' → ');
    const text = read(page).split('**' + path + '**')[1]?.split('\n##')[0]
      .split('\n\n').find(p => p.includes('**' + messages.tagMasteryCopy[i] + '**'));
    assert.ok(text, page);
    let previous = -1;
    for (const key of ['untagged', 'tagMasteryTag', 'statsTotal', 'tagMasteryDue', 'mastered',
      'tagMasteryRate', 'tagAccuracy', 'tagMasteryEmpty']) {
      const position = text.indexOf('**' + messages[key][i] + '**');
      assert.ok(position > previous, page + ' ' + key);
      previous = position;
    }
    assert.match(text, /UTC/);
  }
});

test('weak review guides name the action, title, SRS limit, ranking and empty state', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const section = read(page).split('\n\n').find(p => p.includes('**' + messages.weakReviewStart[i] + '**'));
    assert.ok(section, page);
    for (const key of ['weakReviewTitle', 'weakReviewNoneDue']) {
      assert.ok(section.includes('**' + messages[key][i] + '**'), page + ' ' + key);
    }
    assert.match(section, /stage/);
    assert.match(section, /30/);
  }
});

test('each Stats guide names both copy actions for the same weak word checklist', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const doc = read(page);
    const weak = '**' + messages.weakReviewStart[i] + '**';
    const row = doc.split('\n').find(line => line.startsWith('|') && line.includes(weak));
    assert.match(row, /Markdown.*Anki TSV/, page);
    const guide = doc.split('\n\n').find(p => p.includes(weak) && p.includes('**' + messages.statsCopyMarkdown[i] + '**'));
    assert.ok(guide?.includes('**' + messages.statsCopyAnki[i] + '**'), page);
    assert.match(guide, /checklist|勾选清单|勾選清單/, page);
    assert.match(guide, /total count|总条数|總筆數/, page);
    assert.match(guide, /same order|顺序|順序/, page);
    const warning = doc.split('\n\n').find(p => /outdated weak word list|薄弱词清单已过期|薄弱詞清單已過期/.test(p));
    assert.ok(warning?.includes('**' + messages.queueRefresh[i] + '**'), page);
    assert.match(warning, /empty.*clipboard unchanged|为空.*剪贴板内容保持不变|為空.*剪貼簿內容保持不變/, page);
  }
});

test('Anki README documents the three localized export options and their defaults', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const paragraph = read(page).split('\n\n').find(p => p.includes('**' + messages.ankiOptions[i] + '**'));
    assert.ok(paragraph, page);
    for (const key of ['ankiIncludeExamples', 'ankiIncludeNotes', 'ankiIncludeTags']) {
      assert.ok(paragraph.includes('**' + messages[key][i] + '**'), page + ' ' + key);
    }
    assert.match(paragraph, /default|默认|預設/);
    assert.match(paragraph, /whole-book|整本词本|整本詞簿/);
    assert.match(paragraph, /Stats queue|统计页的队列|統計頁的佇列/);
  }
});

test('Stats README documents the localized vocabulary trend and both ranges', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const section = read(page);
    assert.ok(section?.includes('**' + messages.statsTrendTitle[i] + '**'), page);
    assert.ok(section?.includes('**' + messages.statsWeek[i] + '**'), page);
    assert.ok(section?.includes('**' + messages.statsMonth[i] + '**'), page);
    assert.match(section, /first added.*first mastered.*saved ratings|首次新增.*首次掌握.*保存的评分|首次新增.*首次掌握.*儲存的評分/);
    assert.match(section, /empty-data message|空数据提示|空資料提示/);
  }
});

test('tag review instructions match the localized controls and round size', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const paragraphs = read(page).split('\n\n');
    const index = paragraphs.findIndex(p => p.includes('**' + messages.tagReview[i] + '**'));
    assert.ok(index >= 0, page);
    const actions = paragraphs[index + 1];
    for (const key of ['queueStartAction', 'dictationStartAction', 'queueTitle', 'quitReview']) {
      assert.ok(actions.includes('**' + messages[key][i] + '**'), page + ' ' + key);
    }
    assert.match(actions, /30/);
    assert.match(actions, /once per round|同一轮只出现一次|同一輪只出現一次/);
  }
});

test('file import preview guides cover table formats, invalid rows and duplicate policies', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, file] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const guide = read(file).split('## SRS')[0].split('**' + messages.wordImport[i] + '**').at(-1);
    for (const key of ['fileSkip', 'fileMerge', 'fileConfirm']) {
      assert.ok(guide.includes('**' + messages[key][i] + '**'), file + ' ' + key);
    }
    assert.match(guide, /CSV.*TSV/);
    assert.match(guide, /invalid|无效|無效/);
    assert.match(guide, /500/);
  }
});

test('daily tag plan guides explain limits, reset, sharing and undo in each locale', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const section = read(page).split('### ' + messages.planTitle[i] + '\n')[1]?.split('\n## ')[0];
    assert.ok(section, page);
    for (const key of ['planManage', 'planTag', 'planNewLimit', 'planReviewLimit', 'planSave',
      'planRemove', 'planReached', 'queueStartAction']) {
      assert.ok(section.includes('**' + messages[key][i] + '**'), page + ' ' + key);
    }
    assert.match(section, /0 .*999/);
    assert.match(section, /midnight UTC|UTC 零点|UTC 零時/);
    assert.match(section, /each tag|各标签|各標籤/);
    assert.match(section, /Undo|撤销|復原/);
  }
});

test('dictation training guides use the complete localized entry path and grading controls', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, file] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const section = read(file).split('### ' + messages.dictationTraining[i] + '\n')[1]?.split('\n### ')[0];
    const path = ['book', 'statsButton', 'dictationHistory', 'dictationTraining'].map(key => messages[key][i]).join(' → ');
    assert.ok(section?.includes('**' + path + '**'), file);
    for (const key of ['dictationCheck', 'dictationSkip', 'quitReview', 'trainingMore']) {
      assert.ok(section.includes('**' + messages[key][i] + '**'), file + ' ' + key);
    }
    assert.match(section, /50.*30/);
    const readded = section.split('\n').find(line => /add it again|重新收录|重新收錄/.test(line));
    assert.ok(readded?.includes('**' + messages.dictationHistory[i] + '**'), file);
    assert.match(readded, /queue order exclude|队列排序会排除|佇列排序會排除/);
  }
});

test('dictation history guides align scoring, first error positions and training actions', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const section = read(page).split('### ' + messages.dictationHistory[i] + '\n')[1]?.split('\n##')[0];
    assert.ok(section?.includes('**' + [messages.book[i], messages.statsButton[i], messages.dictationHistory[i]].join(' → ') + '**'), page);
    for (const key of ['queueTitle', 'wrongBook', 'tagReview', 'dictationStartAction', 'dictationWordCount',
      'reviewReceiptCorrectRate', 'reviewReceiptDuration', 'dictationPositionTitle', 'dictationWeak',
      'dictationAdd', 'dictationAddAll', 'repeatBook', 'reviewUndo', 'dictationCheck', 'dictationSkip', 'queueRefresh']) {
      assert.ok(section.includes('**' + messages[key][i] + '**'), page + ' ' + key);
    }
    assert.match(section, /50[\s\S]*UTC[\s\S]*5/);
  }
});

test('mastery and forgetting guides list the three read-only windows and risk rule', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const section = read(page).split('### ' + messages.retentionTitle[i] + '\n')[1]?.split('\n##')[0];
    assert.ok(section?.includes('**' + [messages.book[i], messages.statsButton[i], messages.retentionTitle[i]].join(' → ') + '**'), page);
    for (const key of ['riskWeek', 'riskFortnight', 'riskMonth', 'mastered', 'queueRefresh']) {
      assert.ok(section.includes('**' + messages[key][i] + '**'), page + ' ' + key);
    }
    assert.match(section, /UTC[\s\S]*50%/);
  }
});

test('consecutive misses guides match the queue and grading controls', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const section = read(page).split('### ' + messages.repeatBook[i] + '\n')[1]?.split('\n##')[0];
    assert.ok(section?.includes('**' + messages.book[i] + ' → ' + messages.repeatBook[i] + '**'), page);
    for (const key of ['again', 'hard', 'good', 'easy', 'wrongBookStart', 'showAnswer',
      'reviewUndo', 'dictationHistory', 'queueRefresh', 'reviewReload']) {
      assert.ok(section.includes('**' + messages[key][i] + '**'), page + ' ' + key);
    }
    assert.match(section, /2[\s\S]+30[\s\S]+(interval|间隔|間隔)/);
  }
});

test('stubborn words guides give the threshold, lifetime rule and focused round size in all locales', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const header = '### ' + messages.stubbornBook[i] + '\n';
    const section = read(page).split(header)[1]?.split('\n##')[0];
    assert.ok(section, page);
    for (const key of ['again', 'hard', 'wrongBook', 'wrongBookStart']) {
      assert.ok(section.includes('**' + messages[key][i] + '**'), page + ' ' + key);
    }
    assert.match(section, /at least 3 times in total|累计选择.*至少 3 次|累計選擇.*至少 3 次/);
    assert.match(section, /first 30|前 30/);
  }
});

test('daily stats explain the shared goal, UTC streak and seven-day comparison in each language', () => {
  const messages = require('../ui/lib/messages.js');
  const rules = [
    /One saved rating per UTC day.*yesterday.*breaks the streak.*current goal/,
    /UTC 日.*至少保存一次评分.*昨天.*中断.*当前目标/,
    /UTC 日.*至少儲存一次評分.*昨天.*中斷.*目前目標/,
  ];
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const paragraphs = read(page).split('\n\n');
    const index = paragraphs.findIndex(p => p.includes('**' + messages.statsDaily[i] + '**'));
    assert.ok(index >= 0, page);
    for (const key of ['reviewGoalEdit', 'save']) {
      assert.ok(paragraphs[index].includes('**' + messages[key][i] + '**'), page + ' ' + key);
    }
    assert.match(paragraphs[index], /5\D+100\D+15/);
    assert.ok(paragraphs[index + 1].includes('**' + messages.statsWeek[i] + '**'), page);
    assert.match(paragraphs[index + 1], rules[i], page);
  }
});

test('the three stats guides cover the all-time record, UTC heatmap, keyboard and goal changes', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const paragraphs = read(page).split('\n\n');
    const index = paragraphs.findIndex(p => p.includes('**' + messages.statsHeatTitle[i] + '**'));
    assert.ok(index > 0, page);
    assert.ok(paragraphs[index - 1].includes('**' + messages.statsBest[i] + '**'), page);
    assert.ok(paragraphs[index].includes('**' + messages.statsGoalDays[i] + '**'), page);
    assert.match(paragraphs[index], /29 UTC|29 个 UTC|29 個 UTC/, page);
    assert.match(paragraphs[index], /Tab.*←.*→.*Home.*End/, page);
    assert.match(paragraphs[index + 1], /five shades.*current goal|五档.*当前目标|五級.*目前目標/, page);
  }
});

test('weekly study guides link the localized entry, history controls, evidence and next goals', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const path = '**' + messages.book[i] + ' → ' + messages.weekly[i] + '**';
    const section = read(page).split(path)[1]?.split('\n##')[0];
    assert.ok(section, page);
    for (const key of ['weeklyLatest', 'weeklyEarlier', 'weeklyLater', 'weeklyJump', 'weeklyLearned',
      'weeklySpelling', 'weeklyGoals', 'weeklyReportCopy']) {
      assert.ok(section.includes('**' + messages[key][i] + '**'), page + ' ' + key);
    }
    assert.match(section, /50.*80%.*110%/);
  }
});

test('weekly review guides identify both rolling weeks, counts and signed changes', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const paragraph = read(page).split('\n\n').find(p => p.includes('**' + messages.statsWeeklyTitle[i] + '**'));
    assert.ok(paragraph, page);
    for (const key of ['statsThisWeek', 'statsLastWeek', 'statsReviewed', 'statsGoalDays', 'statsWeekChange']) {
      assert.ok(paragraph.includes('**' + messages[key][i] + '**'), page + ' ' + key);
    }
    assert.match(paragraph, /7.*UTC.*7.*(current goal|当前目标|目前目標).*\+7.*-1.*0/, page);
  }
});

test('review export guides match the localized actions, CSV layout and incomplete data message', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const paragraphs = read(page).split('\n\n');
    const index = paragraphs.findIndex(p => p.includes('**' + messages.statsExportTitle[i] + '**'));
    assert.ok(index >= 0, page);
    for (const key of ['statsCopyMarkdown', 'statsDownloadCsv']) {
      assert.ok(paragraphs[index].includes('**' + messages[key][i] + '**'), page + ' ' + key);
    }
    assert.match(paragraphs[index], /30.*UTC.*(current daily goal|当前每日目标|目前每日目標)/, page);
    const detail = paragraphs[index + 1];
    assert.match(detail, /UTF-8.*Glance-review-stats\.csv.*30.*(four summary rows|四行汇总|四列彙總)/, page);
    assert.match(detail, /zero.*disabled|全为 0.*禁用|全為 0.*停用/, page);
    assert.ok(detail.includes('**' + messages.queueRefresh[i] + '**'), page);
  }
});

test('review session receipt guides name every metric, comparison and copy action', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const paragraphs = read(page).split('\n\n');
    const paragraph = paragraphs.find(p => p.includes('**' + messages.reviewReceiptTitle[i] + '**'));
    assert.ok(paragraphs.some(p => p.includes('**' + messages.reviewUndo[i] + '**')), page);
    assert.ok(paragraph, page);
    for (const key of [
      'reviewReceiptQuestions', 'reviewReceiptCorrectRate', 'reviewReceiptDuration',
      'reviewReceiptBestStreak', 'reviewReceiptStubborn', 'reviewReceiptCopy',
      'reviewReceiptCompleted', 'again', 'hard', 'good', 'easy',
    ]) assert.ok(paragraph.includes('**' + messages[key][i] + '**'), page + ' ' + key);
    assert.match(paragraph, /previous session|上一轮|上一輪/);
    assert.match(paragraph, /unfinished|未完成|未完成/);
  }
});

test('batch tag instructions cover all pages, unique words and the localized actions in every README', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const section = read(page).split('\n### ').find(s => s.includes('**' + messages.lexTagSelect[i] + '**'));
    assert.ok(section, page);
    for (const key of ['book', 'histAll', 'lexTagAdd', 'lexTagRemove', 'lexCopySelected', 'lexExportSelected', 'done']) {
      assert.ok(section.includes('**' + messages[key][i] + '**'), page + ' ' + key);
    }
    assert.match(section, /all pages|所有页|所有頁/);
    assert.match(section, /counts once|只计一次|只計一次/);
    assert.match(section, /Front.*Back.*Tags/);
    assert.match(section, /1–24[\s\S]+10/);
  }
});

test('wordbook backup guides connect localized restore policies, file limits and rollback', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const section = read(page).split('\n\n').find(p => p.includes('**' + messages.bookBackup[i] + '**') &&
      p.includes('**' + messages.bookSkip[i] + '**'));
    assert.ok(section, page);
    for (const key of ['book', 'restore', 'bookSkip', 'bookOverwrite']) assert.ok(section.includes('**' + messages[key][i] + '**'), key);
    const full = read(page).split('\n\n').find(p => p.includes('**' + messages.merge[i] + '**'));
    for (const key of ['restore', 'backup', 'replace']) assert.ok(full.includes('**' + messages[key][i] + '**'), key);
    assert.match(full, /omits tag plans|不含标签计划|不含標籤計畫/);
    assert.match(section, /20 MiB.*20,000.*(unchanged|保持原样|保持原樣)/);
  }
});

test('backlog guides cover the path, controls, day boundaries and protected undo in all locales', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const section = read(page).split('### ' + messages.backlogTitle[i] + '\n')[1]?.split('\n##')[0];
    const path = [messages.book[i], messages.statsButton[i], messages.backlogTitle[i]].join(' → ');
    assert.ok(section?.includes('**' + path + '**'), page);
    for (const key of ['backlogLimit', 'backlogHorizon', 'backlogPreview', 'backlogConfirm',
      'backlogUndo', 'cancel', 'queueRefresh']) {
      assert.ok(section.includes('**' + messages[key][i] + '**'), key);
    }
    assert.match(section, /1–999.*2–14/);
    assert.ok(section.includes('00:00'));
    assert.match(section, /restarting|重启|重新啟動/);
  }
});

test('14-day load guides describe overload and one-click tag limits in each language', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const section = read(page).split('### ' + messages.loadTitle[i] + '\n')[1]?.split('\n## ')[0];
    assert.ok(section, page);
    for (const key of ['planManage', 'planTag', 'loadApply', 'queueRefresh']) {
      assert.ok(section.includes('**' + messages[key][i] + '**'), key);
    }
    assert.match(section, /13 .*UTC/);
    assert.ok(section.includes('**' + messages.book[i] + ' → ' + messages.statsButton[i] + '**'));
    assert.match(section, /square|方点|方點/);
    assert.match(section, /14.*(round up|向上取整|無條件進位)/);
  }
});

test('import history guides cover the two undo steps, protected words and local snapshots', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const section = read(page).split('### ' + messages.batchHistory[i] + '\n')[1]?.split('\n## ')[0];
    assert.ok(section, page);
    for (const key of ['batchPreview', 'batchUndo', 'cancel']) {
      assert.ok(section.includes('**' + messages[key][i] + '**'), key);
    }
    assert.match(section, /20 .*?(page|词|詞)/);
    assert.ok(section.includes('**' + messages.book[i] + ' → ' + messages.batchHistory[i] + '**'));
    assert.match(section, /reviewed|已复习|已複習/);
    assert.match(section, /automatic Echoes|自然回响|自然回響/);
    assert.match(section, /snapshots|快照/);
  }
});

test('merge wordbooks guides link both input modes, independent policies and undo in all locales', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, page] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const section = read(page).split('### ' + messages.bookMerge[i] + '\n')[1]?.split('\n### ')[0];
    assert.ok(section?.includes('**' + messages.book[i] + ' → ' + messages.bookMerge[i] + '**'), page);
    for (const key of ['wordExport', 'mergePreview', 'mergeMeaning', 'mergeProgress', 'mergeApply',
      'cancel', 'batchHistory', 'batchPreview', 'batchUndo']) {
      assert.ok(section.includes('**' + messages[key][i] + '**'), key);
    }
    assert.match(section, /20 MiB.*20,000/);
  }
});

test('review deck guides cover the real entry, filters, schedule, management and controls', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, file] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const section = read(file).split('### ' + messages.deckTitle[i] + '\n')[1]?.split('\n### ')[0];
    const path = ['book', 'deckTitle'].map(key => messages[key][i]).join(' → ');
    assert.ok(section?.includes('**' + path + '**'), file);
    for (const key of ['deckNew', 'untagged', 'allTags', 'deckAnyBand', 'deckNow', 'deckToday', 'deckOverdue', 'deckWeekLate',
      'deckSave', 'deckStart', 'reviewUndo', 'queueRefresh', 'deckDelete']) {
      assert.ok(section.includes('**' + messages[key][i] + '**'), file + ' ' + key);
    }
    assert.match(section, /48.*UTC.*7[\s\S]*30/);
  }
});

test('word parts guides match group navigation, overlapping membership, mastery and practice controls', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, file] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const section = read(file).split('### ' + messages.partsTitle[i] + '\n')[1]?.split('\n### ')[0];
    assert.ok(section?.includes('**' + messages.book[i] + ' → ' + messages.partsTitle[i] + '**'), file);
    for (const key of ['partsRoots', 'partsPrefixes', 'partsSuffixes', 'partsStart', 'showAnswer', 'good',
      'again', 'reviewUndo', 'dictationSkip', 'queueRefresh', 'queueTitle']) {
      assert.ok(section.includes('**' + messages[key][i] + '**'), file + ' ' + key);
    }
    for (const word of ['prediction', 'pre-', 'dict', '-tion']) assert.ok(section.includes('`' + word + '`'), file);
    assert.match(section, /36[\s\S]*8[\s\S]*30/);
  }
});

test('spelling race guides match level timers, streak scoring, retention and review actions', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, file] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const section = read(file).split('### ' + messages.raceTitle[i] + '\n')[1]?.split('\n### ')[0];
    assert.ok(section?.includes('**' + messages.book[i] + ' → ' + messages.raceTitle[i] + '**'), file);
    for (const key of ['raceStart', 'dictationCheck', 'raceQuit', 'raceHistory', 'queueTitle', 'tomorrowRetry', 'queueRefresh']) {
      assert.ok(section.includes('**' + messages[key][i] + '**'), file + ' ' + key);
    }
    for (const [key, seconds] of [['raceEasy', 15], ['raceNormal', 10], ['raceHard', 6]]) {
      const row = section.split('\n').find(line => line.includes('**' + messages[key][i] + '**'));
      assert.ok(row?.includes(String(seconds)), file + ' ' + key);
    }
    assert.match(section, /3[–-]24/);
    assert.match(section, /Enter/);
    assert.match(section, /10[ +→]+15[ +→]+20[ +→]+25[ +→]+30[ +→]+35/);
    assert.match(section, /20.*UTC/);
  }
});

test('sentence practice guides match the entry, typed answer, grading and return to today’s queue', () => {
  const messages = require('../ui/lib/messages.js');
  for (const [i, file] of ['README.en.md', 'README.md', 'README.zh-TW.md'].entries()) {
    const section = read(file).split('### ' + messages.sentenceTitle[i] + '\n')[1]?.split('\n### ')[0];
    const path = ['book', 'sentenceTitle'].map(key => messages[key][i]).join(' → ');
    assert.ok(section?.includes('**' + path + '**'), file);
    for (const key of ['sentenceCheck', 'dictationSkip', 'good', 'again', 'reviewUndo',
      'practiceNext', 'practiceFinish', 'queueTitle', 'queueRefresh']) {
      assert.ok(section.includes('**' + messages[key][i] + '**'), file + ' ' + key);
    }
    assert.match(section, /30/);
    assert.ok(section.includes('`run`') && section.includes('`running`'), file);
    assert.match(section, /Enter/);
  }
});

const practiceGuides = ['README.en.md', 'README.md', 'README.zh-TW.md'];
function practiceSection(file, i, key, button, view) {
  const labels = require('../ui/lib/messages.js');
  const section = read(file).split('### ' + labels[key][i] + '\n')[1]?.split('\n### ')[0];
  const path = '**' + labels.book[i] + ' → ' + labels[key][i] + '**';
  assert.ok(section?.includes(path), file + ' ' + path);
  const html = read('ui/index.html');
  const tag = html.match(new RegExp('<button id="' + button + '"[^>]*>'))?.[0];
  assert.ok(tag?.includes('data-i18n="' + key + '"') && tag.includes('aria-controls="' + view + '"'), button);
  assert.ok(html.includes('id="' + view + '"'), view);
  return section;
}

test('sentence listening guides match the modes, playback controls, text simulation and queue', () => {
  const labels = require('../ui/lib/messages.js');
  const source = read('src-tauri/src/listening.rs');
  const limit = source.match(/const LIMIT: usize = (\d+);/)[1];
  for (const [i, file] of practiceGuides.entries()) {
    const section = practiceSection(file, i, 'listeningTitle', 'lex-listening', 'view-listening');
    for (const key of ['listeningMeaning', 'listeningMissing', 'listeningPlay', 'listeningReplay',
      'listeningNoSound', 'listeningSimulation', 'listeningReady', 'queueTitle', 'queueRefresh', 'tomorrowRetry']) {
      assert.ok(section.includes('**' + labels[key][i] + '**'), file + ' ' + key);
    }
    for (const speed of ['Slow', 'Normal', 'Fast']) {
      const rate = Number(source.match(new RegExp('Speed::' + speed + ' => ([0-9.]+)'))[1]);
      const label = labels['listening' + speed][i];
      assert.ok(label.includes(rate + '×') && section.includes('**' + label + '**'), file + ' ' + speed);
    }
    for (const example of [limit, '1–3', 'At dawn, we reached the harbor.', '`n. sheltered port`', '`blanket`']) {
      assert.ok(section.includes(example), file + ' ' + example);
    }
    assert.match(section, /no Echo rating|不产生回响评分|不產生回響評分/);
  }
});

test('review planner guides tie the time budget and preview to the saved daily goal in all locales', () => {
  const labels = require('../ui/lib/messages.js');
  const seconds = Number(read('src-tauri/src/review_planner.rs').match(/const SECONDS_PER_REVIEW: u32 = (\d+);/)[1]);
  const input = read('ui/index.html').match(/<input id="planner-minutes"[^>]*>/)[0];
  const bounds = input.match(/min="(\d+)" max="(\d+)"/).slice(1).join('–');
  const example = Math.min(29, Math.floor(3 * 60 / seconds));
  for (const [i, file] of practiceGuides.entries()) {
    const section = practiceSection(file, i, 'plannerTitle', 'lex-planner', 'view-planner');
    for (const key of ['plannerMinutes', 'plannerPreview', 'plannerRisk', 'plannerBefore', 'plannerAfter']) {
      assert.ok(section.includes('**' + labels[key][i] + '**'), file + ' ' + key);
    }
    const path = ['book', 'statsButton', 'reviewGoalEdit'].map(k => labels[k][i]).join(' → ');
    assert.ok(section.includes('**' + path + '**'), file);
    assert.ok(section.includes('**' + labels.plannerApply[i].replace('{goal}', example) + '**'), file);
    for (const item of [bounds, '5–100', '14', 'UTC', 'Enter', '29', String(seconds)]) {
      assert.ok(section.includes(item), file + ' ' + item);
    }
    assert.match(section, /Due dates and tag limits stay unchanged|到期日和标签上限保持不变|到期日和標籤上限保持不變/);
  }
});

test('sentence listening and review planner developer notes match registered commands and storage', () => {
  const labels = require('../ui/lib/messages.js');
  const path = 'docs/ARCHITECTURE.md';
  const notes = read(path).split('<a id="listening-and-planning"></a>')[1]?.split('<a id="wordbook-practice"></a>')[0];
  assert.ok(notes);
  const sections = notes.split('\n#### ').slice(1, 4);
  for (const [i, file] of practiceGuides.entries()) {
    assert.ok(read(file).includes('](' + path + '#listening-and-planning)'), file);
    for (const key of ['listeningTitle', 'plannerTitle']) {
      assert.ok(sections[i].includes('**' + labels.book[i] + ' → ' + labels[key][i] + '**'), file + ' ' + key);
    }
    for (const key of ['listening_scores', 'daily_goal', 'set_goal_at', 'current_backlog', 'suggested_backlog',
      'review_load::due_offset', 'retention::high_risk', 'plannerChanged']) {
      assert.ok(sections[i].includes('`' + key + '`'), file + ' ' + key);
    }
  }
  const main = read('src-tauri/src/main.rs');
  for (const [script, commands] of [
    ['listening', ['listening_round', 'listening_playback', 'answer_listening']],
    ['review-planner', ['review_goal_forecast', 'apply_review_goal']],
  ]) {
    const client = read('ui/lib/' + script + '.js');
    for (const command of commands) {
      assert.ok(notes.includes('| `' + command + '` |'), command);
      assert.ok(main.includes('#[tauri::command]\nfn ' + command + '('), command);
      assert.ok(main.includes('\n            ' + command + ','), command);
      assert.ok(client.includes("invoke('" + command + "'"), command);
    }
  }
  assert.match(read('src-tauri/src/lexicon.rs'), /listening_scores: self\.listening_scores\.clone\(\)/);
  assert.ok(read('src-tauri/src/review_planner.rs').includes('self.set_goal_at(goal, ts)'));
});

test('collocation cloze guides match the three choices, level labels, round limit and queue actions', () => {
  const labels = require('../ui/lib/messages.js');
  const limit = read('src-tauri/src/collocations.rs').match(/const LIMIT: usize = (\d+);/)[1];
  for (const [i, file] of practiceGuides.entries()) {
    const section = practiceSection(file, i, 'collocationTitle', 'lex-collocation', 'view-collocation');
    for (const key of ['raceEasy', 'raceNormal', 'raceHard', 'collocationNext', 'collocationAgain',
      'queueTitle', 'queueRefresh', 'tomorrowRetry']) {
      assert.ok(section.includes('**' + labels[key][i] + '**'), file + ' ' + key);
    }
    for (const example of ['1–3', limit, '`make`', '`made a decision`', '`attention`', '`v.`']) {
      assert.ok(section.includes(example), file + ' ' + example);
    }
    assert.match(section, /no Echo rating|不产生回响评分|不產生回響評分/);
  }
});

test('check-in calendar guides distinguish the UTC goal streak, make-up quota and Echo reviews', () => {
  const labels = require('../ui/lib/messages.js');
  const limit = read('src-tauri/src/check_ins.rs').match(/const MONTHLY_LIMIT: u32 = (\d+);/)[1];
  for (const [i, file] of practiceGuides.entries()) {
    const section = practiceSection(file, i, 'checkInTitle', 'lex-check-in', 'view-check-in');
    const goalPath = ['book', 'statsButton', 'reviewGoalEdit'].map(k => labels[k][i]).join(' → ');
    assert.ok(section.includes('**' + goalPath + '**'), file);
    assert.ok(section.includes('**' + labels.checkInApply[i].replace('{date}', '2024-02-28') + '**'), file);
    for (const key of ['checkInMet', 'checkInMadeUp', 'checkInMissed', 'checkInPrev', 'checkInNext',
      'checkInLatest', 'queueRefresh']) {
      assert.ok(section.includes('**' + labels[key][i] + '**'), file + ' ' + key);
    }
    assert.match(section, /UTC[\s\S]*15[\s\S]*5–100/);
    assert.match(section, /yesterday|昨天/);
    assert.match(section, /Echo separately|回响另行|回響另外/);
    const quota = [limit + ' make-ups', '补卡 ' + limit + ' 次', '補卡 ' + limit + ' 次'];
    assert.ok(section.includes(quota[i]), file);
    assert.match(section, /without adding reviews|不增加复习次数|不增加複習次數/);
  }
});

test('wordbook practice developer notes link all three guides to registered commands and saved fields', () => {
  const labels = require('../ui/lib/messages.js');
  const path = 'docs/ARCHITECTURE.md';
  const notes = read(path).split('<a id="wordbook-practice"></a>')[1]?.split('\n### 遇见本独立导入导出')[0];
  assert.ok(notes);
  for (const [i, file] of practiceGuides.entries()) {
    assert.ok(read(file).includes('](' + path + '#wordbook-practice)'), file);
    for (const key of ['collocationTitle', 'checkInTitle']) {
      assert.ok(notes.includes('**' + labels.book[i] + ' → ' + labels[key][i] + '**'), file + ' ' + key);
    }
  }
  const main = read('src-tauri/src/main.rs');
  for (const command of ['collocation_round', 'answer_collocation', 'check_in_calendar', 'make_up_check_in']) {
    assert.ok(notes.includes('`' + command + '`'), command);
    assert.ok(main.includes('#[tauri::command]\nfn ' + command + '('), command);
    assert.ok(main.includes('\n            ' + command + ','), command);
  }
  const lexicon = read('src-tauri/src/lexicon.rs');
  for (const key of ['collocation_scores', 'check_ins']) {
    assert.ok(lexicon.includes(key + ': self.' + key + '.clone()'), key);
    assert.equal(notes.split('`' + key + '`').length - 1, 3, key);
  }
});

test('article reader and review reminder guides match the controls and limits in all three languages', () => {
  const labels = require('../ui/lib/messages.js');
  const html = read('ui/index.html');
  const limits = html.match(/<input id="reminder-threshold"[^>]+min="(\d+)" max="(\d+)"/).slice(1).join('–');
  assert.match(html, /id="planner-reminder"[^>]*data-i18n="reminderPlan"[^>]*aria-controls="reminder-panel"/);
  for (const [i, file] of practiceGuides.entries()) {
    const reader = practiceSection(file, i, 'readerTitle', 'lex-reader', 'view-reader');
    for (const key of ['readerFile', 'readerStart', 'readerAdd', 'readerFinish', 'readerClear']) {
      assert.ok(reader.includes('**' + labels[key][i] + '**'), file + ' ' + key);
    }
    for (const example of ['UTF-8', '128 KiB', '100', '220', 'Enter', 'A lantern shines. The lantern swings.']) {
      assert.ok(reader.includes(example), file + ' ' + example);
    }
    const section = read(file).split('### ' + labels.reminderPlan[i] + '\n')[1]?.split('\n### ')[0];
    const path = ['book', 'plannerTitle', 'reminderPlan'].map(k => labels[k][i]).join(' → ');
    assert.ok(section?.includes('**' + path + '**'), file);
    for (const key of ['reminderEnable', 'reminderTime', 'reminderThreshold', 'reminderQuiet',
      'reminderPreview', 'reminderSave', 'queueTitle']) {
      assert.ok(section.includes('**' + labels[key][i] + '**'), file + ' ' + key);
    }
    for (const value of [limits, '09:00', '22:00–07:00', '23:00', '14', 'UTC', 'macOS']) {
      assert.ok(section.includes(value), file + ' ' + value);
    }
  }
});

test('article reader and reminder developer notes match storage, routes and Tauri commands', () => {
  const path = 'docs/ARCHITECTURE.md';
  const notes = read(path).split('<a id="reading-and-reminders"></a>')[1]?.split('<a id="listening-and-planning"></a>')[0];
  const sections = notes.split('\n#### ').slice(1, 4);
  for (const [i, file] of practiceGuides.entries()) {
    assert.ok(read(file).includes('](' + path + '#reading-and-reminders)'), file);
    for (const value of ['glance.reader.v1', 'review-reminders.json', 'due_count_at', 'review_goal_forecast',
      'first_day', 'last_day', 'review-reminder', '#lex-reader', '#planner-reminder', 'localtime_r', 'osascript']) {
      assert.ok(sections[i].includes(value), file + ' ' + value);
    }
  }
  const main = read('src-tauri/src/main.rs');
  for (const [script, commands] of [
    ['reader', ['reading_lookup', 'add_reading_word']],
    ['review-reminder', ['review_reminder', 'save_review_reminder']],
  ]) {
    const client = read('ui/lib/' + script + '.js');
    for (const name of commands) {
      assert.ok(notes.includes('| `' + name + '` |'), name);
      assert.ok(main.includes('\n            ' + name + ','), name);
      assert.ok(client.includes("invoke('" + name + "'"), name);
    }
  }
  assert.ok(read('ui/lib/reader.js').includes('glance.reader.v1'));
  assert.ok(read('src-tauri/src/review_reminder.rs').includes('review-reminders.json'));
});

test('quiz and badge guides match all three routes, controls and native thresholds', () => {
  const labels = require('../ui/lib/messages.js');
  const html = read('ui/index.html');
  assert.match(html, /id="reader-quiz"[^>]*data-i18n="quizTitle"[^>]*aria-controls="quiz-panel"/);
  const native = read('src-tauri/src/achievements.rs');
  const levels = [...native.matchAll(/Self::\w+ => \[([0-9, ]+)\]/g)].map(m => m[1].split(', '));
  assert.equal(levels.length, 4);
  for (const [i, file] of practiceGuides.entries()) {
    const quiz = read(file).split('### ' + labels.quizTitle[i] + '\n')[1]?.split('\n### ')[0];
    const path = ['book', 'readerTitle', 'quizTitle'].map(k => labels[k][i]).join(' → ');
    assert.ok(quiz?.includes('**' + path + '**'), file);
    for (const key of ['queueTitle', 'quizTitle', 'quizRetry', 'quizReturn', 'quizResults']) {
      assert.ok(quiz.includes('**' + labels[key][i] + '**'), file + ' ' + key);
    }
    for (const value of ['Two lanterns lit the path.', '128', '220', '6']) assert.ok(quiz.includes(value), file);
    const wall = practiceSection(file, i, 'achievementTitle', 'lex-achievements', 'view-achievements');
    for (const key of ['achievementAll', 'achievementEarned', 'achievementLocked', 'readerFinish', 'queueRefresh']) {
      assert.ok(wall.includes('**' + labels[key][i] + '**'), file + ' ' + key);
    }
    for (const goals of levels) assert.ok(wall.includes(goals.join(' / ')), file + ' ' + goals);
    assert.ok(wall.includes('UTC') && wall.includes('9 / 50'), file);
  }
});

test('quiz and badge developer notes cover native commands, persistence and source flags', () => {
  const path = 'docs/ARCHITECTURE.md';
  const notes = read(path).split('<a id="quiz-and-achievements"></a>')[1].split('<a id="reading-and-reminders"></a>')[0];
  const sections = notes.split('\n#### ').slice(1, 4);
  for (const [i, file] of practiceGuides.entries()) {
    assert.ok(read(file).includes('](' + path + '#quiz-and-achievements)'), file);
    for (const field of ['#reader-quiz', '#lex-achievements', 'glance.reader.v1', 'reading_quiz', 'min(due, now)',
      'SHA-256', 'glance.achievements.pending.v1', 'achievements.json', 'fresh']) {
      assert.ok(sections[i].includes(field), file + ' ' + field);
    }
  }
  const main = read('src-tauri/src/main.rs');
  for (const [command, script] of [['reading_quiz_glosses', 'reader-quiz'], ['queue_reading_miss', 'reader'],
    ['achievement_wall', 'achievements']]) {
    assert.ok(notes.includes('| `' + command + '` |'), command);
    assert.ok(main.includes('\n            ' + command + ','), command);
    assert.ok(read('ui/lib/' + script + '.js').includes("invoke('" + command + "'"), command);
  }
});

test('writing and exam guides match the controls, examples and limits in each locale', () => {
  const labels = require('../ui/lib/messages.js');
  const html = read('ui/index.html');
  const maxLength = html.match(/<textarea id="writing-input"[^>]*maxlength="(\d+)"/)[1];
  const maxTarget = html.match(/<input id="exam-target"[^>]*max="(\d+)"/)[1];
  for (const [i, file] of practiceGuides.entries()) {
    const writing = practiceSection(file, i, 'writingTitle', 'lex-writing', 'view-writing');
    const exam = practiceSection(file, i, 'examTitle', 'lex-exam', 'view-exam');
    for (const key of ['writingToday', 'book', 'practiceNext', 'writingCheck', 'queueTitle', 'writingHistory']) {
      assert.ok(writing.includes('**' + labels[key][i] + '**'), file + ' ' + key);
    }
    for (const key of ['examDate', 'examTarget', 'examSave', 'examNew', 'examReview', 'examScheduled',
      'queueRefresh', 'showAnswer', 'good', 'again', 'queueTitle', 'reviewUndo', 'examClear', 'examConfirm']) {
      assert.ok(exam.includes('**' + labels[key][i] + '**'), file + ' ' + key);
    }
    for (const text of ['5–30', maxLength, '100', 'We ran through the park.', 'we ran through teh park']) {
      assert.ok(writing.includes(text), file + ' ' + text);
    }
    for (const text of ['UTC', '365', Number(maxTarget).toLocaleString('en-US'), 'SRS', '4 / 4 / 4', '0 / 3 / 2']) {
      assert.ok(exam.includes(text), file + ' ' + text);
    }
  }
});

test('writing and exam developer notes link each translation to persisted data and native commands', () => {
  const path = 'docs/ARCHITECTURE.md';
  const notes = read(path).split('<a id="writing-and-exams"></a>')[1].split('<a id="quiz-and-achievements"></a>')[0];
  const translations = notes.split('\n#### ').slice(1);
  assert.equal(translations.length, 3);
  for (const [i, file] of practiceGuides.entries()) {
    assert.ok(read(file).includes('](' + path + '#writing-and-exams)'), file);
    for (const text of ['#lex-writing', '#lex-exam', 'glance.writing.v1', 'exam-plan.json', 'Plan::schedule',
      'spread', 'adjustment', 'GradeMode::Practice', 'UTC', 'SRS']) {
      assert.ok(translations[i].includes(text), file + ' ' + text);
    }
  }
  const native = read('src-tauri/src/main.rs');
  for (const name of ['queue_writing_miss', 'exam_plan', 'set_exam_date', 'grade_exam', 'echo_undo_grade']) {
    const script = name === 'queue_writing_miss' ? 'writing' : 'exam-plan';
    assert.ok(notes.includes('| `' + name + '` |'), name);
    assert.ok(native.includes('\n            ' + name + ','), name);
    assert.ok(read('ui/lib/' + script + '.js').includes("invoke('" + name + "'"), name);
  }
});

test('vocabulary and confusion guides match localized controls and playable examples', () => {
  const labels = require('../ui/lib/messages.js');
  const { total, bands, daily } = require('../ui/lib/vocabulary-test.js');
  const { context, findPairs } = require('../ui/lib/confusion-pairs.js');
  const examples = ['form / from', 'adapt / adopt', 'flour / flower'];
  const pairs = examples.map(example => {
    const cards = example.split(' / ').map((word, i) => ({
      word, gloss: 'sample ' + i, stage: 0, added: 1, due: 10, reviews: 0,
    }));
    return findPairs(cards, () => 0.9)[0];
  });
  assert.deepEqual(pairs.map(p => p.kind), ['shape', 'shape', 'sound']);
  const blank = context(pairs[0].a, pairs[0].b).blank;
  const load = { goal: 15, done: 4, due: 9 };
  const example = [load.goal, load.done, load.due].join(' − ') + ' = ' + daily(0, load);
  for (const [i, file] of practiceGuides.entries()) {
    const assessment = practiceSection(file, i, 'vocabTitle', 'lex-vocab', 'view-vocab');
    const practice = practiceSection(file, i, 'confusionTitle', 'lex-confusion', 'view-confusion');
    for (const key of ['vocabStart', 'vocabKnow', 'vocabSkip', 'back', 'vocabHistory']) {
      assert.ok(assessment.includes('**' + labels[key][i] + '**'), file + ' ' + key);
    }
    for (const value of [String(total), bands.at(-1).end.toLocaleString('en-US'), '1/3', 'SRS', 'UTC', example, '50']) {
      assert.ok(assessment.includes(value), file + ' ' + value);
    }
    for (const key of ['confusionShape', 'confusionSound', 'confusionStart', 'collocationNext', 'quizRetry',
      'queueTitle', 'confusionWeak', 'quizResults', 'confusionAgain']) {
      assert.ok(practice.includes('**' + labels[key][i] + '**'), file + ' ' + key);
    }
    for (const text of [...examples, blank, '8', ['Three correct', '连续答对 3 次', '連續答對 3 次'][i]]) {
      assert.ok(practice.includes(text), file + ' ' + text);
    }
  }
});

test('context and leech guides match the three entry points, controls and limits', () => {
  const labels = require('../ui/lib/messages.js');
  const { roundLimit, levelUp } = require('../ui/lib/context-questions.js');
  const history = read('ui/lib/context-guess.js').match(/historyLimit = (\d+)/)[1];
  const rust = read('src-tauri/src/lexicon.rs') + read('src-tauri/src/leech.rs');
  const limit = name => rust.match(new RegExp('const ' + name + ': \\w+ = (\\d+);'))[1];
  for (const [i, file] of practiceGuides.entries()) {
    const guess = practiceSection(file, i, 'guessTitle', 'lex-guess', 'view-guess');
    const plan = practiceSection(file, i, 'leechTitle', 'lex-leech', 'view-leech');
    for (const [section, keys] of [[guess, ['guessAdd', 'quizResults']],
      [plan, ['leechSaveNote', 'leechRelearn', 'leechSuspend', 'leechResume', 'queueTitle',
        'wrongBookStart', 'again', 'hard', 'good', 'easy', 'stubbornBook']]]) {
      for (const key of keys) assert.ok(section.includes('**' + labels[key][i] + '**'), file + ' ' + key);
    }
    for (const value of [roundLimit, levelUp, history, 'The ____ lit our path.']) {
      assert.ok(guess.includes(String(value)), file + ' ' + value);
    }
    for (const key of ['STUBBORN_MIN_LAPSES', 'MIN_SETBACKS', 'WRONG_BOOK_CLEAR_STREAK', 'ROUND_LIMIT', 'IMPORT_NOTE_MAX']) {
      assert.match(plan, new RegExp('\\b' + limit(key) + '\\b'), file + ' ' + key);
    }
    assert.ok(plan.includes('docs/ARCHITECTURE.md#context-and-leech'), file);
  }
});

test('context and leech architecture links the local records and registered commands in each language', () => {
  const doc = read('docs/ARCHITECTURE.md').split('<a id="context-and-leech"></a>')[1].split('\n<a id=')[0];
  const sections = doc.split('\n#### ').slice(1);
  assert.equal(sections.length, 3);
  const native = read('src-tauri/src/main.rs');
  const ui = ['main', 'lib/context-guess', 'lib/leech-plan'].map(file => read('ui/' + file + '.js')).join('\n');
  const commands = ['lexicon_list', 'queue_writing_miss', 'leech_plan', 'leech_edit', 'leech_round', 'leech_review_grade'];
  for (const name of commands) {
    assert.ok(ui.includes("'" + name + "'"), name);
    assert.match(native, new RegExp('fn ' + name + '\\('));
    assert.match(native, new RegExp('^\\s*' + name + ',$', 'm'));
  }
  for (const section of sections) {
    for (const term of [...commands, 'glance.context-guess.v1', 'Entry.note', 'leech_suspended',
      'interval_setbacks >= 2', 'lapses >= 3', 'last_forgot > 0', 'Lexicon::rate_entry']) {
      assert.ok(section.includes(term), term);
    }
  }
});

test('article and calibration guides match the three locales, calculated example and schedule limits', () => {
  const labels = require('../ui/lib/messages.js');
  const { analyze, metrics, historyLimit } = require('../ui/lib/article-analysis.js');
  const text = 'Trees glow. Lantern glows. Lantern.';
  const result = analyze(text, [{ word: 'tree', stage: 8 }, { word: 'glow', stage: 1 }]);
  const { density, coverage, mastery } = metrics(result.stats);
  assert.deepEqual(result.rows.map(r => [r.word, r.hits]), [['lantern', 2]]);
  const rust = read('src-tauri/src/calibration.rs');
  const value = key => Number(rust.match(new RegExp('const ' + key + ': \\w+ = (\\d+);'))[1]);
  const factor = percent => (percent / 100).toFixed(2) + '×';
  const rate = 18 / 20 * 100;
  const suggested = factor(100 + 2 * (rate - value('TARGET')));
  for (const [i, file] of practiceGuides.entries()) {
    const article = practiceSection(file, i, 'articleTitle', 'lex-article', 'view-article');
    const doc = read(file);
    const curve = doc.split('### ' + labels.calibrationTitle[i] + '\n')[1]?.split('\n### ')[0];
    const path = [labels.book[i], labels.statsButton[i], labels.calibrationTitle[i]].join(' → ');
    assert.ok(curve?.includes('**' + path + '**'), file + ' ' + path);
    for (const [section, keys] of [[article, ['articleAnalyze', 'articleAdd']],
      [curve, ['calibrationOpen', 'calibrationApply', 'calibrationReset', 'again', 'good', 'easy']]]) {
      for (const key of keys) assert.ok(section.includes('**' + labels[key][i] + '**'), file + ' ' + key);
    }
    for (const item of [text, density + '%', coverage + '%', mastery + '%', '128 KiB', historyLimit, 220]) {
      assert.ok(article.includes(String(item)), file + ' ' + item);
    }
    for (const item of ['18/20', rate + '%', suggested, value('TARGET') + '%', value('MIN_SAMPLES'),
      value('BAND_MIN'), factor(value('MIN')) + '–' + factor(value('MAX')), 'UTC', value('DAYS'), '1–365']) {
      assert.ok(curve.includes(String(item)), file + ' ' + item);
    }
    assert.ok(doc.includes('docs/ARCHITECTURE.md#article-and-calibration'), file);
  }
});

test('article and calibration architecture covers storage, evidence and native commands in all three languages', () => {
  const section = read('docs/ARCHITECTURE.md').split('<a id="article-and-calibration"></a>')[1].split('\n<a id=')[0];
  const parts = section.split('\n#### ').slice(1);
  assert.equal(parts.length, 3);
  for (const part of parts) {
    for (const item of ['glance.article-preview.v1', 'GlanceArticle.create', 'Entry.last_reviewed',
      'ReviewEvent.elapsed_secs', 'interval_percent', 'projected_load', '18/20', '1.10×',
      'clamp(100 + 2 × (rate − 85), 80, 120)', '1–2', '3–6', '7–13', '14–29', '30+']) {
      assert.ok(part.includes(item), item);
    }
  }
  const main = read('src-tauri/src/main.rs');
  for (const [file, commands] of [['article-preview', ['lexicon_list', 'reading_lookup', 'add_reading_word']],
    ['calibration', ['review_calibration', 'set_review_calibration']]]) {
    const script = read('ui/lib/' + file + '.js');
    for (const name of commands) {
      assert.ok(section.includes('`' + name + '`'), name);
      assert.ok(script.includes("invoke('" + name + "'"), name);
      assert.match(main, new RegExp('fn ' + name + '\\('));
      assert.match(main, new RegExp('^\\s*' + name + ',$', 'm'));
    }
  }
});

test('vocabulary and confusion architecture links match the model, local storage and native commands', () => {
  const { bands, daily } = require('../ui/lib/vocabulary-test.js');
  const path = 'docs/ARCHITECTURE.md';
  const notes = read(path).split('<a id="vocabulary-and-confusion"></a>')[1].split('<a id="writing-and-exams"></a>')[0];
  const sections = notes.split('\n#### ').slice(1);
  assert.equal(sections.length, 3);
  const caps = bands.map((_, i) => daily(i, { goal: 100, done: 0, due: 0 })).join(' / ');
  const native = read('src-tauri/src/main.rs');
  for (const [command, script, key] of [['review_goal_forecast', 'vocabulary', 'glance.vocabulary.v1'],
    ['queue_confusion_miss', 'confusion', 'glance.confusion.v1']]) {
    const source = read('ui/lib/' + script + '.js');
    assert.ok(notes.includes('| `' + command + '` |'), command);
    assert.ok(native.includes('\n            ' + command + ','), command);
    assert.ok(source.includes("invoke('" + command + "'"), command);
    assert.ok(source.includes("'" + key + "'"), key);
    for (const [i, file] of practiceGuides.entries()) {
      assert.ok(read(file).includes('](' + path + '#vocabulary-and-confusion)'), file);
      for (const value of ['#lex-vocab', '#lex-confusion', key, caps, 'UTC', 'min(due, now)',
        'max(0, (4 × hits − checked) / (3 × seen))', ...bands.map(b => b.end.toLocaleString('en-US'))]) {
        assert.ok(sections[i].includes(value), file + ' ' + value);
      }
    }
  }
});
