import type {
  AppSettings,
  BackupPayload,
  ClassNote,
  DifficultyLevel,
  ExamAttempt,
  GamificationStats,
  HighlightColor,
  Lesson,
  LessonChapter,
  LessonQuestion,
  QuestionType,
  TextHighlight,
  UserQuestionProgress,
} from '../types/learning';

export const MAX_IMPORT_JSON_BYTES = 4 * 1024 * 1024; // 4 MB hard cap for JSON import
export const WARN_IMPORT_JSON_BYTES = Math.round(1.5 * 1024 * 1024); // 1.5 MB warning (localStorage ~5 MB total)
export const MAX_BASE64_IMAGE_BYTES = 1 * 1024 * 1024; // 1 MB encoded (~750 KB raw) per base64 image
export const WARN_BASE64_IMAGE_BYTES = 250 * 1024; // 250 KB warning per base64 image
export const CLOUD_D1_LESSON_WARN_BYTES = 900 * 1024; // 900 KB warning (Cloudflare D1 row cap is ~1 MB)

const SAFE_DATA_IMAGE_REGEX =
  /^data:image\/(png|jpeg|jpg|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/i;

export function getUtf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return unescape(encodeURIComponent(text)).length;
}

export function formatBytesPersian(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${toPersianDigits((bytes / (1024 * 1024)).toFixed(2))} مگابایت`;
  }
  return `${toPersianDigits(Math.max(1, Math.round(bytes / 1024)))} کیلوبایت`;
}

export function sanitizeExternalUrl(raw: string): string | null {
  let candidate = raw.trim();
  if (!candidate) return null;
  if (candidate.startsWith('<') && candidate.endsWith('>')) {
    candidate = candidate.slice(1, -1).trim();
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

export function sanitizeImageSrc(raw: string): string | null {
  let candidate = raw.trim();
  if (!candidate) return null;
  if (candidate.startsWith('<') && candidate.endsWith('>')) {
    candidate = candidate.slice(1, -1).trim();
  }
  if (/^data:/i.test(candidate)) {
    const compact = candidate.replace(/\s+/g, '');
    return SAFE_DATA_IMAGE_REGEX.test(compact) ? compact : null;
  }
  return sanitizeExternalUrl(candidate);
}

export function getQuestionType(
  question: Pick<LessonQuestion, 'questionType' | 'options'>
): QuestionType {
  if (question.questionType === 'descriptive') return 'descriptive';
  if (question.questionType === 'mcq') return 'mcq';
  return (question.options?.length ?? 0) === 0 ? 'descriptive' : 'mcq';
}

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'] as const;

export const PERSIAN_OPTION_LETTERS = ['الف', 'ب', 'ج', 'د'] as const;

export function getOptionLetter(index: number): string {
  return PERSIAN_OPTION_LETTERS[index] ?? toPersianDigits(index + 1);
}

export function toPersianDigits(value: number | string): string {
  return String(value).replace(/\d/g, (digit) => PERSIAN_DIGITS[Number(digit)] ?? digit);
}

export function getLevelLabel(level: DifficultyLevel): string {
  switch (level) {
    case 'junior':
      return 'مقدماتی';
    case 'mid':
      return 'متوسط';
    case 'senior':
      return 'پیشرفته';
  }
}

export function getLocalDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function updateGamificationOnActivity(
  current: GamificationStats,
  xpDelta: number,
  todayKey: string = getLocalDateKey(),
  completedExam: boolean = false
): GamificationStats {
  let nextStreak = current.streak;

  if (!current.lastActiveDate) {
    nextStreak = 1;
  } else if (current.lastActiveDate !== todayKey) {
    const prev = new Date(`${current.lastActiveDate}T00:00:00`);
    const today = new Date(`${todayKey}T00:00:00`);
    const diffDays = Math.round((today.getTime() - prev.getTime()) / (1000 * 60 * 60 * 24));
    nextStreak = diffDays === 1 ? current.streak + 1 : 1;
  }

  return {
    xp: Math.max(0, current.xp + xpDelta),
    streak: Math.max(1, nextStreak),
    lastActiveDate: todayKey,
    examsCompleted: current.examsCompleted + (completedExam ? 1 : 0),
  };
}

export function buildFlashcardQueue(
  questions: LessonQuestion[],
  progress: Record<string, UserQuestionProgress>,
  levelFilter: DifficultyLevel | 'all' = 'all'
): LessonQuestion[] {
  const filtered =
    levelFilter === 'all' ? questions : questions.filter((q) => q.level === levelFilter);

  const priorityRank = (id: string): number => {
    const state = progress[id]?.state ?? 'unseen';
    switch (state) {
      case 'want_to_learn':
        return 0;
      case 'unseen':
        return 1;
      case 'skip':
        return 2;
      case 'know':
        return 3;
    }
  };

  return [...filtered].sort((a, b) => priorityRank(a.id) - priorityRank(b.id));
}

export interface ExamEvaluation {
  totalQuestions: number;
  correctCount: number;
  wrongCount: number;
  unansweredCount: number;
  wrongQuestionIds: string[];
  scorePercent: number;
  passed: boolean;
  xpEarned: number;
}

export function evaluateExam(
  questions: LessonQuestion[],
  selectedAnswers: Record<string, number>,
  descriptiveSelfGrades?: Record<string, boolean>
): ExamEvaluation {
  const totalQuestions = questions.length;
  if (totalQuestions === 0) {
    return {
      totalQuestions: 0,
      correctCount: 0,
      wrongCount: 0,
      unansweredCount: 0,
      wrongQuestionIds: [],
      scorePercent: 0,
      passed: false,
      xpEarned: 0,
    };
  }

  let correctCount = 0;
  let unansweredCount = 0;
  const wrongQuestionIds: string[] = [];

  for (const question of questions) {
    if (getQuestionType(question) === 'descriptive') {
      const selfGrade = descriptiveSelfGrades?.[question.id];
      if (selfGrade === undefined) {
        unansweredCount += 1;
        wrongQuestionIds.push(question.id);
      } else if (selfGrade === true) {
        correctCount += 1;
      } else {
        wrongQuestionIds.push(question.id);
      }
      continue;
    }

    const chosen = selectedAnswers[question.id];
    if (chosen === undefined || chosen === null || chosen < 0) {
      unansweredCount += 1;
      wrongQuestionIds.push(question.id);
    } else if (chosen === question.correctOptionIndex) {
      correctCount += 1;
    } else {
      wrongQuestionIds.push(question.id);
    }
  }

  const wrongCount = totalQuestions - correctCount;
  const scorePercent = Math.round((correctCount / totalQuestions) * 100);
  const passed = scorePercent >= 60;
  const xpEarned = correctCount * 15 + (passed ? 20 : 5);

  return {
    totalQuestions,
    correctCount,
    wrongCount,
    unansweredCount,
    wrongQuestionIds,
    scorePercent,
    passed,
    xpEarned,
  };
}

export interface SearchMatch {
  type: 'lesson' | 'question';
  lessonId: string;
  lessonTitle: string;
  category: string;
  questionId?: string;
  title: string;
  snippet: string;
  level: DifficultyLevel;
}

export function searchLessonsAndQuestions(
  lessons: Lesson[],
  rawQuery: string,
  categoryFilter: string = 'all'
): SearchMatch[] {
  const query = rawQuery.trim().toLowerCase();
  const results: SearchMatch[] = [];

  for (const lesson of lessons) {
    if (categoryFilter !== 'all' && lesson.category !== categoryFilter) {
      continue;
    }

    const lessonMatches =
      query === '' ||
      lesson.title.toLowerCase().includes(query) ||
      lesson.category.toLowerCase().includes(query) ||
      (lesson.courseOverview?.toLowerCase().includes(query) ?? false) ||
      (lesson.source?.toLowerCase().includes(query) ?? false) ||
      (lesson.tags ?? []).some((tag) => tag.toLowerCase().includes(query)) ||
      lesson.summary.toLowerCase().includes(query) ||
      lesson.content.toLowerCase().includes(query) ||
      lesson.keyPoints.some((point) => point.toLowerCase().includes(query)) ||
      (lesson.chapters ?? []).some(
        (ch) =>
          ch.title.toLowerCase().includes(query) ||
          ch.summary.toLowerCase().includes(query) ||
          ch.content.toLowerCase().includes(query) ||
          (ch.keyPoints ?? []).some((p) => p.toLowerCase().includes(query))
      ) ||
      (lesson.classNotes ?? []).some(
        (note) =>
          note.title.toLowerCase().includes(query) ||
          note.content.toLowerCase().includes(query)
      );

    if (lessonMatches) {
      results.push({
        type: 'lesson',
        lessonId: lesson.id,
        lessonTitle: lesson.title,
        category: lesson.category,
        title: lesson.title,
        snippet: lesson.summary,
        level: lesson.level,
      });
    }

    for (const q of lesson.questions) {
      const qMatches =
        query !== '' &&
        (q.question.toLowerCase().includes(query) ||
          q.answer.toLowerCase().includes(query) ||
          (q.codeSnippet?.toLowerCase().includes(query) ?? false));

      if (qMatches) {
        results.push({
          type: 'question',
          lessonId: lesson.id,
          lessonTitle: lesson.title,
          category: lesson.category,
          questionId: q.id,
          title: q.question,
          snippet: q.answer,
          level: q.level,
        });
      }
    }
  }

  return results;
}

export function getLessonMasteryStats(
  lesson: Lesson,
  progress: Record<string, UserQuestionProgress>
): { total: number; known: number; learning: number; percent: number } {
  const total = lesson.questions.length;
  if (total === 0) {
    return { total: 0, known: 0, learning: 0, percent: 0 };
  }

  let known = 0;
  let learning = 0;
  for (const q of lesson.questions) {
    const state = progress[q.id]?.state;
    if (state === 'know') known += 1;
    else if (state === 'want_to_learn') learning += 1;
  }

  return {
    total,
    known,
    learning,
    percent: Math.round((known / total) * 100),
  };
}

export function formatDurationPersian(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  const padded = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return toPersianDigits(padded);
}

export interface ContentBlock {
  type: 'heading' | 'paragraph' | 'code' | 'list' | 'blockquote' | 'image' | 'table';
  text?: string;
  language?: string;
  items?: string[];
  src?: string;
  alt?: string;
  headers?: string[];
  rows?: string[][];
  startLine?: number;
  endLine?: number;
}

export interface InlineSegment {
  visible: string;
  bold: boolean;
  href?: string;
  start: number;
  end: number;
}

function parseImageLine(trimmed: string): { alt: string; src: string } | null {
  const match = trimmed.match(/^!\[([^\]]*)\]\((.+)\)$/);
  if (!match) return null;
  const alt = match[1].trim();
  let rawTarget = match[2].trim();
  // Strip optional markdown title at the end: ![alt](url "title") or ![alt](url 'title')
  const titleMatch = rawTarget.match(/^(\S+)\s+["'][^"']*["']$/);
  if (titleMatch) {
    rawTarget = titleMatch[1];
  }
  const safeSrc = sanitizeImageSrc(rawTarget);
  if (!safeSrc) return null;
  return { alt, src: safeSrc };
}

function splitMarkdownTableRow(rawLine: string): string[] {
  const trimmed = rawLine.trim();
  const cells: string[] = [];
  let current = '';
  let escaped = false;

  for (let idx = 0; idx < trimmed.length; idx++) {
    const ch = trimmed[idx];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\' && idx + 1 < trimmed.length && trimmed[idx + 1] === '|') {
      escaped = true;
      continue;
    }
    if (ch === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());

  if (trimmed.startsWith('|') && cells.length > 0 && cells[0] === '') {
    cells.shift();
  }
  if (
    trimmed.endsWith('|') &&
    !trimmed.endsWith('\\|') &&
    cells.length > 0 &&
    cells[cells.length - 1] === ''
  ) {
    cells.pop();
  }
  return cells;
}

function isTableSeparatorLine(rawLine: string): boolean {
  const trimmed = rawLine.trim();
  if (!trimmed.includes('|') || !trimmed.includes('-')) return false;
  const cells = splitMarkdownTableRow(trimmed);
  if (cells.length === 0) return false;
  if (cells.length === 1 && !(trimmed.startsWith('|') && trimmed.endsWith('|'))) {
    return false;
  }
  return cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function isTableStart(lines: string[], idx: number): boolean {
  if (idx + 1 >= lines.length) return false;
  const headerLine = lines[idx].trim();
  const sepLine = lines[idx + 1].trim();
  if (!headerLine.includes('|')) return false;
  if (!isTableSeparatorLine(sepLine)) return false;
  const headerCells = splitMarkdownTableRow(headerLine);
  const sepCells = splitMarkdownTableRow(sepLine);
  return headerCells.length > 0 && headerCells.length === sepCells.length;
}

function isBlockBoundaryLine(lines: string[], idx: number): boolean {
  const trimmed = lines[idx]?.trim() ?? '';
  if (!trimmed) return true;
  if (trimmed.startsWith('```')) return true;
  if (trimmed.startsWith('# ') || trimmed.startsWith('## ') || trimmed.startsWith('### ')) {
    return true;
  }
  if (trimmed.startsWith('> ')) return true;
  if (trimmed.startsWith('- ') || trimmed.startsWith('* ') || trimmed.startsWith('• ')) {
    return true;
  }
  if (parseImageLine(trimmed) !== null) return true;
  if (isTableStart(lines, idx)) return true;
  return false;
}

