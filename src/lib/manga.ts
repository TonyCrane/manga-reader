import { parseTimestamp } from "./dates";
import type { LibrarySort, Manga } from "../types";

export type TitleLanguage = "ja" | "zh";

export function libraryTitle(
  manga: Pick<Manga, "title" | "title_zh">,
  language: TitleLanguage,
) {
  return language === "zh" && manga.title_zh ? manga.title_zh : manga.title;
}

export function authorPath(name: string) {
  return `/authors/${encodeURIComponent(name)}`;
}

export function normalizedQuery(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase().trim();
}

export function filterAndSortManga(
  manga: Manga[],
  options: {
    search: string;
    author?: string;
    untagged: boolean;
    selectedTags: string[];
    sort: LibrarySort;
    ascending: boolean;
    titleLanguage: TitleLanguage;
  },
) {
  const query = normalizedQuery(options.search);
  const direction = options.ascending ? 1 : -1;

  return manga
    .filter((item) => {
      if (query) {
        const haystack = [
          item.title,
          item.title_zh,
          item.author,
          ...(item.authorAliases || []),
        ];
        if (
          !haystack.some((value) =>
            value ? normalizedQuery(value).includes(query) : false,
          )
        ) {
          return false;
        }
      }
      if (options.author && item.author !== options.author) {
        return false;
      }
      if (options.untagged && item.tags.length > 0) {
        return false;
      }
      return options.selectedTags.every((tag) => item.tags.includes(tag));
    })
    .sort((a, b) => {
      const compareTitle = () =>
        libraryTitle(a, options.titleLanguage).localeCompare(
          libraryTitle(b, options.titleLanguage),
        );
      if (options.sort === "count") {
        return direction * (a.chapterCount - b.chapterCount) || compareTitle();
      }
      if (options.sort === "pages") {
        return direction * (a.pageCount - b.pageCount) || compareTitle();
      }
      if (options.sort === "author") {
        if (!a.author) {
          return b.author ? 1 : compareTitle();
        }
        if (!b.author) {
          return -1;
        }
        return direction * a.author.localeCompare(b.author) || compareTitle();
      }
      if (options.sort === "created") {
        return (
          direction * (parseTimestamp(a.created) - parseTimestamp(b.created)) ||
          compareTitle()
        );
      }
      if (options.sort === "updated") {
        return (
          direction * (parseTimestamp(a.updated) - parseTimestamp(b.updated)) ||
          compareTitle()
        );
      }
      return direction * compareTitle();
    });
}
