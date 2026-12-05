import crypto from "node:crypto";
import { db, mangaList } from "./database";
import { cacheLinkIcon } from "./linkMetadata";

export type AuthorCoverOrder =
  "updated" | "created" | "title" | "count" | "pages";

export interface AuthorLink {
  id: string;
  url: string;
  title: string;
  icon: string | null;
}

export interface AuthorCoverItem {
  id: string;
  title: string;
  title_zh: string;
}

export interface AuthorSummary {
  name: string;
  aliases: string[];
  links: AuthorLink[];
  coverMangaId: string | null;
  workCount: number;
  chapterCount: number;
  pageCount: number;
  latestCreated: string;
  latestUpdated: string;
  tags: string[];
  covers: AuthorCoverItem[];
}

type AuthorProfileRow = {
  name: string;
  aliases: string;
  links: string;
  cover_manga_id: string | null;
};

type VisibleManga = ReturnType<typeof mangaList>[number];

const allProfilesStatement = db.prepare(`
  SELECT name, aliases, links, cover_manga_id
  FROM author_profiles
`);

const profileByNameStatement = db.prepare(`
  SELECT name, aliases, links, cover_manga_id
  FROM author_profiles
  WHERE name = ?
`);

const upsertProfileStatement = db.prepare(`
  INSERT INTO author_profiles (name, aliases, links, cover_manga_id, updated)
  VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
  ON CONFLICT(name) DO UPDATE SET
    aliases = excluded.aliases,
    links = excluded.links,
    cover_manga_id = excluded.cover_manga_id,
    updated = CURRENT_TIMESTAMP
`);