export function parseInlineSegments(text: string): {
  segments: InlineSegment[];
  visibleText: string;
} {
  const segments: InlineSegment[] = [];
  let cursor = 0;
  let visibleText = '';
  let i = 0;

  const pushPlain = (chunk: string) => {
    if (!chunk) return;
    const prev = segments[segments.length - 1];
    if (prev && !prev.bold && !prev.href) {
      prev.visible += chunk;
      prev.end += chunk.length;
    } else {
      const start = cursor;
      const end = cursor + chunk.length;
      segments.push({ visible: chunk, bold: false, start, end });
    }
    cursor += chunk.length;
    visibleText += chunk;
  };

  const pushStyled = (chunk: string, bold: boolean, href?: string) => {
    if (!chunk) return;
    const start = cursor;
    const end = cursor + chunk.length;
    segments.push({ visible: chunk, bold, href, start, end });
    cursor = end;
    visibleText += chunk;
  };

  const matchLinkAt = (
    source: string,
    pos: number
  ): { label: string; url: string; nextPos: number } | null => {
    if (source[pos] !== '[') return null;
    // Do not treat image syntax ![alt](src) as a clickable link
    if (pos > 0 && source[pos - 1] === '!') return null;
    const closeBracket = source.indexOf(']', pos + 1);
    if (closeBracket === -1 || source[closeBracket + 1] !== '(') return null;
    const label = source.slice(pos + 1, closeBracket);
    if (!label.trim()) return null;

    // Scan URL supporting balanced single-level parentheses (e.g. Wikipedia URLs)
    let p = closeBracket + 2;
    let depth = 1;
    while (p < source.length && depth > 0) {
      const c = source[p];
      if (c === '(') depth += 1;
      else if (c === ')') depth -= 1;
      if (depth > 0) p += 1;
    }
    if (depth !== 0) return null;

    const rawUrl = source.slice(closeBracket + 2, p).trim();
    if (!rawUrl) return null;
    return { label, url: rawUrl, nextPos: p + 1 };
  };

  while (i < text.length) {
    // 1. Bold syntax: **...** (may wrap plain text or a markdown link **[label](url)**)
    if (text[i] === '*' && text[i + 1] === '*') {
      const closeBold = text.indexOf('**', i + 2);
      if (closeBold > i + 2) {
        const inner = text.slice(i + 2, closeBold);
        const innerLink = matchLinkAt(inner, 0);
        if (innerLink && innerLink.nextPos === inner.length) {
          const safeHref = sanitizeExternalUrl(innerLink.url);
          if (safeHref) {
            pushStyled(innerLink.label, true, safeHref);
          } else {
            pushStyled(inner, true);
          }
        } else {
          pushStyled(inner, true);
        }
        i = closeBold + 2;
        continue;
      }
    }

    // 2. Link syntax: [label](url) (label may itself be bold [**label**](url))
    if (text[i] === '[') {
      const link = matchLinkAt(text, i);
      if (link) {
        const safeHref = sanitizeExternalUrl(link.url);
        if (safeHref) {
          const isInnerBold =
            link.label.startsWith('**') &&
            link.label.endsWith('**') &&
            link.label.length > 4 &&
            !link.label.slice(2, -2).includes('**');
          const cleanLabel = isInnerBold ? link.label.slice(2, -2) : link.label;
          pushStyled(cleanLabel, isInnerBold, safeHref);
          i = link.nextPos;
          continue;
        }
      }
    }

    // Plain character — advance until next potential token (* or [)
    let nextSpecial = i + 1;
    while (
      nextSpecial < text.length &&
      text[nextSpecial] !== '*' &&
      text[nextSpecial] !== '['
    ) {
      nextSpecial += 1;
    }
    pushPlain(text.slice(i, nextSpecial));
    i = nextSpecial;
  }

  return { segments, visibleText };
}

