import { useMemo, useState } from 'react';
import {
  ArrowUpLeft,
  Check,
  Copy,
  Heading,
  Highlighter,
  Trash2,
  Type,
} from 'lucide-react';
import type {
  HighlightColor,
  HighlightKind,
  Lesson,
} from '../types/learning';
import {
  buildImportantHighlightGroups,
  formatImportantHighlightsForClipboard,
  HIGHLIGHT_COLORS,
  type EnrichedHighlight,
} from '../utils/highlights';
import { toPersianDigits } from '../utils/studyEngine';

interface ImportantHighlightsPanelProps {
  lesson: Lesson;
  selectedChapterId: string | 'all';
  selectedChapterTitle?: string;
  onUpdateHighlightColor: (lessonId: string, highlightId: string, color: HighlightColor) => void;
  onUpdateHighlightKind: (lessonId: string, highlightId: string, kind: HighlightKind) => void;
  onRemoveHighlights: (lessonId: string, highlightIds: string[]) => void;
  onJumpToHighlight: (highlight: EnrichedHighlight) => void;
  onGoToLessonText: () => void;
}

export function ImportantHighlightsPanel({
  lesson,
  selectedChapterId,
  selectedChapterTitle,
  onUpdateHighlightColor,
  onUpdateHighlightKind,
  onRemoveHighlights,
  onJumpToHighlight,
  onGoToLessonText,
}: ImportantHighlightsPanelProps) {
  const [kindFilter, setKindFilter] = useState<HighlightKind | 'all'>('all');
  const [colorFilter, setColorFilter] = useState<HighlightColor | 'all'>('all');
  const [copied, setCopied] = useState(false);

  const summary = useMemo(
    () =>
      buildImportantHighlightGroups({
        lesson,
        chapterId: selectedChapterId,
        colorFilter,
        kindFilter,
      }),
    [lesson, selectedChapterId, colorFilter, kindFilter]
  );

  const handleCopyAll = async () => {
    const markdown = formatImportantHighlightsForClipboard(lesson, summary.groups);
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(markdown);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = markdown;
        textarea.setAttribute('readonly', 'true');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  };

  const resetFilters = () => {
    setKindFilter('all');
    setColorFilter('all');
  };

  const renderColorDots = (item: EnrichedHighlight) => (
    <div
      className="flex items-center gap-1"
      role="group"
      aria-label={`تغییر رنگ هایلایت ${item.text.slice(0, 20)}`}
    >
      {HIGHLIGHT_COLORS.map((swatch) => {
        const isCurrent = item.color === swatch.color;
        return (
          <button
            key={swatch.color}
            type="button"
            aria-label={`تغییر به ${swatch.label}`}
            aria-pressed={isCurrent}
            title={swatch.label}
            onClick={() => onUpdateHighlightColor(lesson.id, item.id, swatch.color)}
            className={`h-3.5 w-3.5 rounded-full ${swatch.dotClass} border border-black/15 dark:border-white/25 transition-transform hover:scale-125 cursor-pointer ${
              isCurrent
                ? 'ring-2 ring-[var(--blue)]/75 ring-offset-1 ring-offset-[var(--glass-strong)]'
                : 'opacity-65 hover:opacity-100'
            }`}
          />
        );
      })}
    </div>
  );

  if (summary.counts.total === 0) {
    return (
      <section
        data-testid="important-highlights-panel"
        aria-label="چیزهای مهم درس"
        className="glass-card-strong p-8 sm:p-12 text-center space-y-4"
      >
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--peach-tint)] text-[var(--peach-ink)]">
          <Highlighter className="h-7 w-7" />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-lg sm:text-xl font-extrabold text-[var(--ink-strong)]">
            هنوز مورد مهمی برای این {selectedChapterTitle ? 'فصل' : 'درس'} ذخیره نشده
          </h2>
          <p className="mx-auto max-w-md text-xs sm:text-sm text-[var(--muted)] leading-7">
            در متن درس یا جزوه، هر سرتیتر یا جمله‌ای را که انتخاب و هایلایت کنید خودکار اینجا می‌آید؛
            سرتیترها به‌صورت برجسته و جدا از متن نمایش داده می‌شوند.
          </p>
        </div>

        {/* Visual legend preview so user immediately sees heading vs text distinction */}
        <div className="mx-auto max-w-sm rounded-2xl border border-[var(--line)] bg-[var(--sunk)] p-4 text-right space-y-2.5">
          <div className="rounded-xl border-r-4 imp-heading-blue px-3 py-2 flex items-center gap-2">
            <Heading className="h-4 w-4 text-[var(--blue-ink)] shrink-0" />
            <span className="text-sm font-extrabold text-[var(--ink-strong)]">
              نمونه سرتیتر مهم
            </span>
          </div>
          <div className="mr-4 pr-3 border-r-2 border-[var(--line-2)]">
            <div className="rounded-lg border-r-[3px] imp-text-accent-yellow bg-[var(--glass-strong)] px-3 py-1.5 text-xs text-[var(--ink-2)]">
              نمونه متن یا نکته مهم زیر همان سرتیتر
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onGoToLessonText}
          className="btn-primary-glass inline-flex items-center gap-2 rounded-full px-6 py-2.5 text-xs sm:text-sm font-bold cursor-pointer whitespace-nowrap"
        >
          <Highlighter className="h-4 w-4" />
          <span>رفتن به متن درس و هایلایت</span>
        </button>
      </section>
    );
  }

  return (
    <section
      data-testid="important-highlights-panel"
      aria-label="چیزهای مهم درس"
      className="glass-card-strong p-5 sm:p-8 space-y-6"
    >
      <div className="max-w-[76ch] mx-auto space-y-5">
        {/* Header & Stats */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--line)] pb-4">
          <div className="space-y-1">
            <h2 className="text-lg sm:text-[21px] font-extrabold text-[var(--ink-strong)]">
              {selectedChapterTitle ? `چیزهای مهم ${selectedChapterTitle}` : 'چیزهای مهم این درس'}
            </h2>
            <p className="text-xs sm:text-sm text-[var(--muted)] tabular-nums flex flex-wrap items-center gap-2">
              <span className="font-bold text-[var(--ink-2)]">
                {toPersianDigits(summary.counts.headings)} سرتیتر
              </span>
              <span aria-hidden="true">·</span>
              <span>{toPersianDigits(summary.counts.texts)} متن مهم</span>
            </p>
          </div>

          <button
            type="button"
            data-testid="copy-important-btn"
            onClick={handleCopyAll}
            className="btn-secondary-glass inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-[var(--ok)]" />
                <span className="text-[var(--ok-ink)]">کپی شد</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span>کپی چیزهای مهم</span>
              </>
            )}
          </button>
        </div>

        {/* Kind & Color Filter Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="group"
            aria-label="فیلتر نوع مورد مهم"
            className="inline-flex items-center gap-1 rounded-xl bg-[var(--sunk)] p-1"
          >
            {(
              [
                { id: 'all', label: `همه (${toPersianDigits(summary.counts.total)})` },
                { id: 'heading', label: `سرتیترها (${toPersianDigits(summary.counts.headings)})` },
                { id: 'text', label: `متن‌ها (${toPersianDigits(summary.counts.texts)})` },
              ] as const
            ).map((opt) => {
              const isActive = kindFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`important-filter-kind-${opt.id}`}
                  aria-pressed={isActive}
                  onClick={() => setKindFilter(opt.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap tabular-nums ${
                    isActive
                      ? 'bg-[var(--glass-strong)] text-[var(--ink-strong)] shadow-sm font-bold'
                      : 'text-[var(--muted)] hover:text-[var(--ink-strong)]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div
            role="group"
            aria-label="فیلتر رنگ هایلایت"
            className="flex flex-wrap items-center gap-1.5"
          >
            <button
              type="button"
              aria-pressed={colorFilter === 'all'}
              onClick={() => setColorFilter('all')}
              className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                colorFilter === 'all'
                  ? 'bg-[var(--glass-strong)] text-[var(--ink-strong)] border border-[var(--line-2)] shadow-xs'
                  : 'text-[var(--muted)] hover:text-[var(--ink-strong)]'
              }`}
            >
              همه رنگ‌ها
            </button>
            {HIGHLIGHT_COLORS.map((swatch) => {
              const count = summary.counts.byColor[swatch.color];
              const isActive = colorFilter === swatch.color;
              return (
                <button
                  key={swatch.color}
                  type="button"
                  data-testid={`important-filter-color-${swatch.color}`}
                  aria-label={`فیلتر ${swatch.label}`}
                  aria-pressed={isActive}
                  onClick={() => setColorFilter(isActive ? 'all' : swatch.color)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold tabular-nums transition-all cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'bg-[var(--glass-strong)] text-[var(--ink-strong)] border border-[var(--line-2)] shadow-xs'
                      : count > 0
                        ? 'text-[var(--muted)] hover:bg-[var(--sunk)] hover:text-[var(--ink-strong)]'
                        : 'text-[var(--faint)] opacity-55 hover:opacity-85'
                  }`}
                >
                  <span className={`h-2.5 w-2.5 rounded-full ${swatch.dotClass}`} aria-hidden="true" />
                  <span>{toPersianDigits(count)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Grouped Outline: Distinct Heading Banners + Indented Body Text Excerpts */}
        {summary.groups.length === 0 ? (
          <div className="rounded-2xl border border-[var(--line)] bg-[var(--sunk)] p-8 text-center space-y-2.5">
            <p className="text-sm font-bold text-[var(--ink-strong)]">
              موردی با این فیلتر پیدا نشد
            </p>
            <p className="text-xs text-[var(--muted)]">
              فیلتر نوع یا رنگ را تغییر دهید تا سایر هایلایت‌ها نمایش داده شوند.
            </p>
            <button
              type="button"
              onClick={resetFilters}
              className="btn-secondary-glass mt-1 rounded-full px-4 py-1.5 text-xs font-semibold cursor-pointer"
            >
              نمایش همه موارد
            </button>
          </div>
        ) : (
          <div className="space-y-6" data-testid="important-groups-list">
            {summary.groups.map((group) => {
              const heading = group.heading;
              const openContextLabel =
                !heading && (group.sourceLabel || group.items[0]?.sectionTitle)
                  ? [group.sourceLabel, group.items[0]?.sectionTitle].filter(Boolean).join(' · ')
                  : undefined;

              return (
                <div
                  key={group.id}
                  data-testid="important-group"
                  className="space-y-3"
                >
                  {/* PROMINENT HEADING BANNER */}
                  {heading && (
                    <article
                      data-testid="important-heading-card"
                      data-highlight-kind="heading"
                      className={`rounded-2xl border border-[var(--line)] border-r-[5px] imp-heading-${heading.color} px-4 py-4 sm:px-5 sm:py-4.5 space-y-2.5 transition-shadow hover:shadow-sm`}
                    >
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <span
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-extrabold imp-badge-${heading.color}`}
                          >
                            <Heading className="h-3.5 w-3.5" />
                            <span>سرتیتر</span>
                          </span>
                          {heading.sourceLabel && (
                            <span className="text-[11px] font-medium text-[var(--muted)] truncate">
                              {heading.sourceLabel}
                            </span>
                          )}
                        </div>

                        <h3 className="text-[18px] sm:text-[20.5px] font-extrabold tracking-tight leading-snug text-[var(--ink-strong)]">
                          {heading.text}
                        </h3>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--line)]/60">
                        {renderColorDots(heading)}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            data-testid="toggle-highlight-kind-btn"
                            onClick={() => onUpdateHighlightKind(lesson.id, heading.id, 'text')}
                            title="تبدیل به متن معمولی"
                            className="inline-flex items-center gap-1 rounded-lg bg-[var(--glass-strong)] border border-[var(--line)] px-2 py-1 text-[11px] font-semibold text-[var(--muted)] hover:text-[var(--ink-strong)] cursor-pointer whitespace-nowrap"
                          >
                            <Type className="h-3 w-3" />
                            <span>متن کن</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onJumpToHighlight(heading)}
                            aria-label={`رفتن به سرتیتر ${heading.text}`}
                            title="مشاهده در متن درس"
                            className="inline-flex items-center gap-1 rounded-lg bg-[var(--glass-strong)] border border-[var(--line)] px-2 py-1 text-[11px] font-semibold text-[var(--blue-ink)] hover:bg-[var(--blue-tint)] cursor-pointer whitespace-nowrap"
                          >
                            <ArrowUpLeft className="h-3 w-3" />
                            <span className="hidden sm:inline">در متن</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemoveHighlights(lesson.id, [heading.id])}
                            aria-label={`حذف سرتیتر ${heading.text}`}
                            title="حذف هایلایت"
                            className="inline-flex items-center justify-center rounded-lg p-1 text-[var(--danger)] hover:bg-[var(--danger-tint)] cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </article>
                  )}

                  {/* Subtle context header for ungrouped body excerpts */}
                  {openContextLabel && (
                    <p className="text-xs font-semibold text-[var(--muted)] px-1 flex items-center gap-1.5">
                      <span className="h-1.5 w-1.5 rounded-full bg-[var(--line-2)]" aria-hidden="true" />
                      <span>{openContextLabel}</span>
                    </p>
                  )}

                  {/* BODY TEXT EXCERPTS (clearly nested under heading banner when present) */}
                  {group.items.length > 0 && (
                    <div
                      className={
                        heading
                          ? 'mr-2.5 sm:mr-5 pr-3.5 sm:pr-5 border-r-2 border-[var(--line-2)] space-y-2.5'
                          : 'space-y-2.5'
                      }
                    >
                      {group.items.map((item) => {
                        const swatchMeta = HIGHLIGHT_COLORS.find((s) => s.color === item.color);
                        const showInlineSection =
                          !heading &&
                          item.sectionTitle &&
                          item.sectionTitle !== group.items[0]?.sectionTitle;

                        return (
                          <article
                            key={item.id}
                            data-testid="important-text-card"
                            data-highlight-kind="text"
                            className={`rounded-xl border border-[var(--line)] border-r-[3px] imp-text-accent-${item.color} bg-[var(--sunk)] px-4 py-3 space-y-2.5 transition-colors hover:bg-[var(--glass)]`}
                          >
                            {showInlineSection && (
                              <p className="text-[11px] font-medium text-[var(--faint)]">
                                {item.sectionTitle}
                              </p>
                            )}

                            <p className="text-[14px] sm:text-[14.5px] font-normal leading-8 text-[var(--ink-2)] whitespace-pre-line">
                              {item.text}
                            </p>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[var(--line)]/70">
                              <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--muted)]">
                                <span className="inline-flex items-center gap-1.5 font-medium">
                                  <span
                                    className={`h-2 w-2 rounded-full ${swatchMeta?.dotClass ?? 'bg-amber-400'}`}
                                    aria-hidden="true"
                                  />
                                  <span>متن</span>
                                </span>
                                {!heading && !openContextLabel && item.sourceLabel && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>{item.sourceLabel}</span>
                                  </>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-2">
                                {renderColorDots(item)}
                                <button
                                  type="button"
                                  data-testid="toggle-highlight-kind-btn"
                                  onClick={() =>
                                    onUpdateHighlightKind(lesson.id, item.id, 'heading')
                                  }
                                  title="تبدیل به سرتیتر مهم"
                                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--glass-strong)] border border-[var(--line)] px-2 py-0.5 text-[11px] font-semibold text-[var(--muted)] hover:text-[var(--ink-strong)] cursor-pointer whitespace-nowrap"
                                >
                                  <Heading className="h-3 w-3" />
                                  <span>سرتیتر کن</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onJumpToHighlight(item)}
                                  aria-label={`رفتن به متن ${item.text.slice(0, 24)}`}
                                  title="مشاهده در متن درس"
                                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--glass-strong)] border border-[var(--line)] px-2 py-0.5 text-[11px] font-semibold text-[var(--blue-ink)] hover:bg-[var(--blue-tint)] cursor-pointer whitespace-nowrap"
                                >
                                  <ArrowUpLeft className="h-3 w-3" />
                                  <span className="hidden sm:inline">در متن</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onRemoveHighlights(lesson.id, [item.id])}
                                  aria-label={`حذف هایلایت ${item.text.slice(0, 24)}`}
                                  title="حذف هایلایت"
                                  className="inline-flex items-center justify-center rounded-lg p-1 text-[var(--danger)] hover:bg-[var(--danger-tint)] cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
