import type { ReactNode } from "react";
import { PenLine } from "lucide-react";
import { type VaultFile, fileName, statusOf } from "@/lib/vault";
import { cn } from "@/lib/utils";

export function ChangeGroup({
  title,
  files,
  onOpen,
  onShowDiff,
  diffPath,
  headerAction,
}: {
  title: string;
  files: VaultFile[];
  onOpen: (path: string) => void;
  onShowDiff: (path: string) => void;
  diffPath?: string | null;
  headerAction?: ReactNode;
}) {
  return (
    <section className="px-1.5 pt-1">
      <div className="flex h-6 items-center justify-between px-2">
        <h3 className="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
          {title} <span className="font-mono">{files.length}</span>
        </h3>
        {headerAction}
      </div>
      {files.length === 0 ? (
        <p className="px-2 py-1 text-xs text-muted-foreground">Working tree clean.</p>
      ) : (
        <ul>
          {files.map((f) => {
            const status = statusOf(f);
            const diffing = f.path === diffPath;
            return (
              <li
                key={f.path}
                className={cn(
                  "group flex h-7 items-center gap-1 rounded-md pr-1 hover:bg-sidebar-accent",
                  diffing && "bg-sidebar-accent",
                )}
              >
                {/* Primary action: view the uncommitted diff (VS Code-style
                    SCM navigation); editing stays one click away. */}
                <button
                  type="button"
                  onClick={() => onShowDiff(f.path)}
                  aria-label={`Diff ${f.path}`}
                  aria-current={diffing || undefined}
                  title="View diff"
                  className="flex h-full min-w-0 flex-1 items-center gap-2 pl-2 text-left"
                >
                  <span className="min-w-0 truncate text-[13px]">{fileName(f.path)}</span>
                  <span className="min-w-0 truncate text-[11px] text-muted-foreground">
                    {f.path.includes("/") ? f.path.split("/").slice(0, -1).join("/") : ""}
                  </span>
                </button>
                <span
                  className={cn(
                    "w-3 font-mono text-[10px]",
                    status === "modified" ? "text-modified" : "text-added",
                  )}
                >
                  {status === "modified" ? "M" : "U"}
                </span>
                <button
                  type="button"
                  aria-label={`Edit ${f.path}`}
                  title="Edit note"
                  onClick={() => onOpen(f.path)}
                  className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <PenLine className="size-3.5" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
