import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, Heading, Highlighter, Pencil, RotateCcw, Trash2, Type, X } from 'lucide-react';
import type {
  FontSizePreference,
  HighlightColor,
  HighlightKind,
  TextHighlight,
} from '../types/learning';
import { parseInlineSegments, parseLessonContent } from '../utils/studyEngine';
import {
  getBlockLineRange,
  reconcileHighlightsAfterEdit,
  removeSelectedDraftsFromContent,
  replaceLines,
  type BlockLineRange,
  type SelectionEditDraft,
} from '../utils/contentBlocks';
import { HIGHLIGHT_COLORS } from '../utils/highlights';

interface LessonContentRendererProps {
  content: string;
  fontSize: FontSizePreference;
  headingIdPrefix?: string;
  scopeKey?: string;
  highlights?: TextHighlight[];
  onAddHighlights?: (highlights: TextHighlight[]) => void;
  onUpdateHighlightColor?: (highlightId: string, color: HighlightColor) => void;
  onUpdateHighlightKind?: (highlightId: string, kind: HighlightKind) => void;
  onRemoveHighlights?: (highlightIds: string[]) => void;
  onChangeContent?: (nextContent: string, nextHighlights?: TextHighlight[]) => void;
}

interface HighlightDraft {
  blockIndex: number;
  itemIndex?: number;
  startOffset: number;
  endOffset: number;
  text: string;
  detectedKind: HighlightKind;
}

interface FloatingToolbarState {
  mode: 'selection' | 'mark';
  top: number;
  left: number;
  arrowOffset: number;
  placement: 'above' | 'below';
  drafts: HighlightDraft[];
  editDrafts: SelectionEditDraft[];
  overlappingIds: string[];
  selectedKind: HighlightKind;
  activeMark?: TextHighlight;
}

interface InlineEditState extends BlockLineRange {
  draftText: string;
  initialSelectionText: string;
}

interface UndoDeleteState {
  prevContent: string;
  prevHighlights: TextHighlight[];
  label: string;
}

const HIGHLIGHT_SWATCHES = HIGHLIGHT_COLORS;


function resolveBlockHighlights(
  visibleText: string,
  rawHighlights: TextHighlight[]
): TextHighlight[] {
  if (!rawHighlights.length || !visibleText) return [];

  const resolved: TextHighlight[] = [];
  for (const h of rawHighlights) {
    if (
      h.startOffset >= 0 &&
      h.endOffset <= visibleText.length &&
      h.startOffset < h.endOffset &&
      visibleText.slice(h.startOffset, h.endOffset) === h.text
    ) {
      resolved.push(h);
      continue;
    }

    if (h.text && h.text.trim().length > 0) {
      const idx = visibleText.indexOf(h.text);
      if (idx !== -1) {
        resolved.push({
          ...h,
          startOffset: idx,
          endOffset: idx + h.text.length,
        });
      }
    }
  }

  resolved.sort((a, b) => a.startOffset - b.startOffset);

  const nonOverlapping: TextHighlight[] = [];
  let lastEnd = 0;
  for (const h of resolved) {
    if (h.startOffset < lastEnd) continue;
    nonOverlapping.push(h);
    lastEnd = h.endOffset;
  }
  return nonOverlapping;
}

function renderInlineFormatting(
  text: string,
  rawHighlights: TextHighlight[],
  onClickHighlight?: (hl: TextHighlight, rect: DOMRect) => void
) {
  const { segments, visibleText } = parseInlineSegments(text);
  const blockHighlights = resolveBlockHighlights(visibleText, rawHighlights);

  return segments.map((seg, segIdx) => {
    const overlapping = blockHighlights.filter(
      (h) => h.endOffset > seg.start && h.startOffset < seg.end
    );

    const children =
      overlapping.length === 0
        ? seg.visible
        : (() => {
            const nodes: Array<ReturnType<typeof Fragment> | string> = [];
            let cursor = seg.start;

            overlapping.forEach((hl, hlIdx) => {
              const overlapStart = Math.max(seg.start, hl.startOffset);
              const overlapEnd = Math.min(seg.end, hl.endOffset);

              if (overlapStart > cursor) {
                nodes.push(
                  <Fragment key={`t-${segIdx}-${hlIdx}`}>
                    {seg.visible.slice(cursor - seg.start, overlapStart - seg.start)}
                  </Fragment>
                );
              }

              const sliceText = seg.visible.slice(
                overlapStart - seg.start,
                overlapEnd - seg.start
              );
              nodes.push(
                <mark
                  key={`m-${segIdx}-${hl.id}-${hlIdx}`}
                  data-highlight-id={hl.id}
                  data-highlight-color={hl.color}
                  data-highlight-kind={hl.kind}
                  onClick={(e) => {
                    if (!onClickHighlight) return;
                    const sel = window.getSelection();
                    if (sel && !sel.isCollapsed) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                    onClickHighlight(hl, rect);
                  }}
                  className={`darsnegar-mark darsnegar-mark-${hl.color}${
                    hl.kind === 'heading' ? ' darsnegar-mark-heading' : ''
                  }`}
                >
                  {sliceText}
                </mark>
              );

              cursor = overlapEnd;
            });

            if (cursor < seg.end) {
              nodes.push(
                <Fragment key={`tail-${segIdx}`}>
                  {seg.visible.slice(cursor - seg.start)}
                </Fragment>
              );
            }

            return nodes;
          })();

    if (seg.href) {
      return (
        <a
          key={segIdx}
          href={seg.href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => {
            const sel = window.getSelection();
            if (sel && !sel.isCollapsed) {
              e.preventDefault();
            }
          }}
          className={`inline text-[var(--blue-ink)] underline decoration-[var(--blue)]/55 underline-offset-4 hover:text-[var(--blue)] hover:decoration-[var(--blue)] transition-colors select-text ${
            seg.bold ? 'font-bold' : 'font-medium'
          }`}
        >
          {children}
        </a>
      );
    }

    if (seg.bold) {
      return (
        <strong key={segIdx} className="font-bold text-[var(--ink-strong)]">
          {children}
        </strong>
      );
    }

    return <span key={segIdx}>{children}</span>;
  });
}