export function parseLessonContent(raw: string): ContentBlock[] {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const blocks: ContentBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (trimmed.startsWith('```')) {
      const startLine = i;
      const language = trimmed.slice(3).trim() || 'text';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      blocks.push({
        type: 'code',
        language,
        text: codeLines.join('\n'),
        startLine,
        endLine: Math.min(i, lines.length - 1),
      });
      i += 1;
      continue;
    }

    if (trimmed.startsWith('# ') || trimmed.startsWith('## ') || trimmed.startsWith('### ')) {
      blocks.push({
        type: 'heading',
        text: trimmed.replace(/^#{1,3}\s+/, ''),
        startLine: i,
        endLine: i,
      });
      i += 1;
      continue;
    }

    const imageMatch = parseImageLine(trimmed);
    if (imageMatch) {
      blocks.push({
        type: 'image',
        alt: imageMatch.alt,
        src: imageMatch.src,
        startLine: i,
        endLine: i,
      });
      i += 1;
      continue;
    }

    if (isTableStart(lines, i)) {
      const startLine = i;
      const headers = splitMarkdownTableRow(lines[i]);
      const rows: string[][] = [];
      i += 2; // Skip header and separator rows
      while (i < lines.length) {
        const rowTrimmed = lines[i].trim();
        if (!rowTrimmed || !rowTrimmed.includes('|')) break;
        if (
          rowTrimmed.startsWith('```') ||
          rowTrimmed.startsWith('# ') ||
          rowTrimmed.startsWith('## ') ||
          rowTrimmed.startsWith('### ') ||
          rowTrimmed.startsWith('> ') ||
          parseImageLine(rowTrimmed) !== null
        ) {
          break;
        }
        const rawCells = splitMarkdownTableRow(lines[i]);
        const normalizedRow = headers.map((_, colIdx) => rawCells[colIdx] ?? '');
        rows.push(normalizedRow);
        i += 1;
      }
      blocks.push({
        type: 'table',
        headers,
        rows,
        startLine,
        endLine: i - 1,
      });
      continue;
    }

    if (trimmed.startsWith('> ')) {
      const startLine = i;
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('> ')) {
        quoteLines.push(lines[i].trim().slice(2).trim());
        i += 1;
      }
      blocks.push({
        type: 'blockquote',
        text: quoteLines.join('\n'),
        startLine,
        endLine: i - 1,
      });
      continue;
    }

    if (trimmed.startsWith('- ') || trimmed.startsWith('* ') || trimmed.startsWith('• ')) {
      const startLine = i;
      const items: string[] = [];
      while (
        i < lines.length &&
        (lines[i].trim().startsWith('- ') ||
          lines[i].trim().startsWith('* ') ||
          lines[i].trim().startsWith('• '))
      ) {
        items.push(lines[i].trim().slice(2).trim());
        i += 1;
      }
      blocks.push({ type: 'list', items, startLine, endLine: i - 1 });
      continue;
    }

    const startLine = i;
    const paraLines: string[] = [];
    while (i < lines.length && !isBlockBoundaryLine(lines, i)) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: 'paragraph', text: paraLines.join(' '), startLine, endLine: i - 1 });
    } else {
      // Safety advance if an unrecognized boundary line didn't match above
      i += 1;
    }
  }

  return blocks;
}

export interface LessonHeadingItem {
  id: string;
  text: string;
}

export function extractLessonHeadings(
  raw: string,
  idPrefix: string = 'lesson-sec'
): LessonHeadingItem[] {
  const blocks = parseLessonContent(raw);
  const headings: LessonHeadingItem[] = [];
  for (const block of blocks) {
    if (block.type === 'heading' && block.text?.trim()) {
      headings.push({
        id: `${idPrefix}-${headings.length}`,
        text: block.text.trim(),
      });
    }
  }
  return headings;
}

export function estimateReadingMinutes(raw: string): number {
  const plain = raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, ' $1 ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, ' $1 ')
    .replace(/[#>*`\-|]/g, ' ')
    .trim();
  if (!plain) return 1;
  const words = plain.split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 180));
}

export function parseMarkdownFileToLessonParts(rawMarkdown: string): {
  suggestedTitle: string;
  content: string;
} {
  let text = rawMarkdown.replace(/\r\n/g, '\n').trim();
  // Strip YAML frontmatter if present
  if (text.startsWith('---\n')) {
    const endIdx = text.indexOf('\n---', 4);
    if (endIdx !== -1) {
      text = text.slice(endIdx + 4).trim();
    }
  }

  const lines = text.split('\n');
  let suggestedTitle = '';
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^#{1,2}\s+/.test(trimmed)) {
      suggestedTitle = trimmed.replace(/^#{1,2}\s+/, '').trim();
      break;
    }
  }

  return {
    suggestedTitle,
    content: text,
  };
}

export function mapOptionMarkerToIndex(rawMarker: string): number {
  const token = rawMarker.trim().toLowerCase();
  if (!token) return -1;
  if (token.startsWith('الف') || token === 'ا' || token === '1' || token === '۱' || token === 'a') {
    return 0;
  }
  if (token.startsWith('ب') || token === '2' || token === '۲' || token === 'b') {
    return 1;
  }
  if (token.startsWith('ج') || token === '3' || token === '۳' || token === 'c') {
    return 2;
  }
  if (token.startsWith('د') || token === '4' || token === '۴' || token === 'd') {
    return 3;
  }
  return -1;
}

export function parseFormattedPersianQuestions(
  rawText: string,
  defaultLevel: DifficultyLevel = 'mid'
): { ok: true; questions: LessonQuestion[] } | { ok: false; error: string } {
  const text = rawText.replace(/\r\n/g, '\n').trim();
  if (!text) {
    return { ok: false, error: 'لطفاً متن تست‌ها را وارد کنید.' };
  }

  const lines = text.split('\n');

  interface PendingQuestion {
    questionLines: string[];
    options: string[];
    correctIndex: number;
    hasAnswer: boolean;
    reasonLines: string[];
    hasReason: boolean;
    inReason: boolean;
    sawBlankAfterMeta: boolean;
  }

  const createPending = (): PendingQuestion => ({
    questionLines: [],
    options: [],
    correctIndex: 0,
    hasAnswer: false,
    reasonLines: [],
    hasReason: false,
    inReason: false,
    sawBlankAfterMeta: false,
  });

  const collected: PendingQuestion[] = [];
  let current = createPending();

  const flushCurrent = () => {
    if (current.questionLines.length > 0 || current.options.length > 0) {
      collected.push(current);
    }
    current = createPending();
  };

  const persianOptRegex = /^(?:[-*•]\s*)?(الف|ب|ج|د)\s*[).:\-–]\s*(.+)$/;
  const alphaNumOptRegex = /^(?:[-*•]\s*)?([1-4]|[۱-۴]|[a-dA-D])\s*[).:\-–]\s*(.+)$/;
  const answerRegex = /^(?:پاسخ\s*صحیح|گزینه\s*صحیح|جواب\s*صحیح|پاسخ|جواب)\s*[:：\-]?\s*(.+)$/;
  const reasonRegex = /^(?:دلیل|توضیح|تشریح|پاسخ\s*تشریحی)\s*[:：\-]?\s*(.*)$/;
  const questionHeaderRegex = /^(?:سوال\s*[۰-۹0-9]*\s*[:：\-]\s*|پرسش\s*[۰-۹0-9]*\s*[:：\-]\s*|[۰-۹0-9]+\s*[).\-–]\s+)(.+)$/;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (!trimmed) {
      if (current.hasAnswer || current.hasReason || current.options.length >= 4) {
        current.sawBlankAfterMeta = true;
        current.inReason = false;
      }
      continue;
    }

    const answerMatch = trimmed.match(answerRegex);
    if (answerMatch) {
      current.inReason = false;
      current.hasAnswer = true;
      current.sawBlankAfterMeta = false;
      const mapped = mapOptionMarkerToIndex(answerMatch[1]);
      if (mapped !== -1) {
        current.correctIndex = mapped;
      }
      continue;
    }

    const reasonMatch = trimmed.match(reasonRegex);
    if (reasonMatch) {
      current.hasReason = true;
      current.inReason = true;
      current.sawBlankAfterMeta = false;
      const body = reasonMatch[1].trim();
      if (body) {
        current.reasonLines.push(body);
      }
      continue;
    }

    const persianOptMatch = trimmed.match(persianOptRegex);
    if (persianOptMatch) {
      if (current.hasAnswer || current.hasReason) {
        flushCurrent();
      }
      current.inReason = false;
      current.sawBlankAfterMeta = false;
      const idx = mapOptionMarkerToIndex(persianOptMatch[1]);
      const optText = persianOptMatch[2].trim();
      if (idx >= 0) {
        current.options[idx] = optText;
      } else {
        current.options.push(optText);
      }
      continue;
    }

    // Numeric / Latin option markers only count as options if we already have a question stem and haven't hit answer/reason
    const alphaNumOptMatch = trimmed.match(alphaNumOptRegex);
    if (
      alphaNumOptMatch &&
      current.questionLines.length > 0 &&
      !current.hasAnswer &&
      !current.hasReason &&
      current.options.length < 4
    ) {
      current.inReason = false;
      current.sawBlankAfterMeta = false;
      const idx = mapOptionMarkerToIndex(alphaNumOptMatch[1]);
      const optText = alphaNumOptMatch[2].trim();
      if (idx >= 0) {
        current.options[idx] = optText;
      } else {
        current.options.push(optText);
      }
      continue;
    }

    // Start of a new question after completing the previous one
    const qHeaderMatch = trimmed.match(questionHeaderRegex);
    const shouldStartNewQuestion =
      (current.options.length >= 2 && (current.hasAnswer || current.hasReason) && current.sawBlankAfterMeta) ||
      (current.options.length >= 2 && (current.hasAnswer || current.hasReason) && Boolean(qHeaderMatch)) ||
      (current.options.length >= 4 && current.sawBlankAfterMeta && !current.inReason);

    if (shouldStartNewQuestion) {
      flushCurrent();
    }

    if (current.inReason) {
      current.reasonLines.push(trimmed);
      continue;
    }

    const stemLine =
      current.questionLines.length === 0 && qHeaderMatch ? qHeaderMatch[1].trim() : trimmed;
    current.questionLines.push(stemLine);
  }

  flushCurrent();

  if (collected.length === 0) {
    return {
      ok: false,
      error: 'هیچ سوال معتبری شناسایی نشد. مطمئن شوید گزینه‌ها با «الف) ... ب) ...» نوشته شده‌اند.',
    };
  }

  const now = Date.now();
  const normalized: LessonQuestion[] = [];

  for (let i = 0; i < collected.length; i++) {
    const item = collected[i];
    const questionText = item.questionLines.join(' ').trim();
    const cleanOptions = item.options.map((opt) => (opt ?? '').trim()).filter(Boolean);

    if (!questionText) {
      return {
        ok: false,
        error: `سوال شماره ${toPersianDigits(i + 1)} فاقد متن پرسش است.`,
      };
    }

    if (cleanOptions.length < 2) {
      return {
        ok: false,
        error: `در سوال شماره ${toPersianDigits(i + 1)} حداقل دو گزینه (الف، ب، ...) لازم است.`,
      };
    }

    const correctOptionIndex =
      item.correctIndex >= 0 && item.correctIndex < cleanOptions.length ? item.correctIndex : 0;
    const reasonText = item.reasonLines.join(' ').trim();

    normalized.push({
      id: `q-txt-${now}-${i}`,
      question: questionText,
      answer: reasonText || cleanOptions[correctOptionIndex] || cleanOptions[0],
      options: cleanOptions,
      correctOptionIndex,
      level: defaultLevel,
      isCustom: true,
    });
  }

  return { ok: true, questions: normalized };
}

