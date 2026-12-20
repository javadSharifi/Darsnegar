import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildImportantHighlightGroups,
  formatImportantHighlightsForClipboard,
  getLessonImportantCount,
  resolveHighlightKind,
} from './highlights';
import { parseImportedLessonJson, parseLessonContent } from './studyEngine';
import type { Lesson, TextHighlight } from '../types/learning';

function makeLesson(highlights: TextHighlight[] = []): Lesson {
  return {
    id: 'lesson-1',
    title: 'روانشناسی رشد',
    category: 'روانشناسی',
    level: 'mid',
    summary: 'خلاصه درس',
    keyPoints: [],
    content: '## دلبستگی ایمن\nکودک در حضور مراقب احساس امنیت می‌کند.\n\n## تنظیم هیجان\nکودک به تدریج مدیریت هیجان را می‌آموزد.',
    highlights,
    questions: [],
    createdAt: 1000,
    updatedAt: 1000,
  };
}

test('resolveHighlightKind infers heading from markdown heading block when kind is omitted', () => {
  const blocks = parseLessonContent('## تیتر اول\nپاراگراف اول');
  const map = { lesson: blocks };

  assert.equal(
    resolveHighlightKind({ scopeKey: 'lesson', blockIndex: 0, itemIndex: undefined }, map),
    'heading'
  );
  assert.equal(
    resolveHighlightKind({ scopeKey: 'lesson', blockIndex: 1, itemIndex: undefined }, map),
    'text'
  );
});

test('resolveHighlightKind respects explicit kind override over source block type', () => {
  const blocks = parseLessonContent('## تیتر اول\nپاراگراف اول');
  const map = { lesson: blocks };

  assert.equal(
    resolveHighlightKind(
      { scopeKey: 'lesson', blockIndex: 1, itemIndex: undefined, kind: 'heading' },
      map
    ),
    'heading'
  );
  assert.equal(
    resolveHighlightKind(
      { scopeKey: 'lesson', blockIndex: 0, itemIndex: undefined, kind: 'text' },
      map
    ),
    'text'
  );
});

test('buildImportantHighlightGroups orders highlights by reading order and nests text under preceding heading', () => {
  const lesson = makeLesson([
    {
      id: 'h-body-2',
      scopeKey: 'lesson',
      blockIndex: 3,
      startOffset: 0,
      endOffset: 24,
      text: 'کودک به تدریج مدیریت هیجان',
      color: 'green',
      kind: 'text',
      createdAt: 10,
    },
    {
      id: 'h-head-1',
      scopeKey: 'lesson',
      blockIndex: 0,
      startOffset: 0,
      endOffset: 12,
      text: 'دلبستگی ایمن',
      color: 'blue',
      createdAt: 30,
    },
    {
      id: 'h-body-1',
      scopeKey: 'lesson',
      blockIndex: 1,
      startOffset: 0,
      endOffset: 18,
      text: 'احساس امنیت می‌کند',
      color: 'yellow',
      createdAt: 20,
    },
    {
      id: 'h-head-2',
      scopeKey: 'lesson',
      blockIndex: 2,
      startOffset: 0,
      endOffset: 11,
      text: 'تنظیم هیجان',
      color: 'pink',
      kind: 'heading',
      createdAt: 40,
    },
  ]);

  const result = buildImportantHighlightGroups({ lesson });

  assert.equal(result.counts.total, 4);
  assert.equal(result.counts.headings, 2);
  assert.equal(result.counts.texts, 2);
  assert.equal(result.counts.byColor.blue, 1);
  assert.equal(result.counts.byColor.yellow, 1);
  assert.equal(result.counts.byColor.pink, 1);
  assert.equal(result.counts.byColor.green, 1);

  assert.equal(result.groups.length, 2);
  assert.equal(result.groups[0].heading?.id, 'h-head-1');
  assert.deepEqual(
    result.groups[0].items.map((i) => i.id),
    ['h-body-1']
  );
  assert.equal(result.groups[1].heading?.id, 'h-head-2');
  assert.deepEqual(
    result.groups[1].items.map((i) => i.id),
    ['h-body-2']
  );
});