function getSelectionAnchorRect(range: Range): DOMRect | null {
  const clientRects = Array.from(range.getClientRects()).filter(
    (r) => r.width > 0.5 && r.height > 0.5
  );
  if (clientRects.length === 0) {
    const fallback = range.getBoundingClientRect();
    return fallback.width > 0 || fallback.height > 0 ? fallback : null;
  }

  // Anchor above the top-most selected line (merging fragments on the same top line)
  let minTop = clientRects[0].top;
  for (const r of clientRects) {
    if (r.top < minTop) minTop = r.top;
  }

  const topLineRects = clientRects.filter((r) => Math.abs(r.top - minTop) <= 8);
  const left = Math.min(...topLineRects.map((r) => r.left));
  const right = Math.max(...topLineRects.map((r) => r.right));
  const top = Math.min(...topLineRects.map((r) => r.top));
  const bottom = Math.max(...topLineRects.map((r) => r.bottom));

  return new DOMRect(left, top, Math.max(right - left, 1), Math.max(bottom - top, 1));
}

function getToolbarCoords(rect: DOMRect): {
  top: number;
  left: number;
  arrowOffset: number;
  placement: 'above' | 'below';
} {
  const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const anchorX = rect.left + rect.width / 2;
  const halfMargin = 260;
  const clampedLeft =
    viewportW > halfMargin * 2
      ? Math.min(Math.max(anchorX, halfMargin), viewportW - halfMargin)
      : viewportW / 2;
  const arrowOffset = Math.max(-200, Math.min(200, anchorX - clampedLeft));
  const placeAbove = rect.top > 72;
  const top = placeAbove ? rect.top - 10 : rect.bottom + 10;
  return {
    top,
    left: clampedLeft,
    arrowOffset,
    placement: placeAbove ? 'above' : 'below',
  };
}

