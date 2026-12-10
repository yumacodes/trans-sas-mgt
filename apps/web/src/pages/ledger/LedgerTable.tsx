import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** Plain report-style table used across the Accounting pages. */
export interface LedgerColumn<T> {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  align?: 'right';
  className?: string;
}

export function LedgerTable<T>({
  caption,
  columns,
  rows,
  rowKey,
  footer,
  rowClassName,
}: {
  caption: string;
  columns: LedgerColumn<T>[];
  rows: T[];
  rowKey: (row: T, index: number) => string;
  footer?: ReactNode[][];
  rowClassName?: (row: T) => string | undefined;
}) {
  const cellClass = (c: { align?: 'right'; className?: string }) =>
    cn('px-2.5 py-2.5 text-ink [overflow-wrap:anywhere] xl:px-4', c.align === 'right' && 'text-right tabular whitespace-nowrap', c.className);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-border/70">
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                className={cn(
                  'px-2.5 py-2 text-[11px] font-medium uppercase tracking-[0.09em] text-ink-subtle xl:px-4',
                  c.align === 'right' ? 'text-right' : 'text-left',
                )}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={rowKey(row, i)} className={cn('border-b border-border/40 last:border-0', rowClassName?.(row))}>
              {columns.map((c) => (
                <td key={c.key} className={cellClass(c)}>
                  {c.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {footer && footer.length > 0 && (
          <tfoot>
            {footer.map((cells, i) => (
              <tr key={i} className="border-t border-border bg-surface-muted/60 font-semibold">
                {cells.map((cell, j) => (
                  <td key={j} className={cellClass(columns[j] ?? {})}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tfoot>
        )}
      </table>
    </div>
  );
}
