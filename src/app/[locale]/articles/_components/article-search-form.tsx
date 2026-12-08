"use client";

import type { FormEvent } from "react";
import { Search } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { trackArticleSearch } from "@/lib/analytics";

type ArticleSearchFormProps = {
  locale: string;
  query: string;
  selectedTagId?: string;
  hasActiveFilter: boolean;
  labels: {
    searchLabel: string;
    searchSubmit: string;
    searchPlaceholder: string;
    clearFilter: string;
  };
};

export function ArticleSearchForm({
  locale,
  query,
  selectedTagId,
  hasActiveFilter,
  labels,
}: ArticleSearchFormProps) {
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    const formData = new FormData(event.currentTarget);
    const rawQuery = formData.get("q");
    if (typeof rawQuery === "string") {
      trackArticleSearch(rawQuery);
    }
  }

  return (
    <form
      className="articles-index__search"
      action={`/${locale}/articles`}
      method="get"
      role="search"
      onSubmit={handleSubmit}
    >
      <label className="sr-only" htmlFor="articles-search-input">
        {labels.searchLabel}
      </label>
      <button
        className="articles-index__search-submit"
        type="submit"
        aria-label={labels.searchSubmit}
      >
        <Search size={18} aria-hidden="true" />
      </button>
      <input
        id="articles-search-input"
        key={query}
        className="articles-index__search-input"
        type="search"
        name="q"
        defaultValue={query}
        placeholder={labels.searchPlaceholder}
      />
      {selectedTagId && <input type="hidden" name="tag" value={selectedTagId} />}
      {hasActiveFilter && (
        <Link className="articles-index__search-clear" href="/articles">
          {labels.clearFilter}
        </Link>
      )}
    </form>
  );
}
