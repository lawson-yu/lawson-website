import { ArrowDown } from "lucide-react";

export function WorksBrowseLink({ label }: { label: string }) {
  return (
    <a className="works-browse" href="#works-grid">
      {label}
      <ArrowDown aria-hidden="true" size={17} />
    </a>
  );
}