export function parseImportedQuestionsJson(
  rawJson: string,
  defaultLevel: DifficultyLevel = 'mid'
): { ok: true; questions: LessonQuestion[] } | { ok: false; error: string } {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, error: 'ساختار JSON سوالات معتبر نیست.' };
    }

    let rawItems: unknown[] = [];
    if (Array.isArray(parsed)) {
      rawItems = parsed;
    } else if ('questions' in parsed && Array.isArray((parsed as { questions: unknown }).questions)) {
      rawItems = (parsed as { questions: unknown[] }).questions;
    } else {
      rawItems = [parsed];
    }

    if (rawItems.length === 0) {
      return { ok: false, error: 'هیچ سوالی در JSON یافت نشد.' };
    }

    const now = Date.now();
    const normalized: LessonQuestion[] = [];

    for (let i = 0; i < rawItems.length; i++) {
      const raw = rawItems[i] as Record<string, unknown>;
      if (!raw || typeof raw !== 'object') {
        return {
          ok: false,
          error: `سوال شماره ${toPersianDigits(i + 1)} ساختار معتبری ندارد.`,
        };
      }

      const questionText = typeof raw.question === 'string' ? raw.question.trim() : '';
      if (!questionText) {
        return {
          ok: false,
          error: `سوال شماره ${toPersianDigits(i + 1)} فاقد متن پرسش (question) است.`,
        };
      }

      const optionsRaw = Array.isArray(raw.options) ? raw.options : [];
      const cleanOptions = optionsRaw.map((opt) => String(opt ?? '').trim()).filter(Boolean);

      const rawAnswer =
        typeof raw.answer === 'string' && raw.answer.trim()
          ? raw.answer.trim()
          : typeof raw.correctAnswer === 'string' && raw.correctAnswer.trim()
            ? raw.correctAnswer.trim()
            : typeof raw.modelAnswer === 'string' && raw.modelAnswer.trim()
              ? raw.modelAnswer.trim()
              : typeof raw.reason === 'string' && raw.reason.trim()
                ? raw.reason.trim()
                : typeof raw.explanation === 'string' && raw.explanation.trim()
                  ? raw.explanation.trim()
                  : '';

      const isDescriptive =
        raw.questionType === 'descriptive' ||
        raw.type === 'descriptive' ||
        (cleanOptions.length === 0 && rawAnswer.length > 0);

      const level: DifficultyLevel =
        raw.level === 'junior' || raw.level === 'mid' || raw.level === 'senior'
          ? raw.level
          : defaultLevel;

      if (isDescriptive) {
        if (!rawAnswer) {
          return {
            ok: false,
            error: `در سوال تشریحی شماره ${toPersianDigits(i + 1)} متن پاسخ درست (answer) الزامی است.`,
          };
        }

        normalized.push({
          id:
            typeof raw.id === 'string' && raw.id.trim()
              ? `${raw.id.trim()}-${now}-${i}`
              : `q-json-${now}-${i}`,
          questionType: 'descriptive',
          question: questionText,
          answer: rawAnswer,
          options: [],
          correctOptionIndex: 0,
          level,
          codeSnippet:
            typeof raw.codeSnippet === 'string' && raw.codeSnippet.trim()
              ? raw.codeSnippet.trim()
              : undefined,
          isCustom: true,
        });
        continue;
      }

      if (cleanOptions.length < 2) {
        return {
          ok: false,
          error: `در سوال شماره ${toPersianDigits(i + 1)} حداقل دو گزینه (options) لازم است یا نوع سوال را descriptive قرار دهید.`,
        };
      }

      let rawIdx = 0;
      if (typeof raw.correctOptionIndex === 'number') {
        rawIdx = raw.correctOptionIndex;
      } else if (typeof raw.correctIndex === 'number') {
        rawIdx = raw.correctIndex;
      } else if (typeof raw.correctOption === 'string') {
        const mapped = mapOptionMarkerToIndex(raw.correctOption);
        if (mapped !== -1) rawIdx = mapped;
      }

      const correctOptionIndex =
        rawIdx >= 0 && rawIdx < cleanOptions.length ? rawIdx : 0;

      const answerText = rawAnswer || cleanOptions[correctOptionIndex] || cleanOptions[0];

      normalized.push({
        id:
          typeof raw.id === 'string' && raw.id.trim()
            ? `${raw.id.trim()}-${now}-${i}`
            : `q-json-${now}-${i}`,
        questionType: 'mcq',
        question: questionText,
        answer: answerText,
        options: cleanOptions.slice(0, 4),
        correctOptionIndex,
        level,
        codeSnippet:
          typeof raw.codeSnippet === 'string' && raw.codeSnippet.trim()
            ? raw.codeSnippet.trim()
            : undefined,
        isCustom: true,
      });
    }

    return { ok: true, questions: normalized };
  } catch {
    return { ok: false, error: 'فرمت JSON قابل خواندن نیست. لطفاً نحو JSON را بررسی کنید.' };
  }
}

