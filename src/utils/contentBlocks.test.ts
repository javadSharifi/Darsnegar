import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyLessonScopedContentUpdate,
  getBlockLineRange,
  reconcileHighlightsAfterEdit,
  removeSelectedDraftsFromContent,
  removeVisibleRangeFromRaw,
  replaceLines,
} from './contentBlocks';
import { parseLessonContent } from './studyEngine';
import type { Lesson, TextHighlight } from '../types/learning';

test('parseLessonContent populates accurate startLine and endLine ranges', () => {
  const md = [
    '## تیتر اول',
    'پاراگراف اول',
    'ادامه پاراگراف اول',
    '',
    '> نقل قول خط ۱',
    '> نقل قول خط ۲',
    '',
    '- مورد اول',
    '- مورد دوم',
    '',
    '```ts',
    'const x = 1;',
    '```',
  ].join('\n');

  const blocks = parseLessonContent(md);
  assert.equal(blocks.length, 5);
  assert.deepEqual(
    blocks.map((b) => [b.type, b.startLine, b.endLine]),
    [
      ['heading', 0, 0],
      ['paragraph', 1, 2],
      ['blockquote', 4, 5],
      ['list', 7, 8],
      ['code', 10, 12],
    ]
  );
});

test('getBlockLineRange and replaceLines edit and delete blocks cleanly', () => {
  const md = 'مقدمه\n\n>اعتمادبه‌نفس قبل از ضبط نمی‌آید.\n\nانرژی اجرا باید بالا باشد.';
  const range = getBlockLineRange(md, 1, 1);
  assert.ok(range);
  assert.equal(range.rawText, '>اعتمادبه‌نفس قبل از ضبط نمی‌آید.');

  const edited = replaceLines(md, range.startLine, range.endLine, '> اعتمادبه‌نفس با تکرار می‌آید.');
  assert.equal(
    edited,
    'مقدمه\n\n> اعتمادبه‌نفس با تکرار می‌آید.\n\nانرژی اجرا باید بالا باشد.'
  );

  const deleted = replaceLines(md, range.startLine, range.endLine, '');
  assert.equal(deleted, 'مقدمه\n\nانرژی اجرا باید بالا باشد.');
});

test('removeVisibleRangeFromRaw preserves bold and link markdown syntax on partial deletion', () => {
  assert.equal(
    removeVisibleRangeFromRaw('این یک **جمله مهم** است.', 7, 12),
    'این یک **مهم** است.'
  );
  assert.equal(
    removeVisibleRangeFromRaw('برای بیشتر [اینجا](https://example.com) کلیک کنید.', 11, 16),
    'برای بیشتر کلیک کنید.'
  );
});

test('removeSelectedDraftsFromContent deletes whole paragraph, partial text, and single list items', () => {
  const md = 'پاراگراف اول.\n\n>اعتمادبه‌نفس قبل از ضبط نمی‌آید.\n\n- نکته اول\n- نکته دوم';

  // Full paragraph removal (including literal leading > without space)
  const fullDel = removeSelectedDraftsFromContent(md, [
    {
      blockIndex: 1,
      startOffset: 0,
      endOffset: '>اعتمادبه‌نفس قبل از ضبط نمی‌آید.'.length,
      text: '>اعتمادبه‌نفس قبل از ضبط نمی‌آید.',
    },
  ]);
  assert.equal(fullDel.changed, true);
  assert.equal(fullDel.nextContent, 'پاراگراف اول.\n\n- نکته اول\n- نکته دوم');

  // Single list item removal keeps remaining item
  const itemDel = removeSelectedDraftsFromContent(md, [
    {
      blockIndex: 2,
      itemIndex: 0,
      startOffset: 0,
      endOffset: 'نکته اول'.length,
      text: 'نکته اول',
    },
  ]);
  assert.equal(itemDel.changed, true);
  assert.equal(itemDel.nextContent.includes('- نکته اول'), false);
  assert.equal(itemDel.nextContent.includes('- نکته دوم'), true);

  // Partial phrase removal inside paragraph
  const partialDel = removeSelectedDraftsFromContent('سلام دنیای زیبا و آرام', [
    {
      blockIndex: 0,
      startOffset: 5,
      endOffset: 10,
      text: 'دنیای',
    },
  ]);
  assert.equal(partialDel.changed, true);
  assert.equal(partialDel.nextContent, 'سلام زیبا و آرام');
});

test('reconcileHighlightsAfterEdit shifts later blocks and prunes removed highlights', () => {
  const oldContent = 'بند اول\n\nبند دوم مهم\n\nبند سوم عالی';
  const nextContent = 'بند اول\n\nبند سوم عالی';
  const highlights: TextHighlight[] = [
    {
      id: 'h0',
      scopeKey: 'lesson',
      blockIndex: 0,
      startOffset: 0,
      endOffset: 3,
      text: 'بند',
      color: 'yellow',
      createdAt: 1,
    },
    {
      id: 'h1',
      scopeKey: 'lesson',
      blockIndex: 1,
      startOffset: 8,
      endOffset: 11,
      text: 'مهم',
      color: 'pink',
      createdAt: 2,
    },
    {
      id: 'h2',
      scopeKey: 'lesson',
      blockIndex: 2,
      startOffset: 8,
      endOffset: 12,
      text: 'عالی',
      color: 'green',
      createdAt: 3,
    },
  ];

  const result = reconcileHighlightsAfterEdit(
    highlights,
    'lesson',
    oldContent,
    nextContent,
    1,
    1
  );
  assert.ok(result);
  assert.deepEqual(
    result.map((h) => [h.id, h.blockIndex]),
    [
      ['h0', 0],
      ['h2', 1],
    ]
  );
});

test('applyLessonScopedContentUpdate keeps single-chapter, multi-chapter, and notes in sync', () => {
  const multiLesson: Lesson = {
    id: 'l1',
    title: 'درس تستی',
    category: 'عمومی',
    level: 'mid',
    summary: '',
    keyPoints: [],
    content: '## فصل ۱\nمتن قدیم ۱\n\n## فصل ۲\nمتن قدیم ۲',
    chapters: [
      { id: 'c1', title: 'فصل ۱', summary: '', content: 'متن قدیم ۱', questions: [] },
      { id: 'c2', title: 'فصل ۲', summary: '', content: 'متن قدیم ۲', questions: [] },
    ],
    classNotes: [
      { id: 'n1', title: 'جزوه ۱', content: 'نکته قدیم', createdAt: 1, updatedAt: 1 },
    ],
    questions: [],
    createdAt: 1,
    updatedAt: 1,
  };

  const viaChapter = applyLessonScopedContentUpdate(
    multiLesson,
    'chapter:c1',
    'متن جدید ۱',
    undefined,
    200
  );
  assert.equal(viaChapter.chapters?.[0].content, 'متن جدید ۱');
  assert.equal(viaChapter.content, '## فصل ۱\nمتن جدید ۱\n\n## فصل ۲\nمتن قدیم ۲');

  const viaAll = applyLessonScopedContentUpdate(
    multiLesson,
    'lesson',
    '## فصل ۱\nمتن ویرایش‌شده ۱\n\n## فصل ۲\nمتن قدیم ۲',
    undefined,
    300
  );
  assert.equal(viaAll.chapters?.[0].content, 'متن ویرایش‌شده ۱');
  assert.equal(viaAll.chapters?.[1].content, 'متن قدیم ۲');

  const viaNote = applyLessonScopedContentUpdate(
    multiLesson,
    'note:n1',
    'نکته جدید',
    undefined,
    400
  );
  assert.equal(viaNote.classNotes?.[0].content, 'نکته جدید');
});
