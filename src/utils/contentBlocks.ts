import type { Lesson, TextHighlight } from '../types/learning';
import {
  parseInlineSegments,
  parseLessonContent,
  sanitizeExternalUrl,
  type ContentBlock,
} from './studyEngine';
import { parseHighlightScope } from './highlights';

export interface SelectionEditDraft {
  blockIndex: number;
  itemIndex?: number;
  startOffset: number;
  endOffset: number;
  text: string;
}

export interface BlockLineRange {
  startBlockIndex: number;
  endBlockIndex: number;
  startLine: number;
  endLine: number;
  rawText: string;
  blockType: ContentBlock['type'];
}

export function normalizeNewlines(raw: string): string {
  return raw.replace(/\r\n/g, '\n');
}

export function getBlockLineRange(
  content: string,
  startBlockIndex: number,
  endBlockIndex: number = startBlockIndex
): BlockLineRange | null {
  const normalized = normalizeNewlines(content);
  const lines = normalized.split('\n');
  const blocks = parseLessonContent(normalized);
  if (blocks.length === 0) return null;

  const startIdx = Math.max(0, Math.min(startBlockIndex, endBlockIndex));
  const endIdx = Math.min(blocks.length - 1, Math.max(startBlockIndex, endBlockIndex));
  if (startIdx >= blocks.length || endIdx < 0) return null;

  const first = blocks[startIdx];
  const last = blocks[endIdx];
  if (first.startLine === undefined || last.endLine === undefined) return null;

  const rawText = lines.slice(first.startLine, last.endLine + 1).join('\n');
  return {
    startBlockIndex: startIdx,
    endBlockIndex: endIdx,
    startLine: first.startLine,
    endLine: last.endLine,
    rawText,
    blockType: startIdx === endIdx ? first.type : 'paragraph',
  };
}

export function replaceLines(
  content: string,
  startLine: number,
  endLine: number,
  replacement: string
): string {
  const lines = normalizeNewlines(content).split('\n');
  const safeStart = Math.max(0, startLine);
  const safeEnd = Math.min(lines.length - 1, endLine);
  const before = lines.slice(0, safeStart);
  const after = lines.slice(safeEnd + 1);

  if (replacement.trim() === '') {
    while (before.length > 0 && before[before.length - 1].trim() === '') {
      before.pop();
    }
    while (after.length > 0 && after[0].trim() === '') {
      after.shift();
    }
    if (before.length === 0) return after.join('\n');
    if (after.length === 0) return before.join('\n');
    return [...before, '', ...after].join('\n');
  }

  const mid = normalizeNewlines(replacement).split('\n');
  return [...before, ...mid, ...after].join('\n');
}

function matchMarkdownLinkAt(
  source: string,
  pos: number
): { label: string; url: string; nextPos: number } | null {
  if (source[pos] !== '[') return null;
  if (pos > 0 && source[pos - 1] === '!') return null;
  const closeBracket = source.indexOf(']', pos + 1);
  if (closeBracket === -1 || source[closeBracket + 1] !== '(') return null;
  const label = source.slice(pos + 1, closeBracket);
  if (!label.trim()) return null;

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
}

function sliceVisiblePart(text: string, visStart: number, delStart: number, delEnd: number): string {
  const visEnd = visStart + text.length;
  if (delEnd <= visStart || delStart >= visEnd) return text;
  const keepLeft = delStart > visStart ? text.slice(0, delStart - visStart) : '';
  const keepRight = delEnd < visEnd ? text.slice(delEnd - visStart) : '';
  return keepLeft + keepRight;
}

/**
 * Deletes a range in rendered visible-text offsets from raw inline markdown text
 * while keeping surrounding **bold** and [label](url) syntax valid.
 */
