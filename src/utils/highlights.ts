import type {
  HighlightColor,
  HighlightKind,
  Lesson,
  TextHighlight,
} from '../types/learning';
import { parseLessonContent, type ContentBlock } from './studyEngine';

export interface HighlightColorMeta {
  color: HighlightColor;
  label: string;
  shortLabel: string;
  dotClass: string;
}

export const HIGHLIGHT_COLORS: HighlightColorMeta[] = [
  { color: 'yellow', label: 'هایلایت زرد', shortLabel: 'زرد', dotClass: 'bg-amber-400' },
  { color: 'green', label: 'هایلایت سبز', shortLabel: 'سبز', dotClass: 'bg-emerald-400' },
  { color: 'blue', label: 'هایلایت آبی', shortLabel: 'آبی', dotClass: 'bg-sky-400' },
  { color: 'pink', label: 'هایلایت صورتی', shortLabel: 'صورتی', dotClass: 'bg-pink-400' },
];

export type HighlightScopeInfo =
  | { type: 'lesson' }
  | { type: 'chapter'; id: string }
  | { type: 'note'; id: string };

export function parseHighlightScope(scopeKey: string): HighlightScopeInfo {
  if (scopeKey.startsWith('chapter:')) {
    return { type: 'chapter', id: scopeKey.slice('chapter:'.length) };
  }
  if (scopeKey.startsWith('note:')) {
    return { type: 'note', id: scopeKey.slice('note:'.length) };
  }
  return { type: 'lesson' };
}

export function buildParsedBlocksByScope(lesson: Lesson): Record<string, ContentBlock[]> {
  const map: Record<string, ContentBlock[]> = {
    lesson: parseLessonContent(lesson.content ?? ''),
  };

  for (const ch of lesson.chapters ?? []) {
    map[`chapter:${ch.id}`] = parseLessonContent(ch.content ?? '');
  }

  for (const note of lesson.classNotes ?? []) {
    map[`note:${note.id}`] = parseLessonContent(note.content ?? '');
  }

  return map;
}

export function resolveHighlightKind(
  highlight: Pick<TextHighlight, 'scopeKey' | 'blockIndex' | 'itemIndex' | 'kind'>,
  parsedBlocksByScope?: Record<string, ContentBlock[]>
): HighlightKind {
  if (highlight.kind === 'heading' || highlight.kind === 'text') {
    return highlight.kind;
  }

  const blocks = parsedBlocksByScope?.[highlight.scopeKey];
  if (blocks && highlight.itemIndex === undefined) {
    const block = blocks[highlight.blockIndex];
    if (block?.type === 'heading') {
      return 'heading';
    }
  }

  return 'text';
}

export function findPrecedingHeadingText(
  blocks: ContentBlock[] | undefined,
  blockIndex: number
): string | undefined {
  if (!blocks || blockIndex <= 0) return undefined;
  const maxIdx = Math.min(blockIndex - 1, blocks.length - 1);
  for (let i = maxIdx; i >= 0; i -= 1) {
    const block = blocks[i];
    if (block?.type === 'heading' && block.text?.trim()) {
      return block.text.trim();
    }
  }
  return undefined;
}

export function isHighlightVisibleForChapter(
  highlight: Pick<TextHighlight, 'scopeKey'>,
  lesson: Lesson,
  chapterId: string | 'all'
): boolean {
  if (chapterId === 'all') return true;
  const scope = parseHighlightScope(highlight.scopeKey);
  if (scope.type === 'chapter') {
    return scope.id === chapterId;
  }
  if (scope.type === 'note') {
    const note = (lesson.classNotes ?? []).find((n) => n.id === scope.id);
    if (!note) return false;
    return !note.chapterId || note.chapterId === chapterId;
  }
  return false;
}

export interface EnrichedHighlight extends TextHighlight {
  resolvedKind: HighlightKind;
  scopeType: 'lesson' | 'chapter' | 'note';
  sourceLabel?: string;
  sectionTitle?: string;
  chapterId?: string;
  noteId?: string;
}

export interface ImportantHighlightGroup {
  id: string;
  scopeKey: string;
  sourceLabel?: string;
  heading: EnrichedHighlight | null;
  items: EnrichedHighlight[];
}

export interface ImportantHighlightCounts {
  total: number;
  headings: number;
  texts: number;
  byColor: Record<HighlightColor, number>;
}

export interface ImportantHighlightsSummary {
  groups: ImportantHighlightGroup[];
  flat: EnrichedHighlight[];
  counts: ImportantHighlightCounts;
}

export function getLessonImportantCount(
  lesson: Lesson,
  chapterId: string | 'all' = 'all'
): number {
  const highlights = lesson.highlights ?? [];
  if (highlights.length === 0) return 0;
  if (chapterId === 'all') return highlights.length;
  return highlights.filter((h) => isHighlightVisibleForChapter(h, lesson, chapterId)).length;
}