export function buildLessonFromChapters(params: {
  id: string;
  title: string;
  category: string;
  level?: DifficultyLevel;
  courseOverview?: string;
  coverImage?: string;
  tags?: string[];
  source?: string;
  summary?: string;
  keyPoints?: string[];
  chapters: LessonChapter[];
  extraQuestions?: LessonQuestion[];
  classNotes?: ClassNote[];
  highlights?: TextHighlight[];
  createdAt: number;
  updatedAt: number;
  isCustom?: boolean;
}): Lesson {
  const cleanChapters: LessonChapter[] = params.chapters.map((ch, idx) => {
    const chapterTitle = ch.title.trim() || `فصل ${toPersianDigits(idx + 1)}`;
    const taggedQuestions: LessonQuestion[] = ch.questions.map((q) => ({
      ...q,
      chapterId: ch.id,
      chapterTitle,
    }));
    const cleanChapterKeyPoints = Array.isArray(ch.keyPoints)
      ? ch.keyPoints.map((p) => p.trim()).filter(Boolean)
      : undefined;
    return {
      id: ch.id,
      title: chapterTitle,
      summary: ch.summary.trim(),
      keyPoints: cleanChapterKeyPoints && cleanChapterKeyPoints.length > 0 ? cleanChapterKeyPoints : undefined,
      content: ch.content.trim(),
      questions: taggedQuestions,
    };
  });

  const combinedSummary =
    params.summary?.trim() ||
    cleanChapters
      .map((ch) =>
        ch.summary
          ? cleanChapters.length > 1
            ? `${ch.title}: ${ch.summary}`
            : ch.summary
          : ''
      )
      .filter(Boolean)
      .join('\n\n') ||
    cleanChapters[0]?.content.slice(0, 180) ||
    '';

  const combinedContent = cleanChapters
    .map((ch) => {
      if (cleanChapters.length === 1) {
        return ch.content || ch.summary;
      }
      const body = ch.content || ch.summary;
      return `## ${ch.title}\n${body}`;
    })
    .filter(Boolean)
    .join('\n\n');

  const flattenedQuestions: LessonQuestion[] = [...cleanChapters.flatMap((ch) => ch.questions)];
  if (params.extraQuestions && params.extraQuestions.length > 0) {
    const existingIds = new Set(flattenedQuestions.map((q) => q.id));
    for (const q of params.extraQuestions) {
      if (!existingIds.has(q.id)) {
        flattenedQuestions.push(q);
        existingIds.add(q.id);
      }
    }
  }

  const cleanOverview = params.courseOverview?.trim() || undefined;
  const cleanKeyPoints = Array.isArray(params.keyPoints)
    ? params.keyPoints.map((p) => p.trim()).filter(Boolean)
    : [];
  const cleanTags = Array.isArray(params.tags)
    ? Array.from(new Set(params.tags.map((t) => t.trim()).filter(Boolean)))
    : undefined;
  const cleanSource = params.source?.trim() || undefined;
  const cleanCoverImage = params.coverImage ? sanitizeImageSrc(params.coverImage) ?? undefined : undefined;

  return {
    id: params.id,
    title: params.title.trim(),
    category: params.category.trim(),
    level: params.level ?? 'mid',
    courseOverview: cleanOverview,
    coverImage: cleanCoverImage,
    tags: cleanTags && cleanTags.length > 0 ? cleanTags : undefined,
    source: cleanSource,
    summary: combinedSummary,
    keyPoints: cleanKeyPoints,
    content: combinedContent,
    chapters: cleanChapters,
    classNotes: params.classNotes,
    highlights: params.highlights,
    questions: flattenedQuestions,
    createdAt: params.createdAt,
    updatedAt: params.updatedAt,
    isCustom: params.isCustom,
  };
}

export interface RawLessonDraft {
  title: string;
  summary: string;
  keyPoints: string[];
  content: string;
}

export function parseRawTextbookToLessonDraft(rawText: string): RawLessonDraft {
  const rawLines = rawText.replace(/\r\n/g, '\n').split('\n');
  const cleanedLines: string[] = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (cleanedLines[cleanedLines.length - 1] !== '') {
        cleanedLines.push('');
      }
      continue;
    }
    // Strip standalone page headers and page transition notes from scanned textbook pastes
    if (/^صفحه\s+[۰-۹0-9]+(\s*\(.*\))?$/.test(trimmed)) continue;
    if (/^متن صفحات به ترتیب شماره صفحه/.test(trimmed)) continue;

    if (/^پاورقی(‌|‌های)?\s+صفحه/.test(trimmed)) {
      cleanedLines.push(`> ${trimmed}`);
      continue;
    }

    if (trimmed.startsWith('• ')) {
      cleanedLines.push(`- ${trimmed.slice(2).trim()}`);
      continue;
    }

    cleanedLines.push(trimmed);
  }

  const nonEmpty = cleanedLines.filter(Boolean);
  const firstLine = nonEmpty[0] ?? '';
  const inferredTitle =
    firstLine.replace(/^#{1,3}\s+/, '').slice(0, 80).trim() || 'درس جدید';

  const bodyLines = cleanedLines.map((line, index) => {
    if (!line) return '';
    if (line.startsWith('#') || line.startsWith('>') || line.startsWith('- ') || line.startsWith('```')) {
      return line;
    }
    // Promote short standalone lines (not ending with sentence punctuation) to headings
    const prevEmpty = index === 0 || cleanedLines[index - 1] === '';
    const nextLine = index < cleanedLines.length - 1 ? cleanedLines[index + 1] : '';
    const nextEmpty = nextLine === '';
    const nextIsBodyBlock = nextLine.startsWith('- ') || nextLine.startsWith('>') || nextLine.length > 55;
    if (
      prevEmpty &&
      (nextEmpty || nextIsBodyBlock) &&
      line.length <= 75 &&
      !/[.؟!؛،]$/.test(line)
    ) {
      return `## ${line}`;
    }
    return line;
  });

  const content = bodyLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();

  const proseLines = nonEmpty.filter(
    (l) => !l.startsWith('>') && !l.startsWith('#') && l.length > 25
  );
  const summarySource = proseLines.slice(0, 2).join(' ');
  const summary =
    summarySource.length > 260 ? `${summarySource.slice(0, 257).trim()}...` : summarySource;

  const headingPoints = bodyLines
    .filter((l) => l.startsWith('## '))
    .map((l) => l.replace(/^##\s+/, '').trim())
    .filter((l) => l !== inferredTitle)
    .slice(0, 6);

  return {
    title: inferredTitle,
    summary,
    keyPoints: headingPoints,
    content,
  };
}

export interface LessonImportReport {
  warnings: string[];
  skippedLessons: number;
  skippedChapters: number;
  skippedQuestions: number;
  totalBytes: number;
  base64ImageCount: number;
  largestBase64Bytes: number;
}

export type LessonImportResult =
  | { ok: true; lessons: Lesson[]; warnings: string[]; report: LessonImportReport }
  | { ok: false; error: string; warnings?: string[] };

const VALID_HIGHLIGHT_COLORS = new Set<HighlightColor>(['yellow', 'green', 'blue', 'pink']);

function scanAndSanitizeMarkdownImages(
  markdown: string,
  contextLabel: string,
  warnings: string[],
  stats: { base64ImageCount: number; largestBase64Bytes: number }
): string {
  if (!markdown.includes('![')) return markdown;
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const outLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    const rawImgMatch = trimmed.match(/^!\[([^\]]*)\]\((.+)\)$/);
    if (!rawImgMatch) {
      outLines.push(line);
      continue;
    }

    const alt = rawImgMatch[1].trim();
    let target = rawImgMatch[2].trim();
    const titleMatch = target.match(/^(\S+)\s+["'][^"']*["']$/);
    if (titleMatch) target = titleMatch[1];

    const safeSrc = sanitizeImageSrc(target);
    if (!safeSrc) {
      warnings.push(
        `یک عکس نامعتبر یا ناامن در ${contextLabel} حذف شد (فقط لینک http/https یا data:image با فرمت png/jpeg/gif/webp/avif مجاز است).`
      );
      continue;
    }

    if (safeSrc.startsWith('data:image/')) {
      const imgBytes = getUtf8ByteLength(safeSrc);
      stats.base64ImageCount += 1;
      if (imgBytes > stats.largestBase64Bytes) {
        stats.largestBase64Bytes = imgBytes;
      }

      if (imgBytes > MAX_BASE64_IMAGE_BYTES) {
        warnings.push(
          `عکس base64 «${alt || 'بدون توضیح'}» در ${contextLabel} (${formatBytesPersian(imgBytes)}) از سقف مجاز (${formatBytesPersian(MAX_BASE64_IMAGE_BYTES)}) بزرگ‌تر بود و حذف شد. لطفاً عکس را فشرده کنید یا از URL اینترنتی استفاده نمایید.`
        );
        continue;
      }

      if (imgBytes > WARN_BASE64_IMAGE_BYTES) {
        warnings.push(
          `هشدار حجم: عکس base64 «${alt || 'بدون توضیح'}» در ${contextLabel} حدود ${formatBytesPersian(imgBytes)} است؛ برای سرعت بالاتر و جلوگیری از پرشدن حافظه مرورگر، پیشنهاد می‌شود از URL اینترنتی استفاده کنید.`
        );
      }
    }

    outLines.push(`![${alt}](${safeSrc})`);
  }

  return outLines.join('\n');
}