test('buildImportantHighlightGroups keeps chapter and note scoping and supports filters', () => {
  const lesson: Lesson = {
    id: 'lesson-multi',
    title: 'زیست‌شناسی',
    category: 'علوم',
    level: 'mid',
    summary: 'خلاصه',
    keyPoints: [],
    content: '',
    chapters: [
      { id: 'ch-1', title: 'فصل اول', summary: '', content: '## سلول\nواحد پایه حیات', questions: [] },
      { id: 'ch-2', title: 'فصل دوم', summary: '', content: '## بافت\nمجموعه سلول‌ها', questions: [] },
    ],
    classNotes: [
      {
        id: 'n-1',
        title: 'نکته استاد',
        chapterId: 'ch-1',
        chapterTitle: 'فصل اول',
        content: 'تعریف مهم امتحانی',
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    highlights: [
      {
        id: 'h-c1',
        scopeKey: 'chapter:ch-1',
        blockIndex: 0,
        startOffset: 0,
        endOffset: 4,
        text: 'سلول',
        color: 'blue',
        kind: 'heading',
        createdAt: 1,
      },
      {
        id: 'h-c2',
        scopeKey: 'chapter:ch-2',
        blockIndex: 1,
        startOffset: 0,
        endOffset: 10,
        text: 'مجموعه سلول‌ها',
        color: 'yellow',
        kind: 'text',
        createdAt: 2,
      },
      {
        id: 'h-n1',
        scopeKey: 'note:n-1',
        blockIndex: 0,
        startOffset: 0,
        endOffset: 17,
        text: 'تعریف مهم امتحانی',
        color: 'pink',
        kind: 'text',
        createdAt: 3,
      },
    ],
    questions: [],
    createdAt: 1,
    updatedAt: 1,
  };

  assert.equal(getLessonImportantCount(lesson, 'all'), 3);
  assert.equal(getLessonImportantCount(lesson, 'ch-1'), 2);
  assert.equal(getLessonImportantCount(lesson, 'ch-2'), 1);

  const ch1All = buildImportantHighlightGroups({ lesson, chapterId: 'ch-1' });
  assert.equal(ch1All.counts.total, 2);
  assert.equal(ch1All.groups.length, 2); // chapter scope and note scope are separated
  assert.equal(ch1All.groups[0].heading?.id, 'h-c1');
  assert.equal(ch1All.groups[1].sourceLabel, 'جزوه: نکته استاد');

  const onlyHeadings = buildImportantHighlightGroups({ lesson, kindFilter: 'heading' });
  assert.deepEqual(
    onlyHeadings.flat.map((h) => h.id),
    ['h-c1']
  );

  const onlyYellow = buildImportantHighlightGroups({ lesson, colorFilter: 'yellow' });
  assert.deepEqual(
    onlyYellow.flat.map((h) => h.id),
    ['h-c2']
  );
});

test('buildImportantHighlightGroups groups leading text without heading in an open group and formats clipboard', () => {
  const lesson = makeLesson([
    {
      id: 'h-open',
      scopeKey: 'lesson',
      blockIndex: 1,
      startOffset: 0,
      endOffset: 11,
      text: 'احساس امنیت',
      color: 'yellow',
      kind: 'text',
      createdAt: 1,
    },
    {
      id: 'h-head',
      scopeKey: 'lesson',
      blockIndex: 2,
      startOffset: 0,
      endOffset: 11,
      text: 'تنظیم هیجان',
      color: 'blue',
      kind: 'heading',
      createdAt: 2,
    },
    {
      id: 'h-under',
      scopeKey: 'lesson',
      blockIndex: 3,
      startOffset: 0,
      endOffset: 12,
      text: 'مدیریت هیجان',
      color: 'green',
      kind: 'text',
      createdAt: 3,
    },
  ]);

  const { groups } = buildImportantHighlightGroups({ lesson });
  assert.equal(groups.length, 2);
  assert.equal(groups[0].heading, null);
  assert.equal(groups[0].items[0].sectionTitle, 'دلبستگی ایمن');
  assert.equal(groups[1].heading?.text, 'تنظیم هیجان');
  assert.equal(groups[1].items[0].text, 'مدیریت هیجان');

  const md = formatImportantHighlightsForClipboard(lesson, groups);
  assert.match(md, /# چیزهای مهم: روانشناسی رشد/);
  assert.match(md, /- احساس امنیت/);
  assert.match(md, /## تنظیم هیجان/);
  assert.match(md, /- مدیریت هیجان/);
});

test('parseImportedLessonJson preserves valid highlight kind field', () => {
  const raw = JSON.stringify({
    title: 'درس تست',
    content: '## تیتر\nمتن نمونه',
    highlights: [
      {
        id: 'hl-1',
        scopeKey: 'lesson',
        blockIndex: 0,
        startOffset: 0,
        endOffset: 4,
        text: 'تیتر',
        color: 'blue',
        kind: 'heading',
      },
      {
        id: 'hl-2',
        scopeKey: 'lesson',
        blockIndex: 1,
        startOffset: 0,
        endOffset: 3,
        text: 'متن',
        color: 'yellow',
        kind: 'invalid',
      },
    ],
  });

  const parsed = parseImportedLessonJson(raw);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.lessons[0].highlights?.[0].kind, 'heading');
  assert.equal(parsed.lessons[0].highlights?.[1].kind, undefined);
});
