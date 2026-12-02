import { Skeleton } from "@/components/ui/skeleton";

export function ContentTableSkeleton() {
  return (
    <div className="admin-page" aria-busy="true" aria-label="加载中">
      <Skeleton className="h-8 w-40 mb-8" />
      <div className="flex gap-4 mb-4"><Skeleton className="h-10 w-40" /><Skeleton className="h-10 w-40" /></div>
      <div className="admin-table">
        <table><thead><tr>{[0, 1, 2, 3, 4].map((column) => <th key={column}><Skeleton className="h-4 w-20" /></th>)}</tr></thead>
          <tbody>{[0, 1, 2, 3, 4].map((row) => <tr key={row}>{[0, 1, 2, 3, 4].map((column) => <td key={column}><Skeleton className="h-5 w-20" /></td>)}</tr>)}</tbody>
        </table>
      </div>
    </div>
  );
}