export function parseImportedLessonJson(
  rawJson: string,
  defaultCategory: string = 'روانشناسی کودک'
): LessonImportResult {
  const totalBytes = getUtf8ByteLength(rawJson);
  if (totalBytes > MAX_IMPORT_JSON_BYTES) {
    return {
      ok: false,
      error: `حجم فایل JSON (${formatBytesPersian(totalBytes)}) بیش از سقف مجاز ${formatBytesPersian(MAX_IMPORT_JSON_BYTES)} است. برای کاهش حجم، عکس‌های بزرگ را به‌جای base64 با لینک اینترنتی (URL) قرار دهید.`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'فرمت JSON قابل خواندن نیست. لطفاً نحو JSON را بررسی کنید.' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'ساختار JSON معتبر نیست؛ ریشه فایل باید یک شیء یا آرایه باشد.' };
  }

  let rawItems: unknown[] = [];
  if (Array.isArray(parsed)) {
    rawItems = parsed;
  } else if ('lessons' in parsed) {
    const candidateLessons = (parsed as { lessons: unknown }).lessons;
    if (!Array.isArray(candidateLessons)) {
      return { ok: false, error: 'فیلد «lessons» باید یک آرایه از درس‌ها باشد.' };
    }
    rawItems = candidateLessons;
  } else {
    rawItems = [parsed];
  }

  if (rawItems.length === 0) {
    return { ok: false, error: 'هیچ درسی در فایل JSON پیدا نشد.' };
  }

  const warnings: string[] = [];
  let skippedLessons = 0;
  let skippedChapters = 0;
  let skippedQuestions = 0;
  const imageStats = { base64ImageCount: 0, largestBase64Bytes: 0 };

  if (totalBytes > WARN_IMPORT_JSON_BYTES) {
    warnings.push(
      `هشدار حجم: فایل ورودی حدود ${formatBytesPersian(totalBytes)} است. حافظه محلی مرورگر (localStorage) معمولاً حدود ۵ مگابایت ظرفیت دارد؛ در صورت ورود چند درس حجیم با عکس base64 ممکن است فضا پر شود.`
    );
  }

  const now = Date.now();
  const normalized: Lesson[] = [];
  const lessonErrors: string[] = [];

  for (let i = 0; i < rawItems.length; i++) {
    const rawItem = rawItems[i];
    const lessonNum = toPersianDigits(i + 1);

    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      skippedLessons += 1;
      const msg = `درس شماره ${lessonNum} ساختار شیء (Object) معتبری نداشت و حذف شد.`;
      lessonErrors.push(msg);
      warnings.push(msg);
      continue;
    }

    const item = rawItem as Record<string, unknown>;
    const rawTitle = typeof item.title === 'string' ? item.title.trim() : '';
    if (!rawTitle) {
      skippedLessons += 1;
      const msg = `درس شماره ${lessonNum} فاقد فیلد اجباری «title» (عنوان معتبر) است و حذف شد.`;
      lessonErrors.push(msg);
      warnings.push(msg);
      continue;
    }

    const lessonLabel = `درس «${rawTitle}»`;

    let category = defaultCategory;
    if (item.category !== undefined) {
      if (typeof item.category === 'string' && item.category.trim()) {
        category = item.category.trim();
      } else {
        warnings.push(
          `فیلد «category» در ${lessonLabel} رشته معتبر نبود؛ دسته‌بندی پیش‌فرض («${defaultCategory}») اعمال شد.`
        );
      }
    }

    let level: DifficultyLevel = 'mid';
    if (item.level !== undefined) {
      if (item.level === 'junior' || item.level === 'mid' || item.level === 'senior') {
        level = item.level;
      } else {
        warnings.push(
          `فیلد «level» در ${lessonLabel} باید یکی از مقادیر junior، mid یا senior باشد؛ مقدار پیش‌فرض mid اعمال شد.`
        );
      }
    }

    const courseOverview =
      typeof item.courseOverview === 'string' && item.courseOverview.trim()
        ? item.courseOverview.trim()
        : undefined;

    const source =
      typeof item.source === 'string' && item.source.trim() ? item.source.trim() : undefined;

    let tags: string[] | undefined;
    if (item.tags !== undefined) {
      if (Array.isArray(item.tags)) {
        const cleanTags = Array.from(
          new Set(
            item.tags
              .filter((t): t is string => typeof t === 'string')
              .map((t) => t.trim())
              .filter(Boolean)
          )
        );
        if (cleanTags.length > 0) tags = cleanTags;
      } else {
        warnings.push(`فیلد «tags» در ${lessonLabel} باید آرایه‌ای از رشته‌ها باشد؛ نادیده گرفته شد.`);
      }
    }

    let coverImage: string | undefined;
    if (item.coverImage !== undefined && item.coverImage !== null && item.coverImage !== '') {
      if (typeof item.coverImage === 'string') {
        const safeCover = sanitizeImageSrc(item.coverImage);
        if (!safeCover) {
          warnings.push(`فیلد «coverImage» در ${lessonLabel} آدرس یا فرمت تصویر معتبری نداشت و حذف شد.`);
        } else if (safeCover.startsWith('data:image/')) {
          const coverBytes = getUtf8ByteLength(safeCover);
          imageStats.base64ImageCount += 1;
          if (coverBytes > imageStats.largestBase64Bytes) {
            imageStats.largestBase64Bytes = coverBytes;
          }
          if (coverBytes > MAX_BASE64_IMAGE_BYTES) {
            warnings.push(
              `تصویر کاور (coverImage) در ${lessonLabel} (${formatBytesPersian(coverBytes)}) بیش از سقف مجاز ${formatBytesPersian(MAX_BASE64_IMAGE_BYTES)} بود و حذف شد.`
            );
          } else {
            if (coverBytes > WARN_BASE64_IMAGE_BYTES) {
              warnings.push(
                `هشدار حجم: تصویر کاور base64 در ${lessonLabel} حدود ${formatBytesPersian(coverBytes)} است.`
              );
            }
            coverImage = safeCover;
          }
        } else {
          coverImage = safeCover;
        }
      } else {
        warnings.push(`فیلد «coverImage» در ${lessonLabel} باید رشته (URL یا data URI) باشد؛ نادیده گرفته شد.`);
      }
    }

    let keyPoints: string[] = [];
    if (item.keyPoints !== undefined) {
      if (Array.isArray(item.keyPoints)) {
        keyPoints = item.keyPoints
          .filter((p): p is string => typeof p === 'string')
          .map((p) => p.trim())
          .filter(Boolean);
      } else {
        warnings.push(`فیلد «keyPoints» در ${lessonLabel} باید آرایه‌ای از رشته‌ها باشد؛ نادیده گرفته شد.`);
      }
    }

    const mapQuestions = (
      rawQuestions: unknown,
      prefix: string,
      scopeLabel: string,
      chapterId?: string,
      chapterTitle?: string
    ): LessonQuestion[] => {
      if (rawQuestions === undefined) return [];
      if (!Array.isArray(rawQuestions)) {
        warnings.push(`فیلد «questions» در ${scopeLabel} باید آرایه باشد؛ نادیده گرفته شد.`);
        return [];
      }

      const result: LessonQuestion[] = [];
      for (let qIdx = 0; qIdx < rawQuestions.length; qIdx++) {
        const rawQ = rawQuestions[qIdx];
        const qNum = toPersianDigits(qIdx + 1);
        if (!rawQ || typeof rawQ !== 'object' || Array.isArray(rawQ)) {
          skippedQuestions += 1;
          warnings.push(`سوال شماره ${qNum} در ${scopeLabel} ساختار معتبری نداشت و حذف شد.`);
          continue;
        }
        const candidate = rawQ as Record<string, unknown>;
        const qText = typeof candidate.question === 'string' ? candidate.question.trim() : '';
        if (!qText) {
          skippedQuestions += 1;
          warnings.push(`سوال شماره ${qNum} در ${scopeLabel} فاقد متن پرسش (question) بود و حذف شد.`);
          continue;
        }

        const rawOpts = Array.isArray(candidate.options) ? candidate.options : [];
        const cleanOpts = rawOpts.map((o) => String(o ?? '').trim()).filter(Boolean);

        const rawAnswer =
          typeof candidate.answer === 'string' && candidate.answer.trim()
            ? candidate.answer.trim()
            : typeof candidate.correctAnswer === 'string' && candidate.correctAnswer.trim()
              ? candidate.correctAnswer.trim()
              : typeof candidate.modelAnswer === 'string' && candidate.modelAnswer.trim()
                ? candidate.modelAnswer.trim()
                : typeof candidate.reason === 'string' && candidate.reason.trim()
                  ? candidate.reason.trim()
                  : typeof candidate.explanation === 'string' && candidate.explanation.trim()
                    ? candidate.explanation.trim()
                    : '';

        const explicitType =
          candidate.questionType === 'mcq' || candidate.questionType === 'descriptive'
            ? candidate.questionType
            : candidate.type === 'mcq' || candidate.type === 'descriptive'
              ? candidate.type
              : undefined;

        const isDesc =
          explicitType === 'descriptive' ||
          (explicitType !== 'mcq' && cleanOpts.length === 0);

        const qLevel: DifficultyLevel =
          candidate.level === 'junior' || candidate.level === 'mid' || candidate.level === 'senior'
            ? candidate.level
            : level;

        const qId =
          typeof candidate.id === 'string' && candidate.id.trim()
            ? candidate.id.trim()
            : `${prefix}-${qIdx}`;

        const codeSnippet =
          typeof candidate.codeSnippet === 'string' && candidate.codeSnippet.trim()
            ? candidate.codeSnippet.trim()
            : undefined;

        if (isDesc) {
          if (!rawAnswer) {
            skippedQuestions += 1;
            warnings.push(
              `سوال تشریحی شماره ${qNum} در ${scopeLabel} فاقد پاسخ تشریحی (answer) بود و حذف شد.`
            );
            continue;
          }
          result.push({
            id: qId,
            questionType: 'descriptive',
            question: qText,
            answer: rawAnswer,
            options: [],
            correctOptionIndex: 0,
            level: qLevel,
            codeSnippet,
            chapterId,
            chapterTitle,
            isCustom: true,
          });
          continue;
        }

        if (cleanOpts.length < 2) {
          skippedQuestions += 1;
          warnings.push(
            `سوال تستی شماره ${qNum} در ${scopeLabel} کمتر از ۲ گزینه معتبر (options) داشت و حذف شد.`
          );
          continue;
        }

        let rawCorrectIdx = 0;
        if (typeof candidate.correctOptionIndex === 'number') {
          rawCorrectIdx = candidate.correctOptionIndex;
        } else if (typeof candidate.correctIndex === 'number') {
          rawCorrectIdx = candidate.correctIndex;
        } else if (typeof candidate.correctOption === 'string') {
          const mapped = mapOptionMarkerToIndex(candidate.correctOption);
          if (mapped !== -1) rawCorrectIdx = mapped;
        }

        const limitedOpts = cleanOpts.slice(0, 4);
        let correctIdx = rawCorrectIdx;
        if (
          !Number.isInteger(correctIdx) ||
          correctIdx < 0 ||
          correctIdx >= limitedOpts.length
        ) {
          warnings.push(
            `مقدار «correctOptionIndex» در سوال شماره ${qNum} (${scopeLabel}) خارج از بازه گزینه‌ها بود؛ روی گزینه اول (۰) تنظیم شد.`
          );
          correctIdx = 0;
        }

        result.push({
          id: qId,
          questionType: 'mcq',
          question: qText,
          answer: rawAnswer || limitedOpts[correctIdx] || limitedOpts[0] || '',
          options: limitedOpts,
          correctOptionIndex: correctIdx,
          level: qLevel,
          codeSnippet,
          chapterId,
          chapterTitle,
          isCustom: true,
        });
      }

      return result;
    };

    const classNotes: ClassNote[] = [];
    if (item.classNotes !== undefined) {
      if (Array.isArray(item.classNotes)) {
        item.classNotes.forEach((rawNote, nIdx) => {
          if (!rawNote || typeof rawNote !== 'object' || Array.isArray(rawNote)) {
            warnings.push(
              `جزوه کلاسی شماره ${toPersianDigits(nIdx + 1)} در ${lessonLabel} ساختار معتبری نداشت و حذف شد.`
            );
            return;
          }
          const n = rawNote as Record<string, unknown>;
          const nContent = typeof n.content === 'string' ? n.content.trim() : '';
          if (!nContent) {
            warnings.push(
              `جزوه کلاسی شماره ${toPersianDigits(nIdx + 1)} در ${lessonLabel} متن خالی داشت و حذف شد.`
            );
            return;
          }
          const sanitizedNoteContent = scanAndSanitizeMarkdownImages(
            nContent,
            `جزوه کلاسی شماره ${toPersianDigits(nIdx + 1)} در ${lessonLabel}`,
            warnings,
            imageStats
          );
          classNotes.push({
            id:
              typeof n.id === 'string' && n.id.trim()
                ? n.id.trim()
                : `note-imp-${now}-${i}-${nIdx}`,
            title:
              typeof n.title === 'string' && n.title.trim()
                ? n.title.trim()
                : `جزوه کلاسی ${toPersianDigits(nIdx + 1)}`,
            content: sanitizedNoteContent,
            chapterId: typeof n.chapterId === 'string' && n.chapterId.trim() ? n.chapterId.trim() : undefined,
            chapterTitle:
              typeof n.chapterTitle === 'string' && n.chapterTitle.trim()
                ? n.chapterTitle.trim()
                : undefined,
            createdAt: typeof n.createdAt === 'number' ? n.createdAt : now,
            updatedAt: typeof n.updatedAt === 'number' ? n.updatedAt : now,
          });
        });
      } else {
        warnings.push(`فیلد «classNotes» در ${lessonLabel} باید آرایه باشد؛ نادیده گرفته شد.`);
      }
    }

    const highlights: TextHighlight[] = [];
    if (Array.isArray(item.highlights)) {
      item.highlights.forEach((rawHl, hIdx) => {
        if (!rawHl || typeof rawHl !== 'object' || Array.isArray(rawHl)) return;
        const h = rawHl as Record<string, unknown>;
        if (
          typeof h.scopeKey === 'string' &&
          typeof h.blockIndex === 'number' &&
          typeof h.startOffset === 'number' &&
          typeof h.endOffset === 'number' &&
          h.endOffset > h.startOffset &&
          typeof h.text === 'string' &&
          h.text.length > 0 &&
          typeof h.color === 'string' &&
          VALID_HIGHLIGHT_COLORS.has(h.color as HighlightColor)
        ) {
          highlights.push({
            id: typeof h.id === 'string' && h.id.trim() ? h.id.trim() : `hl-imp-${now}-${i}-${hIdx}`,
            scopeKey: h.scopeKey,
            blockIndex: h.blockIndex,
            itemIndex: typeof h.itemIndex === 'number' ? h.itemIndex : undefined,
            startOffset: h.startOffset,
            endOffset: h.endOffset,
            text: h.text,
            color: h.color as HighlightColor,
            kind: h.kind === 'heading' || h.kind === 'text' ? h.kind : undefined,
            createdAt: typeof h.createdAt === 'number' ? h.createdAt : now,
          });
        }
      });
    }

    const rawContent = typeof item.content === 'string' ? item.content.trim() : '';
    const summary = typeof item.summary === 'string' ? item.summary.trim() : '';
    const hasChaptersField = item.chapters !== undefined;
    let rawChapters: unknown[] = [];

    if (hasChaptersField) {
      if (Array.isArray(item.chapters)) {
        rawChapters = item.chapters;
      } else {
        warnings.push(`فیلد «chapters» در ${lessonLabel} باید آرایه باشد؛ نادیده گرفته شد.`);
      }
    }

    const validChapters: LessonChapter[] = [];
    for (let cIdx = 0; cIdx < rawChapters.length; cIdx++) {
      const rawCh = rawChapters[cIdx];
      const chNum = toPersianDigits(cIdx + 1);
      if (!rawCh || typeof rawCh !== 'object' || Array.isArray(rawCh)) {
        skippedChapters += 1;
        warnings.push(`فصل شماره ${chNum} در ${lessonLabel} ساختار معتبری نداشت و حذف شد.`);
        continue;
      }
      const ch = rawCh as Record<string, unknown>;
      const chTitle =
        typeof ch.title === 'string' && ch.title.trim()
          ? ch.title.trim()
          : `فصل ${chNum}`;
      if (typeof ch.title !== 'string' || !ch.title.trim()) {
        warnings.push(
          `فصل شماره ${chNum} در ${lessonLabel} فاقد عنوان (title) بود؛ عنوان «${chTitle}» جایگزین شد.`
        );
      }

      const chId =
        typeof ch.id === 'string' && ch.id.trim()
          ? `${ch.id.trim()}-${now}-${cIdx}`
          : `ch-imp-${now}-${i}-${cIdx}`;
      const chSummary = typeof ch.summary === 'string' ? ch.summary.trim() : '';
      const rawChContent = typeof ch.content === 'string' ? ch.content.trim() : '';
      const chContent = scanAndSanitizeMarkdownImages(
        rawChContent,
        `«${chTitle}» در ${lessonLabel}`,
        warnings,
        imageStats
      );
      const chKeyPoints = Array.isArray(ch.keyPoints)
        ? ch.keyPoints
            .filter((p): p is string => typeof p === 'string')
            .map((p) => p.trim())
            .filter(Boolean)
        : undefined;
      const chQuestions = mapQuestions(
        ch.questions,
        `q-imp-${now}-${i}-${cIdx}`,
        `«${chTitle}» (${lessonLabel})`,
        chId,
        chTitle
      );

      if (!chContent && !chSummary && chQuestions.length === 0) {
        skippedChapters += 1;
        warnings.push(
          `فصل «${chTitle}» در ${lessonLabel} هیچ متن (content)، خلاصه (summary) یا سوال معتبری نداشت و حذف شد.`
        );
        continue;
      }

      validChapters.push({
        id: chId,
        title: chTitle,
        summary: chSummary,
        keyPoints: chKeyPoints && chKeyPoints.length > 0 ? chKeyPoints : undefined,
        content: chContent,
        questions: chQuestions,
      });
    }

    const topLevelQuestions = mapQuestions(
      item.questions,
      `q-imp-${now}-${i}`,
      lessonLabel
    );

    const sanitizedTopContent = scanAndSanitizeMarkdownImages(
      rawContent,
      lessonLabel,
      warnings,
      imageStats
    );

    if (!sanitizedTopContent && !summary && validChapters.length === 0) {
      skippedLessons += 1;
      const msg = `${lessonLabel} باید حداقل دارای متن درس (content)، خلاصه (summary) یا حداقل یک فصل معتبر در «chapters» باشد و حذف شد.`;
      lessonErrors.push(msg);
      warnings.push(msg);
      continue;
    }

    const lessonId =
      typeof item.id === 'string' && item.id.trim()
        ? `${item.id.trim()}-${now}-${i}`
        : `lesson-imp-${now}-${i}`;

    let builtLesson: Lesson;
    if (validChapters.length > 0) {
      builtLesson = buildLessonFromChapters({
        id: lessonId,
        title: rawTitle,
        category,
        level,
        courseOverview,
        coverImage,
        tags,
        source,
        summary: summary || undefined,
        keyPoints,
        chapters: validChapters,
        extraQuestions: topLevelQuestions,
        classNotes: classNotes.length > 0 ? classNotes : undefined,
        highlights: highlights.length > 0 ? highlights : undefined,
        createdAt: typeof item.createdAt === 'number' ? item.createdAt : now,
        updatedAt: now,
        isCustom: true,
      });
    } else {
      builtLesson = {
        id: lessonId,
        title: rawTitle,
        category,
        level,
        courseOverview,
        coverImage,
        tags,
        source,
        summary: summary || sanitizedTopContent.slice(0, 200),
        keyPoints,
        content: sanitizedTopContent || summary,
        classNotes: classNotes.length > 0 ? classNotes : undefined,
        highlights: highlights.length > 0 ? highlights : undefined,
        questions: topLevelQuestions,
        createdAt: typeof item.createdAt === 'number' ? item.createdAt : now,
        updatedAt: now,
        isCustom: true,
      };
    }

    const serializedLessonBytes = getUtf8ByteLength(JSON.stringify(builtLesson));
    if (serializedLessonBytes > CLOUD_D1_LESSON_WARN_BYTES) {
      warnings.push(
        `هشدار همگام‌سازی ابری: حجم ${lessonLabel} حدود ${formatBytesPersian(serializedLessonBytes)} است. دیتابیس کلادفلر D1 برای هر ردیف حدود ۱ مگابایت سقف دارد؛ برای همگام‌سازی بدون خطا بهتر است عکس‌های داخل درس با URL اینترنتی باشند.`
      );
    }

    normalized.push(builtLesson);
  }

  if (normalized.length === 0) {
    return {
      ok: false,
      error:
        lessonErrors[0] ||
        'هیچ درس معتبری برای ورود یافت نشد. لطفاً ساختار JSON را بررسی کنید.',
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  }

  return {
    ok: true,
    lessons: normalized,
    warnings,
    report: {
      warnings,
      skippedLessons,
      skippedChapters,
      skippedQuestions,
      totalBytes,
      base64ImageCount: imageStats.base64ImageCount,
      largestBase64Bytes: imageStats.largestBase64Bytes,
    },
  };
}