export function removeVisibleRangeFromRaw(
  raw: string,
  startOffset: number,
  endOffset: number
): string {
  if (endOffset <= startOffset) return raw;

  let out = '';
  let visCursor = 0;
  let i = 0;

  while (i < raw.length) {
    // 1. Bold syntax: **...** (may wrap a link **[label](url)**)
    if (raw[i] === '*' && raw[i + 1] === '*') {
      const closeBold = raw.indexOf('**', i + 2);
      if (closeBold > i + 2) {
        const inner = raw.slice(i + 2, closeBold);
        const innerLink = matchMarkdownLinkAt(inner, 0);
        if (innerLink && innerLink.nextPos === inner.length && sanitizeExternalUrl(innerLink.url)) {
          const kept = sliceVisiblePart(innerLink.label, visCursor, startOffset, endOffset);
          visCursor += innerLink.label.length;
          if (kept.length > 0) {
            out += `**[${kept}](${innerLink.url})**`;
          }
        } else {
          const kept = sliceVisiblePart(inner, visCursor, startOffset, endOffset);
          visCursor += inner.length;
          if (kept.length > 0) {
            out += `**${kept}**`;
          }
        }
        i = closeBold + 2;
        continue;
      }
    }

    // 2. Link syntax: [label](url) or [**label**](url)
    if (raw[i] === '[') {
      const link = matchMarkdownLinkAt(raw, i);
      if (link && sanitizeExternalUrl(link.url)) {
        const isInnerBold =
          link.label.startsWith('**') &&
          link.label.endsWith('**') &&
          link.label.length > 4 &&
          !link.label.slice(2, -2).includes('**');
        const cleanLabel = isInnerBold ? link.label.slice(2, -2) : link.label;
        const kept = sliceVisiblePart(cleanLabel, visCursor, startOffset, endOffset);
        visCursor += cleanLabel.length;
        if (kept.length > 0) {
          out += isInnerBold ? `[**${kept}**](${link.url})` : `[${kept}](${link.url})`;
        }
        i = link.nextPos;
        continue;
      }
    }

    // Plain character run
    let nextSpecial = i + 1;
    while (nextSpecial < raw.length && raw[nextSpecial] !== '*' && raw[nextSpecial] !== '[') {
      nextSpecial += 1;
    }
    const plain = raw.slice(i, nextSpecial);
    out += sliceVisiblePart(plain, visCursor, startOffset, endOffset);
    visCursor += plain.length;
    i = nextSpecial;
  }

  return out
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+([.,،؛:!?؟])/g, '$1')
    .replace(/^[ \t]+|[ \t]+$/g, (m, offset, str) => {
      // Only collapse edge whitespace on single-line output
      if (!str.includes('\n')) return '';
      return offset === 0 ? '' : m;
    });
}

function getVisibleText(raw: string): string {
  return parseInlineSegments(raw).visibleText;
}

function replaceTableCellInRow(rawRowLine: string, colIdx: number, updater: (cell: string) => string): string {
  const trimmed = rawRowLine.trim();
  const hasLeadingPipe = trimmed.startsWith('|');
  const hasTrailingPipe = trimmed.endsWith('|') && !trimmed.endsWith('\\|');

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
      current += '\\|';
      idx += 1;
      continue;
    }
    if (ch === '|') {
      cells.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current);

  if (hasLeadingPipe && cells.length > 0 && cells[0].trim() === '') {
    cells.shift();
  }
  if (hasTrailingPipe && cells.length > 0 && cells[cells.length - 1].trim() === '') {
    cells.pop();
  }

  if (colIdx < 0 || colIdx >= cells.length) return rawRowLine;
  cells[colIdx] = ` ${updater(cells[colIdx].trim())} `;
  const joined = cells.map((c) => ` ${c.trim()} `).join('|');
  return `${hasLeadingPipe ? '|' : ''}${joined}${hasTrailingPipe ? '|' : ''}`;
}

export interface DeleteSelectionResult {
  nextContent: string;
  changed: boolean;
  startBlockIndex: number;
  endBlockIndex: number;
}

/**
 * Deletes the selected text drafts from the markdown content.
 * - If a whole block (paragraph, heading, blockquote, code) is selected, removes its lines cleanly.
 * - If a whole list item is selected, removes just that item (or the whole list if last item).
 * - If a partial substring is selected, deletes only that substring while preserving markdown syntax.
 */