function parseTimestamp(value: string): number {
  const normalized =
    value.includes("T") || value.endsWith("Z")
      ? value
      : `${value.replace(" ", "T")}Z`;
  const parsed = Date.parse(normalized);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function parseProfile(row?: AuthorProfileRow) {
  if (!row) {
    return {
      aliases: [] as string[],
      links: [] as AuthorLink[],
      coverMangaId: null as string | null,
    };
  }
  let aliases: string[] = [];
  let links: AuthorLink[] = [];
  try {
    const rawAliases = JSON.parse(row.aliases);
    if (Array.isArray(rawAliases)) {
      aliases = rawAliases.filter(
        (item): item is string => typeof item === "string",
      );
    }
  } catch {
    aliases = [];
  }
  try {
    const rawLinks = JSON.parse(row.links);
    if (Array.isArray(rawLinks)) {
      links = rawLinks.filter(
        (item): item is AuthorLink =>
          Boolean(item) &&
          typeof item === "object" &&
          typeof item.url === "string" &&
          typeof item.title === "string",
      );
    }
  } catch {
    links = [];
  }
  return {
    aliases,
    links,
    coverMangaId: row.cover_manga_id || null,
  };
}

function sortWorksForCoverStack(
  works: VisibleManga[],
  coverMangaId: string | null,
  order: AuthorCoverOrder,
  titleLanguage: "ja" | "zh",
): VisibleManga[] {
  const displayTitle = (item: VisibleManga) =>
    titleLanguage === "zh" && item.title_zh ? item.title_zh : item.title;

  const sorted = [...works].sort((a, b) => {
    if (order === "created") {
      return (
        parseTimestamp(b.created) - parseTimestamp(a.created) ||
        displayTitle(a).localeCompare(displayTitle(b))
      );
    }
    if (order === "title") {
      return displayTitle(a).localeCompare(displayTitle(b));
    }
    if (order === "count") {
      return (
        b.chapterCount - a.chapterCount ||
        displayTitle(a).localeCompare(displayTitle(b))
      );
    }
    if (order === "pages") {
      return (
        b.pageCount - a.pageCount ||
        displayTitle(a).localeCompare(displayTitle(b))
      );
    }
    return (
      parseTimestamp(b.updated) - parseTimestamp(a.updated) ||
      displayTitle(a).localeCompare(displayTitle(b))
    );
  });

  if (coverMangaId) {
    const pinnedIndex = sorted.findIndex((item) => item.id === coverMangaId);
    if (pinnedIndex > 0) {
      const [pinned] = sorted.splice(pinnedIndex, 1);
      sorted.unshift(pinned);
    }
  }

  return sorted;
}

function buildAuthorSummary(
  name: string,
  works: VisibleManga[],
  profile: ReturnType<typeof parseProfile>,
  coverOrder: AuthorCoverOrder,
  titleLanguage: "ja" | "zh",
): AuthorSummary {
  const visibleCoverId =
    profile.coverMangaId &&
    works.some((item) => item.id === profile.coverMangaId)
      ? profile.coverMangaId
      : null;

  const orderedWorks = sortWorksForCoverStack(
    works,
    visibleCoverId,
    coverOrder,
    titleLanguage,
  );

  let chapterCount = 0;
  let pageCount = 0;
  let latestCreated = "";
  let latestCreatedMs = -1;
  let latestUpdated = "";
  let latestUpdatedMs = -1;
  const tagSet = new Set<string>();

  for (const work of works) {
    chapterCount += work.chapterCount;
    pageCount += work.pageCount;
    const createdMs = parseTimestamp(work.created);
    if (createdMs >= latestCreatedMs) {
      latestCreatedMs = createdMs;
      latestCreated = work.created;
    }
    const updatedMs = parseTimestamp(work.updated);
    if (updatedMs >= latestUpdatedMs) {
      latestUpdatedMs = updatedMs;
      latestUpdated = work.updated;
    }
    for (const tag of work.tags) {
      tagSet.add(tag);
    }
  }

  return {
    name,
    aliases: profile.aliases,
    links: profile.links,
    coverMangaId: visibleCoverId,
    workCount: works.length,
    chapterCount,
    pageCount,
    latestCreated,
    latestUpdated,
    tags: [...tagSet],
    covers: orderedWorks.slice(0, 3).map((item) => ({
      id: item.id,
      title: item.title,
      title_zh: item.title_zh,
    })),
  };
}

export function authorList(
  userId: string,
  coverOrder: AuthorCoverOrder,
  titleLanguage: "ja" | "zh",
) {
  const visible = mangaList(userId);
  const grouped = new Map<string, VisibleManga[]>();
  let unauthoredCount = 0;

  for (const item of visible) {
    if (!item.author) {
      unauthoredCount++;
      continue;
    }
    const list = grouped.get(item.author);
    if (list) {
      list.push(item);
    } else {
      grouped.set(item.author, [item]);
    }
  }

  const profiles = new Map(
    (allProfilesStatement.all() as AuthorProfileRow[]).map((row) => [
      row.name,
      parseProfile(row),
    ]),
  );

  const authors = [...grouped.entries()].map(([name, works]) =>
    buildAuthorSummary(
      name,
      works,
      profiles.get(name) || parseProfile(),
      coverOrder,
      titleLanguage,
    ),
  );

  return { authors, unauthoredCount };
}

export function authorDetail(
  userId: string,
  name: string,
  coverOrder: AuthorCoverOrder,
  titleLanguage: "ja" | "zh",
) {
  if (!name) {
    return null;
  }
  const works = mangaList(userId).filter((item) => item.author === name);
  if (!works.length) {
    return null;
  }
  const row = profileByNameStatement.get(name) as AuthorProfileRow | undefined;
  const profile = parseProfile(row);
  const summary = buildAuthorSummary(
    name,
    works,
    profile,
    coverOrder,
    titleLanguage,
  );
  return {
    ...summary,
    manga: works,
  };
}

export function saveAuthorProfile(
  name: string,
  aliases: string[],
  links: AuthorLink[],
  coverMangaId: string | null,
) {
  const cleanAliases = [
    ...new Set(aliases.map((item) => item.trim()).filter(Boolean)),
  ];
  const cleanLinks = links.map((link) => ({
    id: link.id || crypto.randomUUID(),
    url: link.url,
    title: link.title.trim(),
    icon: link.icon || null,
  }));
  upsertProfileStatement.run(
    name,
    JSON.stringify(cleanAliases),
    JSON.stringify(cleanLinks),
    coverMangaId,
  );
  for (const link of cleanLinks) {
    if (!link.icon) {
      continue;
    }
    try {
      cacheLinkIcon(new URL(link.url), link.icon, false);
    } catch {
      // Ignore invalid URLs.
    }
  }
}