export function validateBackupPayload(data: unknown): data is BackupPayload {
  if (!data || typeof data !== 'object') return false;
  const candidate = data as Partial<BackupPayload>;
  if (!Array.isArray(candidate.lessons)) return false;
  if (!candidate.gamification || typeof candidate.gamification.xp !== 'number') return false;
  if (!candidate.progress || typeof candidate.progress !== 'object') return false;
  if (!candidate.settings || typeof candidate.settings !== 'object') return false;

  for (const lesson of candidate.lessons) {
    if (
      !lesson ||
      typeof lesson.id !== 'string' ||
      typeof lesson.title !== 'string' ||
      typeof lesson.content !== 'string' ||
      !Array.isArray(lesson.questions)
    ) {
      return false;
    }
  }

  return true;
}

export function createBackupPayload(params: {
  lessons: Lesson[];
  progress: Record<string, UserQuestionProgress>;
  gamification: GamificationStats;
  examHistory: ExamAttempt[];
  settings: AppSettings;
}): BackupPayload {
  return {
    version: 1,
    exportedAt: Date.now(),
    ...params,
  };
}

export function formatLessonForClipboard(lesson: Lesson): string {
  const sections: string[] = [];

  sections.push(`# ${lesson.title}\nموضوع: ${lesson.category}`);

  if (lesson.courseOverview && lesson.courseOverview.trim()) {
    sections.push(`## توضیحات کلی درباره درس\n${lesson.courseOverview.trim()}`);
  }

  if (lesson.chapters && lesson.chapters.length > 0) {
    for (const ch of lesson.chapters) {
      const chParts: string[] = [];
      chParts.push(`## ${ch.title}`);
      if (ch.summary.trim()) {
        chParts.push(`### خلاصه فصل\n${ch.summary.trim()}`);
      }
      if (ch.content.trim()) {
        chParts.push(ch.content.trim());
      }
      sections.push(chParts.join('\n\n'));
    }
  } else {
    if (lesson.summary.trim()) {
      sections.push(`## خلاصه درس\n${lesson.summary.trim()}`);
    }
    if (lesson.content.trim()) {
      sections.push(lesson.content.trim());
    }
  }

  if (lesson.classNotes && lesson.classNotes.length > 0) {
    const notesBlock: string[] = ['## جزوه سر کلاس و نکات استاد'];
    for (const note of lesson.classNotes) {
      const noteHeader = note.chapterTitle
        ? `### ${note.title} (${note.chapterTitle})`
        : `### ${note.title}`;
      notesBlock.push(`${noteHeader}\n${note.content.trim()}`);
    }
    sections.push(notesBlock.join('\n\n'));
  }

  return sections.filter(Boolean).join('\n\n').trim();
}