export function buildImportantHighlightGroups(params: {
  lesson: Lesson;
  chapterId?: string | 'all';
  colorFilter?: HighlightColor | 'all';
  kindFilter?: HighlightKind | 'all';
}): ImportantHighlightsSummary {
  const { lesson, chapterId = 'all', colorFilter = 'all', kindFilter = 'all' } = params;
  const rawHighlights = lesson.highlights ?? [];

  const emptyCounts: ImportantHighlightCounts = {
    total: 0,
    headings: 0,
    texts: 0,
    byColor: { yellow: 0, green: 0, blue: 0, pink: 0 },
  };

  if (rawHighlights.length === 0) {
    return { groups: [], flat: [], counts: emptyCounts };
  }

  const parsedBlocksByScope = buildParsedBlocksByScope(lesson);
  const chapterOrder = new Map<string, number>();
  const chapterTitles = new Map<string, string>();
  (lesson.chapters ?? []).forEach((ch, idx) => {
    chapterOrder.set(ch.id, idx);
    chapterTitles.set(ch.id, ch.title);
  });

  const noteOrder = new Map<string, number>();
  const noteMeta = new Map<string, { title: string; chapterId?: string }>();
  (lesson.classNotes ?? []).forEach((note, idx) => {
    noteOrder.set(note.id, idx);
    noteMeta.set(note.id, { title: note.title, chapterId: note.chapterId });
  });

  const scopeRank = (scopeKey: string): [number, number] => {
    const scope = parseHighlightScope(scopeKey);
    if (scope.type === 'lesson') return [0, 0];
    if (scope.type === 'chapter') return [1, chapterOrder.get(scope.id) ?? 9999];
    return [2, noteOrder.get(scope.id) ?? 9999];
  };

  const chapterScoped = rawHighlights
    .filter((h) => isHighlightVisibleForChapter(h, lesson, chapterId))
    .map((h): EnrichedHighlight => {
      const scope = parseHighlightScope(h.scopeKey);
      const resolvedKind = resolveHighlightKind(h, parsedBlocksByScope);
      const blocks = parsedBlocksByScope[h.scopeKey];
      const sectionTitle =
        resolvedKind === 'text' ? findPrecedingHeadingText(blocks, h.blockIndex) : undefined;

      let sourceLabel: string | undefined;
      let resolvedChapterId: string | undefined;
      let noteId: string | undefined;

      if (scope.type === 'chapter') {
        resolvedChapterId = scope.id;
        sourceLabel = chapterTitles.get(scope.id);
      } else if (scope.type === 'note') {
        noteId = scope.id;
        const note = noteMeta.get(scope.id);
        resolvedChapterId = note?.chapterId;
        sourceLabel = note ? `جزوه: ${note.title}` : 'جزوه سر کلاس';
      }

      return {
        ...h,
        resolvedKind,
        scopeType: scope.type,
        sourceLabel,
        sectionTitle,
        chapterId: resolvedChapterId,
        noteId,
      };
    });

  chapterScoped.sort((a, b) => {
    const [aGroup, aIdx] = scopeRank(a.scopeKey);
    const [bGroup, bIdx] = scopeRank(b.scopeKey);
    if (aGroup !== bGroup) return aGroup - bGroup;
    if (aIdx !== bIdx) return aIdx - bIdx;
    if (a.blockIndex !== b.blockIndex) return a.blockIndex - b.blockIndex;
    const aItem = a.itemIndex ?? -1;
    const bItem = b.itemIndex ?? -1;
    if (aItem !== bItem) return aItem - bItem;
    if (a.startOffset !== b.startOffset) return a.startOffset - b.startOffset;
    return a.createdAt - b.createdAt;
  });

  const counts: ImportantHighlightCounts = {
    total: chapterScoped.length,
    headings: 0,
    texts: 0,
    byColor: { yellow: 0, green: 0, blue: 0, pink: 0 },
  };

  for (const h of chapterScoped) {
    if (h.resolvedKind === 'heading') counts.headings += 1;
    else counts.texts += 1;
    counts.byColor[h.color] += 1;
  }

  const filtered = chapterScoped.filter((h) => {
    if (colorFilter !== 'all' && h.color !== colorFilter) return false;
    if (kindFilter !== 'all' && h.resolvedKind !== kindFilter) return false;
    return true;
  });

  const groups: ImportantHighlightGroup[] = [];
  let currentGroup: ImportantHighlightGroup | null = null;

  for (const item of filtered) {
    if (item.resolvedKind === 'heading') {
      currentGroup = {
        id: `grp-${item.id}`,
        scopeKey: item.scopeKey,
        sourceLabel: item.sourceLabel,
        heading: item,
        items: [],
      };
      groups.push(currentGroup);
      continue;
    }

    if (currentGroup && currentGroup.scopeKey === item.scopeKey) {
      currentGroup.items.push(item);
    } else {
      currentGroup = {
        id: `grp-open-${item.id}`,
        scopeKey: item.scopeKey,
        sourceLabel: item.sourceLabel,
        heading: null,
        items: [item],
      };
      groups.push(currentGroup);
    }
  }

  return {
    groups,
    flat: filtered,
    counts,
  };
}

export function formatImportantHighlightsForClipboard(
  lesson: Lesson,
  groups: ImportantHighlightGroup[]
): string {
  const lines: string[] = [`# چیزهای مهم: ${lesson.title}`];

  for (const group of groups) {
    lines.push('');
    if (group.heading) {
      const prefix = group.sourceLabel ? ` (${group.sourceLabel})` : '';
      lines.push(`## ${group.heading.text.trim()}${prefix}`);
    } else if (group.sourceLabel) {
      lines.push(`### ${group.sourceLabel}`);
    }

    for (const item of group.items) {
      const clean = item.text.trim().replace(/\s+/g, ' ');
      if (clean) {
        lines.push(`- ${clean}`);
      }
    }
  }

  return lines.join('\n').trim();
}
