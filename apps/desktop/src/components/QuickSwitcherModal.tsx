import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { CornerDownLeft, FilePlus, FileText, Search, X } from 'lucide-react';
import type { SearchHit, VaultIndexer } from '@git-notes/core';

interface QuickSwitcherModalProps {
  indexer: VaultIndexer;
  isOpen: boolean;
  onClose: () => void;
  onSelectNote: (path: string) => void;
  onCreateNote: (title: string) => void;
}

/**
 * Cmd/Ctrl+K palette: full-text search over the VaultIndexer, arrow-key
 * navigation, Enter to open, and one-key creation when nothing matches.
 */
export function QuickSwitcherModal({
  indexer,
  isOpen,
  onClose,
  onSelectNote,
  onCreateNote,
}: QuickSwitcherModalProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  // Focus input and reset state whenever opened. `isOpen` is also part of the
  // results memo so reopening refreshes the list from the index.
  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [isOpen]);

  const results: SearchHit[] = useMemo(() => {
    if (!isOpen) return [];
    if (!query.trim()) return indexer.listAllNotes(15);
    return indexer.search(query, 15);
  }, [query, indexer, isOpen]);

  const trimmedQuery = query.trim();
  const hasExactTitleMatch = results.some(
    (result) => result.title.toLowerCase() === trimmedQuery.toLowerCase()
  );
  const showCreateOption = trimmedQuery.length > 0 && !hasExactTitleMatch;
  const totalItems = results.length + (showCreateOption ? 1 : 0);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  if (!isOpen) return null;

  const handleConfirm = (index: number) => {
    if (index < results.length) {
      const hit = results[index];
      if (hit) {
        onSelectNote(hit.path);
        onClose();
      }
    } else if (showCreateOption) {
      onCreateNote(trimmedQuery);
      onClose();
    }
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setSelectedIndex((previous) =>
        totalItems > 0 ? (previous + 1) % totalItems : 0
      );
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setSelectedIndex((previous) =>
        totalItems > 0 ? (previous - 1 + totalItems) % totalItems : 0
      );
    } else if (event.key === 'Enter') {
      event.preventDefault();
      handleConfirm(selectedIndex);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 px-4 pt-[14vh] backdrop-blur-[1px]"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        onKeyDown={handleKeyDown}
        className="flex w-full max-w-xl flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl"
      >
        {/* Search input */}
        <div className="flex items-center gap-3 border-b border-border px-4 py-3.5">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find or create a note..."
            className="flex-1 rounded-sm bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="rounded p-1 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
          <kbd className="rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
            ESC
          </kbd>
        </div>

        {/* Results */}
        <div className="max-h-80 overflow-y-auto overscroll-contain py-1.5">
          {results.length === 0 && !showCreateOption ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              No notes in vault yet. Type a name to create one.
            </div>
          ) : null}

          {results.map((hit, index) => {
            const isSelected = index === selectedIndex;
            return (
              <button
                key={hit.path}
                type="button"
                title={hit.path}
                onMouseEnter={() => setSelectedIndex(index)}
                onClick={() => handleConfirm(index)}
                className={`flex w-full items-start justify-between gap-3 px-4 py-2.5 text-left transition-colors ${
                  isSelected ? 'bg-sidebar' : 'hover:bg-muted'
                }`}
              >
                <div className="flex min-w-0 items-start gap-2.5">
                  <FileText className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-heading">
                      {hit.title}
                    </div>
                    <div className="mt-0.5 truncate text-xs text-muted-foreground">
                      {trimmedQuery ? hit.snippet : hit.path}
                    </div>
                  </div>
                </div>

                {isSelected ? (
                  <CornerDownLeft className="mt-1 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                ) : null}
              </button>
            );
          })}

          {/* Create option */}
          {showCreateOption ? (
            <button
              type="button"
              onMouseEnter={() => setSelectedIndex(results.length)}
              onClick={() => handleConfirm(results.length)}
              className={`flex w-full items-center justify-between gap-3 border-t border-border/60 px-4 py-2.5 text-left ${
                selectedIndex === results.length
                  ? 'bg-sidebar'
                  : 'hover:bg-muted'
              }`}
            >
              <div className="flex items-center gap-2.5 text-sm text-foreground">
                <FilePlus className="h-4 w-4 shrink-0 text-primary" />
                <span>
                  Create note{' '}
                  <strong className="font-semibold">&quot;{trimmedQuery}&quot;</strong>
                </span>
              </div>
              <span className="font-mono text-[11px] text-muted-foreground">Enter ↵</span>
            </button>
          ) : null}
        </div>

        {/* Keyboard legend */}
        <div className="flex items-center gap-4 border-t border-border bg-muted px-4 py-2 text-[11px] text-muted-foreground">
          <span>↑↓ Navigate</span>
          <span>↵ Open / Create</span>
          <span>Esc Close</span>
        </div>
      </div>
    </div>
  );
}