export function formatAllLessonsForClipboard(lessons: Lesson[]): string {
  return lessons
    .map((lesson) => formatLessonForClipboard(lesson))
    .filter(Boolean)
    .join('\n\n========================================\n\n');
}

export const SAMPLE_QUESTIONS_JSON = JSON.stringify(
  [
    {
      questionType: 'mcq',
      question: 'بر اساس متن فصل، کدام مورد درباره رشد کودک صحیح است؟',
      options: ['گزینه الف', 'گزینه ب', 'گزینه ج', 'گزینه د'],
      correctOptionIndex: 0,
      answer: 'دلیل: متن صفحه ... بیان می‌کند که ...',
    },
    {
      questionType: 'descriptive',
      question: 'دو عامل اصلی مؤثر بر ارزیابی بالینی کودک را توضیح دهید.',
      answer: 'پاسخ درست سوال تشریحی: ۱) بررسی تاریخچه رشدی و خانوادگی، ۲) مشاهده تعامل والد و کودک.',
    },
  ],
  null,
  2
);

export const SAMPLE_LESSON_JSON = JSON.stringify(
  {
    title: 'عنوان درس (مثلاً: روانشناسی رشد کودک)',
    category: 'روانشناسی کودک',
    level: 'mid',
    courseOverview: 'توضیحات کلی درس (تاریخ میان‌ترم، نام استاد، بارم‌بندی...)',
    source: 'نام کتاب یا منبع درسی (اختیاری)',
    tags: ['رشد کودک', 'دلبستگی'],
    coverImage: 'https://example.com/lesson-cover.jpg',
    summary: 'خلاصه کلی درس در یک یا دو جمله...',
    keyPoints: [
      'نکته کلیدی اول برای مرور سریع',
      'نکته کلیدی دوم برای شب امتحان',
    ],
    chapters: [
      {
        title: 'فصل اول: مبانی و مفاهیم پایه',
        summary: 'خلاصه نکات کلیدی این فصل...',
        keyPoints: ['نکته مهم فصل اول'],
        content:
          '## تیتر بخش اول\nمتن کامل فصل با **کلمات کلیدی بولد** و [لینک ویدیوی آموزشی](https://example.com/video).\n\n![توضیح تصویر آموزشی](https://example.com/diagram.png)\n\n| مفهوم | تعریف کوتاه |\n| --- | --- |\n| دلبستگی ایمن | احساس امنیت کودک در حضور مراقب |\n| تنظیم هیجان | توانایی مدیریت پاسخ‌های هیجانی |\n\n> نقل‌قول یا پاورقی علمی مهم\n\n- نکته مهم اول\n- نکته مهم دوم',
        questions: [
          {
            questionType: 'mcq',
            question: 'متن سوال تستی چهارگزینه‌ای؟',
            options: ['گزینه الف', 'گزینه ب', 'گزینه ج', 'گزینه د'],
            correctOptionIndex: 2,
            answer: 'دلیل پاسخ صحیح بر اساس متن فصل...',
            level: 'mid',
          },
          {
            questionType: 'descriptive',
            question: 'متن سوال تشریحی؟',
            answer: 'پاسخ کامل و درست سوال تشریحی...',
            level: 'mid',
          },
        ],
      },
    ],
  },
  null,
  2
);