export function LessonContentRenderer({
  content,
  fontSize,
  headingIdPrefix = 'lesson-sec',
  scopeKey = 'lesson',
  highlights = [],
  onAddHighlights,
  onUpdateHighlightColor,
  onUpdateHighlightKind,
  onRemoveHighlights,
  onChangeContent,
}: LessonContentRendererProps) {
  const blocks = useMemo(() => parseLessonContent(content), [content]);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const [toolbar, setToolbar] = useState<FloatingToolbarState | null>(null);
  const [editing, setEditing] = useState<InlineEditState | null>(null);
  const [undoState, setUndoState] = useState<UndoDeleteState | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const undoTimerRef = useRef<number | null>(null);
  const editingInitRef = useRef<string | null>(null);
  const canHighlight = Boolean(onAddHighlights);
  const canEdit = Boolean(onChangeContent);
  const hasSelectionTools = canHighlight || canEdit;

  const scopedHighlights = useMemo(
    () => highlights.filter((h) => h.scopeKey === scopeKey),
    [highlights, scopeKey]
  );

  const proseSizeClass =
    fontSize === 'small'
      ? 'text-[14.5px] leading-[1.85]'
      : fontSize === 'large'
        ? 'text-[17px] leading-[2.05]'
        : 'text-[15.5px] leading-[1.95]';

  const handleCopy = async (code: string, index: number) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedIndex(index);
      window.setTimeout(() => setCopiedIndex(null), 1800);
    } catch {
      // Clipboard unavailable in restricted contexts
    }
  };

  const showUndoToast = useCallback((prevContent: string, prevHighlights: TextHighlight[], label: string) => {
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
    }
    setUndoState({ prevContent, prevHighlights, label });
    undoTimerRef.current = window.setTimeout(() => {
      setUndoState(null);
      undoTimerRef.current = null;
    }, 7000);
  }, []);

  const dismissUndoToast = useCallback(() => {
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    setUndoState(null);
  }, []);

  const handleUndoDelete = useCallback(() => {
    if (!undoState || !onChangeContent) return;
    onChangeContent(undoState.prevContent, undoState.prevHighlights);
    dismissUndoToast();
  }, [undoState, onChangeContent, dismissUndoToast]);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current !== null) {
        window.clearTimeout(undoTimerRef.current);
      }
    };
  }, []);

  const evaluateSelection = useCallback(() => {
    if (!hasSelectionTools || editing) return;
    const container = containerRef.current;
    if (!container) return;

    const activeEl = document.activeElement;
    if (activeEl && (activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'INPUT')) {
      setToolbar((prev) => (prev?.mode === 'selection' ? null : prev));
      return;
    }

    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      setToolbar((prev) => (prev?.mode === 'selection' ? null : prev));
      return;
    }

    const range = sel.getRangeAt(0);
    if (!range.toString().trim()) {
      setToolbar((prev) => (prev?.mode === 'selection' ? null : prev));
      return;
    }

    const extractDrafts = (selector: string) => {
      const els = container.querySelectorAll<HTMLElement>(selector);
      const collected: HighlightDraft[] = [];

      els.forEach((blockEl) => {
        if (!range.intersectsNode(blockEl)) return;

        const fullText = blockEl.textContent ?? '';
        if (!fullText) return;

        let startOffset = 0;
        if (blockEl.contains(range.startContainer)) {
          const preStart = document.createRange();
          preStart.selectNodeContents(blockEl);
          preStart.setEnd(range.startContainer, range.startOffset);
          startOffset = preStart.cloneContents().textContent?.length ?? 0;
        }

        let endOffset = fullText.length;
        if (blockEl.contains(range.endContainer)) {
          const preEnd = document.createRange();
          preEnd.selectNodeContents(blockEl);
          preEnd.setEnd(range.endContainer, range.endOffset);
          endOffset = preEnd.cloneContents().textContent?.length ?? 0;
        }

        if (endOffset <= startOffset) return;

        const slice = fullText.slice(startOffset, endOffset);
        if (!slice.trim()) return;

        const rawBlock = blockEl.dataset.hlBlock ?? blockEl.dataset.editBlock;
        if (rawBlock === undefined) return;
        const blockIndex = Number(rawBlock);
        const rawItem = blockEl.dataset.hlItem;
        const itemIndex = rawItem !== undefined ? Number(rawItem) : undefined;
        const detectedKind: HighlightKind =
          blockEl.dataset.hlKind === 'heading' ? 'heading' : 'text';

        collected.push({
          blockIndex,
          itemIndex,
          startOffset,
          endOffset,
          text: slice,
          detectedKind,
        });
      });

      return collected;
    };

    const drafts = canHighlight ? extractDrafts('[data-hl-block]') : [];
    const editDrafts: SelectionEditDraft[] = canEdit
      ? extractDrafts('[data-hl-block], [data-edit-block]').map((d) => ({
          blockIndex: d.blockIndex,
          itemIndex: d.itemIndex,
          startOffset: d.startOffset,
          endOffset: d.endOffset,
          text: d.text,
        }))
      : [];

    if (drafts.length === 0 && editDrafts.length === 0) {
      setToolbar((prev) => (prev?.mode === 'selection' ? null : prev));
      return;
    }

    const rect = getSelectionAnchorRect(range);
    if (!rect) return;

    const overlappingIds = Array.from(
      new Set(
        scopedHighlights
          .filter((hl) =>
            drafts.some(
              (d) =>
                d.blockIndex === hl.blockIndex &&
                (d.itemIndex ?? -1) === (hl.itemIndex ?? -1) &&
                hl.endOffset > d.startOffset &&
                hl.startOffset < d.endOffset
            )
          )
          .map((hl) => hl.id)
      )
    );

    const selectedKind: HighlightKind =
      drafts.length > 0 && drafts.every((d) => d.detectedKind === 'heading')
        ? 'heading'
        : 'text';

    const coords = getToolbarCoords(rect);
    setToolbar({
      mode: 'selection',
      ...coords,
      drafts,
      editDrafts,
      overlappingIds,
      selectedKind,
    });
  }, [hasSelectionTools, canHighlight, canEdit, editing, scopedHighlights]);

  useEffect(() => {
    setToolbar(null);
  }, [content, scopeKey]);

  useEffect(() => {
    setEditing(null);
    dismissUndoToast();
  }, [scopeKey, dismissUndoToast]);

  useEffect(() => {
    if (!editing) {
      editingInitRef.current = null;
      return;
    }
    const key = `${scopeKey}:${editing.startLine}:${editing.endLine}`;
    if (editingInitRef.current === key) return;
    editingInitRef.current = key;

    const el = editorTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(el.scrollHeight, 88)}px`;
    el.focus();

    const needle = editing.initialSelectionText.trim();
    if (needle.length >= 2) {
      const idx = editing.draftText.indexOf(needle);
      if (idx !== -1) {
        el.setSelectionRange(idx, idx + needle.length);
        return;
      }
    }
    const end = el.value.length;
    el.setSelectionRange(end, end);
  }, [editing, scopeKey]);

  useEffect(() => {
    if (!hasSelectionTools) return;

    let selectionTimer: number | null = null;
    const handleSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        if (selectionTimer !== null) window.clearTimeout(selectionTimer);
        setToolbar((prev) => (prev?.mode === 'selection' ? null : prev));
        return;
      }
      if (selectionTimer !== null) window.clearTimeout(selectionTimer);
      selectionTimer = window.setTimeout(() => {
        evaluateSelection();
      }, 140);
    };

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-highlight-toolbar]')) return;
      if (target?.closest('[data-highlight-id]')) return;
      setToolbar((prev) => (prev?.mode === 'mark' ? null : prev));
    };

    const handleScroll = () => {
      setToolbar((prev) => {
        if (!prev) return null;
        if (prev.mode === 'mark') return null;
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
        const rect = getSelectionAnchorRect(sel.getRangeAt(0));
        if (!rect || rect.bottom < 0 || rect.top > window.innerHeight) return null;
        return { ...prev, ...getToolbarCoords(rect) };
      });
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setToolbar(null);
      }
    };

    document.addEventListener('selectionchange', handleSelectionChange);
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, { passive: true, capture: true });

    return () => {
      if (selectionTimer !== null) window.clearTimeout(selectionTimer);
      document.removeEventListener('selectionchange', handleSelectionChange);
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, { capture: true });
    };
  }, [hasSelectionTools, evaluateSelection]);

  const handleApplyHighlight = (color: HighlightColor) => {
    if (!toolbar) return;

    if (toolbar.mode === 'mark' && toolbar.activeMark) {
      onUpdateHighlightColor?.(toolbar.activeMark.id, color);
      setToolbar(null);
      return;
    }

    if (!onAddHighlights || toolbar.drafts.length === 0) return;

    const now = Date.now();
    const created: TextHighlight[] = toolbar.drafts.map((d, idx) => ({
      id: `hl-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      scopeKey,
      blockIndex: d.blockIndex,
      itemIndex: d.itemIndex,
      startOffset: d.startOffset,
      endOffset: d.endOffset,
      text: d.text,
      color,
      kind: toolbar.selectedKind,
      createdAt: now,
    }));

    onAddHighlights(created);
    window.getSelection()?.removeAllRanges();
    setToolbar(null);
  };

  const handleToggleToolbarKind = (nextKind: HighlightKind) => {
    if (!toolbar) return;
    if (toolbar.mode === 'mark' && toolbar.activeMark) {
      onUpdateHighlightKind?.(toolbar.activeMark.id, nextKind);
      setToolbar({
        ...toolbar,
        selectedKind: nextKind,
        activeMark: { ...toolbar.activeMark, kind: nextKind },
      });
      return;
    }
    setToolbar({ ...toolbar, selectedKind: nextKind });
  };

  const handleDeleteHighlight = () => {
    if (!toolbar || !onRemoveHighlights) return;
    if (toolbar.mode === 'mark' && toolbar.activeMark) {
      onRemoveHighlights([toolbar.activeMark.id]);
      setToolbar(null);
      return;
    }
    if (toolbar.overlappingIds.length > 0) {
      onRemoveHighlights(toolbar.overlappingIds);
      window.getSelection()?.removeAllRanges();
      setToolbar(null);
    }
  };

  const handleStartInlineEdit = () => {
    if (!toolbar || !canEdit || toolbar.editDrafts.length === 0) return;
    const indices = toolbar.editDrafts.map((d) => d.blockIndex);
    const range = getBlockLineRange(content, Math.min(...indices), Math.max(...indices));
    if (!range) return;

    const initialSelectionText =
      toolbar.editDrafts.length === 1 ? toolbar.editDrafts[0].text : '';

    window.getSelection()?.removeAllRanges();
    setToolbar(null);
    setEditing({
      ...range,
      draftText: range.rawText,
      initialSelectionText,
    });
  };

  const handleSaveInlineEdit = () => {
    if (!editing || !onChangeContent) return;
    const nextContent = replaceLines(content, editing.startLine, editing.endLine, editing.draftText);
    const isDeleted = editing.draftText.trim() === '';
    if (nextContent !== content) {
      const nextHighlights = reconcileHighlightsAfterEdit(
        highlights,
        scopeKey,
        content,
        nextContent,
        editing.startBlockIndex,
        editing.endBlockIndex
      );
      if (isDeleted) {
        showUndoToast(content, highlights, 'بخش انتخاب‌شده حذف شد.');
      }
      onChangeContent(nextContent, nextHighlights);
    }
    setEditing(null);
  };

  const handleDeleteEditingBlock = () => {
    if (!editing || !onChangeContent) return;
    const nextContent = replaceLines(content, editing.startLine, editing.endLine, '');
    if (nextContent !== content) {
      const nextHighlights = reconcileHighlightsAfterEdit(
        highlights,
        scopeKey,
        content,
        nextContent,
        editing.startBlockIndex,
        editing.endBlockIndex
      );
      showUndoToast(content, highlights, 'بخش انتخاب‌شده حذف شد.');
      onChangeContent(nextContent, nextHighlights);
    }
    setEditing(null);
  };

  const handleDeleteSelectedText = () => {
    if (!toolbar || !onChangeContent || toolbar.editDrafts.length === 0) return;
    const res = removeSelectedDraftsFromContent(content, toolbar.editDrafts);
    window.getSelection()?.removeAllRanges();
    setToolbar(null);
    if (!res.changed || res.nextContent === content) return;

    const nextHighlights = reconcileHighlightsAfterEdit(
      highlights,
      scopeKey,
      content,
      res.nextContent,
      res.startBlockIndex,
      res.endBlockIndex
    );
    showUndoToast(content, highlights, 'متن انتخاب‌شده حذف شد.');
    onChangeContent(res.nextContent, nextHighlights);
  };

  const handleClickExistingMark = useCallback(
    (hl: TextHighlight, rect: DOMRect) => {
      if (!canHighlight || editing) return;
      const inferredKind: HighlightKind =
        hl.kind === 'heading' || hl.kind === 'text'
          ? hl.kind
          : hl.itemIndex === undefined && blocks[hl.blockIndex]?.type === 'heading'
            ? 'heading'
            : 'text';
      const coords = getToolbarCoords(rect);
      setToolbar({
        mode: 'mark',
        ...coords,
        drafts: [],
        editDrafts: [],
        overlappingIds: [hl.id],
        selectedKind: inferredKind,
        activeMark: hl,
      });
    },
    [canHighlight, blocks, editing]
  );

  const renderInlineEditor = (headingId?: string) => {
    if (!editing) return null;
    const isCodeBlock = editing.blockType === 'code';
    const isMultiBlock = editing.endBlockIndex > editing.startBlockIndex;
    return (
      <div
        key={`inline-editor-${editing.startLine}`}
        id={headingId}
        data-testid="inline-content-editor"
        className="scroll-mt-6 rounded-2xl border border-[var(--blue)]/55 bg-[var(--sunk)] p-3.5 sm:p-4 space-y-3 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-bold text-[var(--blue-ink)]">
            <Pencil className="h-3.5 w-3.5" />
            <span>{isMultiBlock ? 'ویرایش بخش‌های انتخاب‌شده' : 'ویرایش بخش انتخاب‌شده'}</span>
          </span>
          <span className="hidden sm:inline text-[11px] text-[var(--muted)]">
            Ctrl+Enter برای ذخیره · Esc برای انصراف
          </span>
        </div>

        <textarea
          ref={editorTextareaRef}
          data-testid="inline-content-textarea"
          dir={isCodeBlock ? 'ltr' : 'rtl'}
          rows={3}
          value={editing.draftText}
          onChange={(e) => {
            const el = e.currentTarget;
            el.style.height = 'auto';
            el.style.height = `${Math.max(el.scrollHeight, 88)}px`;
            setEditing({ ...editing, draftText: el.value });
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              setEditing(null);
            } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              handleSaveInlineEdit();
            }
          }}
          className={`glass-field w-full p-3.5 resize-y focus:outline-none ${
            isCodeBlock ? 'font-mono-code text-[13px] leading-6' : proseSizeClass
          }`}
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="inline-editor-save-btn"
              onClick={handleSaveInlineEdit}
              className="btn-primary-glass inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-bold cursor-pointer whitespace-nowrap"
            >
              <Check className="h-3.5 w-3.5" />
              <span>ذخیره</span>
            </button>
            <button
              type="button"
              data-testid="inline-editor-cancel-btn"
              onClick={() => setEditing(null)}
              className="btn-secondary-glass inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <X className="h-3.5 w-3.5" />
              <span>انصراف</span>
            </button>
          </div>

          <button
            type="button"
            data-testid="inline-editor-delete-btn"
            onClick={handleDeleteEditingBlock}
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-[var(--danger)] hover:bg-[var(--danger-tint)] transition-colors cursor-pointer whitespace-nowrap"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>حذف این بخش</span>
          </button>
        </div>
      </div>
    );
  };

  if (blocks.length === 0) {
    return (
      <p className="text-sm text-[var(--muted)]">
        هنوز متنی برای این درس ثبت نشده است. می‌توانید از بخش ویرایش، متن درس را اضافه کنید.
      </p>
    );
  }

  let headingCounter = 0;

  return (
    <div
      ref={containerRef}
      onMouseUp={() => window.setTimeout(evaluateSelection, 10)}
      onTouchEnd={() => window.setTimeout(evaluateSelection, 60)}
      onKeyUp={() => window.setTimeout(evaluateSelection, 10)}
      className="space-y-4 relative"
    >
      {blocks.map((block, index) => {
        if (block.type === 'heading') {
          const headingId = `${headingIdPrefix}-${headingCounter}`;
          headingCounter += 1;
          if (editing && index >= editing.startBlockIndex && index <= editing.endBlockIndex) {
            return index === editing.startBlockIndex ? renderInlineEditor(headingId) : null;
          }
          const hlForHeading = scopedHighlights.filter(
            (h) => h.blockIndex === index && h.itemIndex === undefined
          );
          return (
            <h3
              key={index}
              id={headingId}
              className="scroll-mt-6 pt-5 pb-2 border-b border-[var(--line)] flex items-center gap-2.5 text-[17.5px] sm:text-[19px] font-extrabold tracking-tight text-[var(--ink-strong)] first:pt-0"
            >
              <span
                className="h-2 w-2 rounded-full bg-[var(--blue)] shrink-0"
                aria-hidden="true"
              />
              <span data-hl-block={index} data-hl-kind="heading">
                {renderInlineFormatting(
                  block.text ?? '',
                  hlForHeading.map((h) =>
                    h.kind ? h : { ...h, kind: 'heading' as const }
                  ),
                  canHighlight ? handleClickExistingMark : undefined
                )}
              </span>
            </h3>
          );
        }

        if (editing && index >= editing.startBlockIndex && index <= editing.endBlockIndex) {
          return index === editing.startBlockIndex ? renderInlineEditor() : null;
        }

        if (block.type === 'code') {
          const isCopied = copiedIndex === index;
          return (
            <div
              key={index}
              dir="ltr"
              className="overflow-hidden rounded-2xl border border-[var(--line-2)] bg-[var(--code-bg)] text-[var(--code-ink)]"
            >
              <div className="flex items-center justify-between border-b border-white/10 px-4 py-2 text-xs text-slate-300">
                <span className="font-mono-code">{block.language ?? 'code'}</span>
                <button
                  type="button"
                  onClick={() => handleCopy(block.text ?? '', index)}
                  aria-label="کپی کردن کد"
                  className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-slate-200 hover:bg-white/10 transition-colors cursor-pointer"
                >
                  {isCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{isCopied ? 'کپی شد' : 'کپی'}</span>
                </button>
              </div>
              <pre className="overflow-x-auto p-4 text-[13px] leading-6 font-mono-code">
                <code data-edit-block={index}>{block.text}</code>
              </pre>
            </div>
          );
        }

        if (block.type === 'blockquote') {
          const hlForQuote = scopedHighlights.filter(
            (h) => h.blockIndex === index && h.itemIndex === undefined
          );
          return (
            <blockquote
              key={index}
              data-hl-block={index}
              className="rounded-2xl border border-[var(--line)] bg-[var(--sunk)] px-4 py-3 text-xs sm:text-[13.5px] leading-7 text-[var(--muted)]"
            >
              {renderInlineFormatting(
                block.text ?? '',
                hlForQuote,
                canHighlight ? handleClickExistingMark : undefined
              )}
            </blockquote>
          );
        }

        if (block.type === 'image' && block.src) {
          return (
            <figure key={index} dir="rtl" className="my-5 space-y-2 text-right">
              <img
                src={block.src}
                alt={block.alt || 'تصویر درس'}
                loading="lazy"
                referrerPolicy="no-referrer"
                className="block max-w-full h-auto rounded-2xl border border-[var(--line)] bg-[var(--sunk)] shadow-sm"
              />
              {block.alt && (
                <figcaption className="text-xs text-[var(--muted)] leading-6 text-right px-1">
                  {block.alt}
                </figcaption>
              )}
            </figure>
          );
        }

        if (block.type === 'table' && block.headers && block.headers.length > 0) {
          const colCount = block.headers.length;
          return (
            <div
              key={index}
              dir="rtl"
              className="my-4 w-full overflow-x-auto rounded-2xl border border-[var(--line-2)] bg-[var(--glass)]"
            >
              <table className="w-full min-w-[420px] border-collapse text-right text-xs sm:text-sm select-text">
                <thead>
                  <tr className="border-b border-[var(--line-2)] bg-[var(--sunk)]">
                    {block.headers.map((headerCell, colIdx) => {
                      const hlForCell = scopedHighlights.filter(
                        (h) => h.blockIndex === index && h.itemIndex === colIdx
                      );
                      return (
                        <th
                          key={colIdx}
                          scope="col"
                          data-hl-block={index}
                          data-hl-item={colIdx}
                          className="px-3.5 py-2.5 font-bold text-[var(--ink-strong)] border-l border-[var(--line)] last:border-l-0 align-top"
                        >
                          {renderInlineFormatting(
                            headerCell,
                            hlForCell,
                            canHighlight ? handleClickExistingMark : undefined
                          )}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {(block.rows ?? []).map((row, rowIdx) => (
                    <tr
                      key={rowIdx}
                      className="transition-colors hover:bg-[var(--sunk)]/60"
                    >
                      {row.map((cell, colIdx) => {
                        const cellItemIdx = colCount + rowIdx * colCount + colIdx;
                        const hlForCell = scopedHighlights.filter(
                          (h) => h.blockIndex === index && h.itemIndex === cellItemIdx
                        );
                        return (
                          <td
                            key={colIdx}
                            data-hl-block={index}
                            data-hl-item={cellItemIdx}
                            className="px-3.5 py-2.5 text-[var(--ink-2)] leading-7 border-l border-[var(--line)] last:border-l-0 align-top"
                          >
                            {renderInlineFormatting(
                              cell,
                              hlForCell,
                              canHighlight ? handleClickExistingMark : undefined
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        if (block.type === 'list') {
          return (
            <ul
              key={index}
              className={`space-y-2.5 pr-5 list-disc marker:text-[var(--blue)] text-[var(--ink-2)] ${proseSizeClass}`}
            >
              {block.items?.map((item, idx) => {
                const hlForItem = scopedHighlights.filter(
                  (h) => h.blockIndex === index && h.itemIndex === idx
                );
                return (
                  <li key={idx} data-hl-block={index} data-hl-item={idx}>
                    {renderInlineFormatting(
                      item,
                      hlForItem,
                      canHighlight ? handleClickExistingMark : undefined
                    )}
                  </li>
                );
              })}
            </ul>
          );
        }

        const hlForPara = scopedHighlights.filter(
          (h) => h.blockIndex === index && h.itemIndex === undefined
        );
        return (
          <p key={index} data-hl-block={index} className={`text-[var(--ink-2)] ${proseSizeClass}`}>
            {renderInlineFormatting(
              block.text ?? '',
              hlForPara,
              canHighlight ? handleClickExistingMark : undefined
            )}
          </p>
        );
      })}

      {/* Floating Selection Popover Above Selection (Portaled to body so backdrop-filter parents never shift fixed coords) */}
      {toolbar &&
        hasSelectionTools &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            data-highlight-toolbar
            data-testid="selection-highlight-toolbar"
            role="toolbar"
            aria-label="ابزار ویرایش و هایلایت متن"
            onMouseDown={(e) => e.preventDefault()}
            onPointerDown={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              top: `${toolbar.top}px`,
              left: `${toolbar.left}px`,
              transform:
                toolbar.placement === 'above' ? 'translate(-50%, -100%)' : 'translate(-50%, 0)',
            }}
            className="z-[70] pointer-events-auto"
          >
            <div className="relative flex flex-wrap sm:flex-nowrap items-center justify-center gap-1.5 w-max max-w-[calc(100vw-24px)] rounded-2xl sm:rounded-full border border-[var(--glass-border)] bg-[var(--nav-puck)] px-2.5 py-1.5 shadow-[0_12px_28px_-8px_var(--sh)] backdrop-blur-xl animate-[puck-pop_180ms_cubic-bezier(0.16,1,0.3,1)]">
              {canHighlight && (toolbar.mode === 'mark' || toolbar.drafts.length > 0) && (
                <>
                  {/* Heading vs Body Text mode toggle */}
                  <div
                    role="group"
                    aria-label="نوع هایلایت"
                    className="flex items-center rounded-full bg-[var(--sunk)] p-0.5"
                  >
                    <button
                      type="button"
                      data-testid="highlight-kind-heading-btn"
                      aria-pressed={toolbar.selectedKind === 'heading'}
                      onClick={() => handleToggleToolbarKind('heading')}
                      title="ثبت به عنوان سرتیتر مهم"
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                        toolbar.selectedKind === 'heading'
                          ? 'bg-[var(--ink-strong)] text-[var(--bg)] shadow-xs'
                          : 'text-[var(--muted)] hover:text-[var(--ink-strong)]'
                      }`}
                    >
                      <Heading className="h-3 w-3" />
                      <span>سرتیتر</span>
                    </button>
                    <button
                      type="button"
                      data-testid="highlight-kind-text-btn"
                      aria-pressed={toolbar.selectedKind === 'text'}
                      onClick={() => handleToggleToolbarKind('text')}
                      title="ثبت به عنوان متن مهم"
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                        toolbar.selectedKind === 'text'
                          ? 'bg-[var(--ink-strong)] text-[var(--bg)] shadow-xs'
                          : 'text-[var(--muted)] hover:text-[var(--ink-strong)]'
                      }`}
                    >
                      <Type className="h-3 w-3" />
                      <span>متن</span>
                    </button>
                  </div>

                  <span className="h-4 w-px bg-[var(--line-2)]" aria-hidden="true" />

                  {toolbar.mode === 'selection' && (
                    <button
                      type="button"
                      data-testid="highlight-selection-btn"
                      onClick={() => handleApplyHighlight('yellow')}
                      className="inline-flex items-center gap-1 rounded-full bg-[var(--blue-tint)] px-2.5 py-1 text-xs font-bold text-[var(--blue-ink)] hover:bg-[var(--blue)] hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Highlighter className="h-3.5 w-3.5" />
                      <span>هایلایت</span>
                    </button>
                  )}

                  <div className="flex items-center gap-1 px-0.5">
                    {HIGHLIGHT_SWATCHES.map((swatch) => {
                      const isActiveColor =
                        toolbar.mode === 'mark' && toolbar.activeMark?.color === swatch.color;
                      return (
                        <button
                          key={swatch.color}
                          type="button"
                          data-testid={`highlight-color-${swatch.color}-btn`}
                          aria-label={swatch.label}
                          title={swatch.label}
                          onClick={() => handleApplyHighlight(swatch.color)}
                          className={`h-5 w-5 rounded-full ${swatch.dotClass} border border-black/15 dark:border-white/25 transition-transform hover:scale-110 cursor-pointer ${
                            isActiveColor ? 'ring-2 ring-[var(--ink-strong)] ring-offset-1' : ''
                          }`}
                        />
                      );
                    })}
                  </div>

                  {(toolbar.mode === 'mark' || toolbar.overlappingIds.length > 0) &&
                    onRemoveHighlights && (
                      <>
                        <span className="h-4 w-px bg-[var(--line-2)]" aria-hidden="true" />
                        <button
                          type="button"
                          data-testid="remove-highlight-btn"
                          onClick={handleDeleteHighlight}
                          aria-label="حذف هایلایت"
                          title="حذف هایلایت"
                          className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold text-[var(--danger)] hover:bg-[var(--danger-tint)] transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>{toolbar.mode === 'selection' && canEdit ? 'لغو هایلایت' : 'حذف'}</span>
                        </button>
                      </>
                    )}
                </>
              )}

              {toolbar.mode === 'selection' && canEdit && toolbar.editDrafts.length > 0 && (
                <>
                  {canHighlight && toolbar.drafts.length > 0 && (
                    <span className="h-4 w-px bg-[var(--line-2)]" aria-hidden="true" />
                  )}
                  <button
                    type="button"
                    data-testid="edit-selection-btn"
                    onClick={handleStartInlineEdit}
                    title="ویرایش این بخش در همین محیط"
                    className="inline-flex items-center gap-1 rounded-full bg-[var(--sunk)] px-2.5 py-1 text-xs font-bold text-[var(--ink-strong)] hover:bg-[var(--blue-tint)] hover:text-[var(--blue-ink)] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>ویرایش</span>
                  </button>
                  <button
                    type="button"
                    data-testid="delete-selection-text-btn"
                    onClick={handleDeleteSelectedText}
                    aria-label="حذف متن انتخاب‌شده"
                    title="حذف متن انتخاب‌شده"
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold text-[var(--danger)] hover:bg-[var(--danger-tint)] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>حذف متن</span>
                  </button>
                </>
              )}

              <span
                aria-hidden="true"
                style={{
                  left: `calc(50% + ${toolbar.arrowOffset}px)`,
                }}
                className={`pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 rotate-45 border-[var(--glass-border)] bg-[var(--nav-puck)] ${
                  toolbar.placement === 'above'
                    ? '-bottom-[5px] border-b border-r'
                    : '-top-[5px] border-t border-l'
                }`}
              />
            </div>
          </div>,
          document.body
        )}

      {/* Undo toast after inline text/block deletion */}
      {undoState &&
        canEdit &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="status"
            aria-live="polite"
            data-testid="content-undo-toast"
            className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-[75] flex items-center gap-3 rounded-full border border-[var(--glass-border)] bg-[var(--nav-puck)] px-4 py-2 text-xs font-semibold text-[var(--ink-strong)] shadow-[0_14px_30px_-8px_var(--sh)] backdrop-blur-xl animate-[puck-pop_180ms_cubic-bezier(0.16,1,0.3,1)]"
          >
            <span className="whitespace-nowrap">{undoState.label}</span>
            <button
              type="button"
              data-testid="content-undo-btn"
              onClick={handleUndoDelete}
              className="inline-flex items-center gap-1 rounded-full bg-[var(--blue-tint)] px-3 py-1 font-bold text-[var(--blue-ink)] hover:bg-[var(--blue)] hover:text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="h-3 w-3" />
              <span>بازگردانی</span>
            </button>
            <button
              type="button"
              onClick={dismissUndoToast}
              aria-label="بستن اعلان"
              className="inline-flex h-6 w-6 items-center justify-center rounded-full text-[var(--muted)] hover:bg-[var(--sunk)] hover:text-[var(--ink-strong)] cursor-pointer shrink-0"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>,
          document.body
        )}
    </div>
  );
}