export function removeSelectedDraftsFromContent(
  content: string,
  drafts: SelectionEditDraft[]
): DeleteSelectionResult {
  if (!drafts.length) {
    return { nextContent: content, changed: false, startBlockIndex: 0, endBlockIndex: 0 };
  }

  let working = normalizeNewlines(content);
  const blockIndices = drafts.map((d) => d.blockIndex);
  const minBlock = Math.min(...blockIndices);
  const maxBlock = Math.max(...blockIndices);

  const byBlock = new Map<number, SelectionEditDraft[]>();
  for (const d of drafts) {
    const arr = byBlock.get(d.blockIndex) ?? [];
    arr.push(d);
    byBlock.set(d.blockIndex, arr);
  }

  const orderedBlockIndices = Array.from(byBlock.keys()).sort((a, b) => b - a);
  let changed = false;

  for (const blockIndex of orderedBlockIndices) {
    const blocks = parseLessonContent(working);
    const block = blocks[blockIndex];
    if (!block || block.startLine === undefined || block.endLine === undefined) continue;

    const lines = working.split('\n');
    const blockDrafts = byBlock.get(blockIndex) ?? [];

    if (block.type === 'list') {
      const listLines = lines.slice(block.startLine, block.endLine + 1);
      const itemDrafts = [...blockDrafts]
        .filter((d) => d.itemIndex !== undefined)
        .sort((a, b) => (b.itemIndex ?? 0) - (a.itemIndex ?? 0));

      for (const draft of itemDrafts) {
        const itemIdx = draft.itemIndex!;
        if (itemIdx < 0 || itemIdx >= listLines.length) continue;
        const rawLine = listLines[itemIdx];
        const match = rawLine.match(/^(\s*(?:[-*•])\s+)(.*)$/);
        if (!match) continue;
        const [, prefix, body] = match;
        const visibleBody = getVisibleText(body);
        const isFullItem =
          draft.startOffset <= 0 && draft.endOffset >= visibleBody.length;
        if (isFullItem) {
          listLines.splice(itemIdx, 1);
          changed = true;
          continue;
        }
        const updatedBody = removeVisibleRangeFromRaw(body, draft.startOffset, draft.endOffset);
        if (updatedBody !== body) {
          changed = true;
          if (updatedBody.trim() === '') {
            listLines.splice(itemIdx, 1);
          } else {
            listLines[itemIdx] = `${prefix}${updatedBody}`;
          }
        }
      }

      working = replaceLines(working, block.startLine, block.endLine, listLines.join('\n'));
      continue;
    }

    if (block.type === 'table') {
      const colCount = block.headers?.length ?? 0;
      if (colCount === 0) continue;
      const tableLines = lines.slice(block.startLine, block.endLine + 1);
      const cellDrafts = [...blockDrafts]
        .filter((d) => d.itemIndex !== undefined)
        .sort((a, b) => (b.itemIndex ?? 0) - (a.itemIndex ?? 0));

      let tableChanged = false;
      for (const draft of cellDrafts) {
        const itemIdx = draft.itemIndex!;
        const isHeader = itemIdx < colCount;
        const rowLineIdx = isHeader ? 0 : 2 + Math.floor((itemIdx - colCount) / colCount);
        const colIdx = isHeader ? itemIdx : (itemIdx - colCount) % colCount;
        if (rowLineIdx < 0 || rowLineIdx >= tableLines.length) continue;

        tableLines[rowLineIdx] = replaceTableCellInRow(tableLines[rowLineIdx], colIdx, (cell) => {
          const updated = removeVisibleRangeFromRaw(cell, draft.startOffset, draft.endOffset);
          if (updated !== cell) tableChanged = true;
          return updated;
        });
      }

      if (tableChanged) {
        changed = true;
        working = replaceLines(working, block.startLine, block.endLine, tableLines.join('\n'));
      }
      continue;
    }

    // Merge overlapping/multiple drafts within single non-list block by taking span
    const delStart = Math.min(...blockDrafts.map((d) => d.startOffset));
    const delEnd = Math.max(...blockDrafts.map((d) => d.endOffset));

    if (block.type === 'heading') {
      const rawLine = lines[block.startLine] ?? '';
      const match = rawLine.match(/^(\s*#{1,3}\s+)(.*)$/);
      if (!match) continue;
      const [, prefix, body] = match;
      const visibleBody = getVisibleText(body);
      if (delStart <= 0 && delEnd >= visibleBody.length) {
        working = replaceLines(working, block.startLine, block.endLine, '');
        changed = true;
        continue;
      }
      const nextBody = removeVisibleRangeFromRaw(body, delStart, delEnd);
      if (nextBody !== body) {
        changed = true;
        working = replaceLines(
          working,
          block.startLine,
          block.endLine,
          nextBody.trim() === '' ? '' : `${prefix}${nextBody}`
        );
      }
      continue;
    }

    if (block.type === 'blockquote') {
      const rawQuoteLines = lines
        .slice(block.startLine, block.endLine + 1)
        .map((l) => l.trim().replace(/^>\s?/, '').trim());
      const joinedRaw = rawQuoteLines.join('\n');
      const visible = getVisibleText(joinedRaw);
      if (delStart <= 0 && delEnd >= visible.length) {
        working = replaceLines(working, block.startLine, block.endLine, '');
        changed = true;
        continue;
      }
      const updated = removeVisibleRangeFromRaw(joinedRaw, delStart, delEnd);
      if (updated !== joinedRaw) {
        changed = true;
        const rebuilt = updated
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
          .map((l) => `> ${l}`)
          .join('\n');
        working = replaceLines(working, block.startLine, block.endLine, rebuilt);
      }
      continue;
    }

    if (block.type === 'code') {
      const inner = lines.slice(block.startLine + 1, block.endLine).join('\n');
      if (delStart <= 0 && delEnd >= inner.length) {
        working = replaceLines(working, block.startLine, block.endLine, '');
        changed = true;
        continue;
      }
      const updated = inner.slice(0, Math.max(0, delStart)) + inner.slice(Math.max(0, delEnd));
      if (updated !== inner) {
        changed = true;
        if (updated.trim() === '') {
          working = replaceLines(working, block.startLine, block.endLine, '');
        } else {
          const openFence = lines[block.startLine];
          const closeFence = lines[block.endLine];
          const rebuilt =
            closeFence?.trim().startsWith('```')
              ? `${openFence}\n${updated}\n${closeFence}`
              : `${openFence}\n${updated}`;
          working = replaceLines(working, block.startLine, block.endLine, rebuilt);
        }
      }
      continue;
    }

    if (block.type === 'image') {
      working = replaceLines(working, block.startLine, block.endLine, '');
      changed = true;
      continue;
    }

    // Paragraph
    const joinedRaw = lines
      .slice(block.startLine, block.endLine + 1)
      .map((l) => l.trim())
      .join(' ');
    const visible = getVisibleText(joinedRaw);
    if (delStart <= 0 && delEnd >= visible.length) {
      working = replaceLines(working, block.startLine, block.endLine, '');
      changed = true;
      continue;
    }
    const updated = removeVisibleRangeFromRaw(joinedRaw, delStart, delEnd);
    if (updated !== joinedRaw) {
      changed = true;
      working = replaceLines(
        working,
        block.startLine,
        block.endLine,
        updated.trim() === '' ? '' : updated.trim()
      );
    }
  }

  return {
    nextContent: working,
    changed,
    startBlockIndex: minBlock,
    endBlockIndex: maxBlock,
  };
}

function getBlockPlainTexts(block: ContentBlock): string[] {
  if (block.type === 'list') {
    return (block.items ?? []).map((item) => getVisibleText(item));
  }
  if (block.type === 'table') {
    const out = (block.headers ?? []).map((h) => getVisibleText(h));
    for (const row of block.rows ?? []) {
      for (const cell of row) out.push(getVisibleText(cell));
    }
    return out;
  }
  if (block.type === 'code') {
    return [block.text ?? ''];
  }
  return [getVisibleText(block.text ?? '')];
}

/**
 * Re-anchors or prunes highlights in `scopeKey` after a block range edit/delete
 * so highlights outside the edited range never drift onto wrong paragraphs.
 */
export function reconcileHighlightsAfterEdit(
  highlights: TextHighlight[] | undefined,
  scopeKey: string,
  oldContent: string,
  nextContent: string,
  editStartBlock: number,
  editEndBlock: number
): TextHighlight[] | undefined {
  if (!highlights || highlights.length === 0) return highlights;

  const oldBlocks = parseLessonContent(normalizeNewlines(oldContent));
  const nextBlocks = parseLessonContent(normalizeNewlines(nextContent));
  const blockDelta = nextBlocks.length - oldBlocks.length;
  const searchEnd = Math.max(editStartBlock - 1, editEndBlock + blockDelta);

  const nextHighlights: TextHighlight[] = [];

  for (const h of highlights) {
    if (h.scopeKey !== scopeKey) {
      nextHighlights.push(h);
      continue;
    }

    if (h.blockIndex < editStartBlock) {
      nextHighlights.push(h);
      continue;
    }

    if (h.blockIndex > editEndBlock) {
      const shiftedIdx = h.blockIndex + blockDelta;
      if (shiftedIdx >= 0 && shiftedIdx < nextBlocks.length) {
        nextHighlights.push({ ...h, blockIndex: shiftedIdx });
      }
      continue;
    }

    // Highlight was inside the edited block range: keep only if its text still exists
    if (!h.text || !h.text.trim()) continue;
    let reanchored: TextHighlight | null = null;

    for (let bIdx = Math.max(0, editStartBlock); bIdx <= Math.min(nextBlocks.length - 1, searchEnd); bIdx += 1) {
      const blk = nextBlocks[bIdx];
      const texts = getBlockPlainTexts(blk);
      if (blk.type === 'list' || blk.type === 'table') {
        const preferredItem = h.itemIndex;
        if (preferredItem !== undefined && preferredItem < texts.length) {
          const found = texts[preferredItem].indexOf(h.text);
          if (found !== -1) {
            reanchored = {
              ...h,
              blockIndex: bIdx,
              itemIndex: preferredItem,
              startOffset: found,
              endOffset: found + h.text.length,
            };
            break;
          }
        }
        for (let iIdx = 0; iIdx < texts.length; iIdx += 1) {
          const found = texts[iIdx].indexOf(h.text);
          if (found !== -1) {
            reanchored = {
              ...h,
              blockIndex: bIdx,
              itemIndex: iIdx,
              startOffset: found,
              endOffset: found + h.text.length,
            };
            break;
          }
        }
      } else {
        const found = texts[0].indexOf(h.text);
        if (found !== -1) {
          reanchored = {
            ...h,
            blockIndex: bIdx,
            itemIndex: undefined,
            startOffset: found,
            endOffset: found + h.text.length,
          };
          break;
        }
      }
      if (reanchored) break;
    }

    if (reanchored) {
      nextHighlights.push(reanchored);
    }
  }

  return nextHighlights;
}

/**
 * Updates a lesson's content for the given scopeKey ('lesson', 'chapter:<id>', or 'note:<id>')
 * while keeping combined lesson.content and chapters[] consistent.
 */
export function applyLessonScopedContentUpdate(
  lesson: Lesson,
  scopeKey: string,
  nextContent: string,
  nextHighlights?: TextHighlight[],
  now: number = Date.now()
): Lesson {
  const scope = parseHighlightScope(scopeKey);
  const updatedHighlights = nextHighlights !== undefined ? nextHighlights : lesson.highlights;

  if (scope.type === 'note') {
    const existingNotes = lesson.classNotes ?? [];
    return {
      ...lesson,
      classNotes: existingNotes.map((n) =>
        n.id === scope.id ? { ...n, content: nextContent, updatedAt: now } : n
      ),
      highlights: updatedHighlights,
      updatedAt: now,
    };
  }

  if (scope.type === 'chapter' && lesson.chapters && lesson.chapters.length > 0) {
    const nextChapters = lesson.chapters.map((ch) =>
      ch.id === scope.id ? { ...ch, content: nextContent } : ch
    );
    const combinedContent =
      nextChapters.length === 1
        ? nextContent
        : nextChapters
            .map((ch) => {
              const body = ch.content || ch.summary;
              return `## ${ch.title}\n${body}`;
            })
            .filter(Boolean)
            .join('\n\n');
    return {
      ...lesson,
      chapters: nextChapters,
      content: combinedContent,
      highlights: updatedHighlights,
      updatedAt: now,
    };
  }

  // scope.type === 'lesson'
  if (lesson.chapters && lesson.chapters.length === 1) {
    const nextChapters = [{ ...lesson.chapters[0], content: nextContent }];
    return {
      ...lesson,
      chapters: nextChapters,
      content: nextContent,
      highlights: updatedHighlights,
      updatedAt: now,
    };
  }

  // If multi-chapter lesson is viewed in "all chapters" mode and all chapter headings remain intact
  // in order, keep each chapter's content in sync with the edited combined lesson.content.
  if (lesson.chapters && lesson.chapters.length > 1) {
    const normalized = normalizeNewlines(nextContent);
    const lines = normalized.split('\n');
    const headingLineIndices: number[] = [];
    let searchFrom = 0;
    let allMatched = true;

    for (const ch of lesson.chapters) {
      const target = `## ${ch.title}`;
      const foundAt = lines.findIndex((line, idx) => idx >= searchFrom && line.trim() === target);
      if (foundAt === -1) {
        allMatched = false;
        break;
      }
      headingLineIndices.push(foundAt);
      searchFrom = foundAt + 1;
    }

    if (allMatched && headingLineIndices[0] === 0) {
      const nextChapters = lesson.chapters.map((ch, idx) => {
        const bodyStart = headingLineIndices[idx] + 1;
        const bodyEnd =
          idx + 1 < headingLineIndices.length ? headingLineIndices[idx + 1] : lines.length;
        const body = lines.slice(bodyStart, bodyEnd).join('\n').trim();
        return { ...ch, content: body };
      });
      return {
        ...lesson,
        chapters: nextChapters,
        content: normalized,
        highlights: updatedHighlights,
        updatedAt: now,
      };
    }
  }

  return {
    ...lesson,
    content: nextContent,
    highlights: updatedHighlights,
    updatedAt: now,
  };
}
