import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Search,
  Users,
  X,
} from "lucide-react";
import { LibraryViewSwitch } from "../components/LibraryViewSwitch";
import { StackedCover } from "../components/StackedCover";
import { TagInput } from "../components/TagInput";
import { useAccount } from "../context/AccountContext";
import { api, json } from "../lib/api";
import { parseTimestamp } from "../lib/dates";
import { saveLibraryView } from "../lib/libraryView";
import { authorPath, normalizedQuery } from "../lib/manga";
import { authorsRouteState } from "../lib/navigation";
import type { AuthorSort, AuthorsResponse, AuthorSummary } from "../types";

type AuthorsBrowserState = {
  search: string;
  tags: string[];
  scrollY?: number;
};

const browserStates = new Map<string, AuthorsBrowserState>();

const nameCollator = new Intl.Collator("zh-CN", {
  numeric: true,
  sensitivity: "base",
});

export function Authors() {
  const { user, setUser } = useAccount();
  const remembered = browserStates.get(user.id);
  const restoreScrollY = useRef(remembered?.scrollY ?? null);
  const [authors, setAuthors] = useState<AuthorSummary[]>([]);
  const [unauthoredCount, setUnauthoredCount] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState(remembered?.search || "");
  const [selectedTags, setSelectedTags] = useState<string[]>(
    remembered?.tags || [],
  );
  const [sort, setSort] = useState<AuthorSort>(user.authorSort);
  const [ascending, setAscending] = useState(user.authorAscending);

  useEffect(() => {
    api<AuthorsResponse>("/authors")
      .then((data) => {
        setAuthors(data.authors);
        setUnauthoredCount(data.unauthoredCount);
      })
      .catch((loadError) => setError((loadError as Error).message))
      .finally(() => setLoaded(true));
  }, [user.authorCoverOrder, user.titleLanguage]);

  useLayoutEffect(() => {
    if (!loaded || restoreScrollY.current === null) {
      return;
    }
    const scrollY = restoreScrollY.current;
    restoreScrollY.current = null;
    window.scrollTo(0, scrollY);
    const current = browserStates.get(user.id);
    if (current?.scrollY === scrollY) {
      browserStates.set(user.id, { ...current, scrollY: undefined });
    }
  }, [loaded, user.id]);

  const tags = useMemo(
    () => [...new Set(authors.flatMap((author) => author.tags))],
    [authors],
  );

  const filtered = useMemo(() => {
    const query = normalizedQuery(search);
    const direction = ascending ? 1 : -1;
    return authors
      .filter((author) => {
        if (query) {
          const candidates = [author.name, ...author.aliases];
          if (
            !candidates.some((item) => normalizedQuery(item).includes(query))
          ) {
            return false;
          }
        }
        return selectedTags.every((tag) => author.tags.includes(tag));
      })
      .sort((a, b) => {
        const byName = () => nameCollator.compare(a.name, b.name);
        if (sort === "works") {
          return direction * (a.workCount - b.workCount) || byName();
        }
        if (sort === "chapters") {
          return direction * (a.chapterCount - b.chapterCount) || byName();
        }
        if (sort === "pages") {
          return direction * (a.pageCount - b.pageCount) || byName();
        }
        if (sort === "created") {
          return (
            direction *
              (parseTimestamp(a.latestCreated) -
                parseTimestamp(b.latestCreated)) || byName()
          );
        }
        if (sort === "updated") {
          return (
            direction *
              (parseTimestamp(a.latestUpdated) -
                parseTimestamp(b.latestUpdated)) || byName()
          );
        }
        return direction * byName();
      });
  }, [authors, search, selectedTags, sort, ascending]);

  function saveState(overrides: Partial<AuthorsBrowserState> = {}) {
    browserStates.set(user.id, {
      search,
      tags: selectedTags,
      ...overrides,
    });
  }

  function changeSearch(value: string) {
    setSearch(value);
    saveState({ search: value });
  }

  function changeSelectedTags(value: string[]) {
    setSelectedTags(value);
    saveState({ tags: value });
  }

  function saveSort(nextSort: AuthorSort, nextAscending: boolean) {
    setSort(nextSort);
    setAscending(nextAscending);
    setUser({
      ...user,
      authorSort: nextSort,
      authorAscending: nextAscending,
    });
    void api(
      "/account/preferences",
      json("PATCH", {
        authorSort: nextSort,
        authorAscending: nextAscending,
      }),
    ).catch((saveError) => setError((saveError as Error).message));
  }

  return (
    <>
      <section className="page-heading library-heading">
        <div className="library-heading-main">
          <h1>
            我的书架<span className="count">{authors.length}</span>
          </h1>
          <LibraryViewSwitch active="authors" />
        </div>
        {user.isAdmin && (
          <div className="page-actions">
            <Link
              className="soft-button"
              to="/settings/system"
              state={authorsRouteState}
            >
              管理导入
              <ArrowUpRight size={17} />
            </Link>
          </div>
        )}
      </section>

      <div className="library-toolbar author-toolbar">
        <div className="input-icon search">
          <Search size={19} />
          <input
            type="search"
            aria-label="搜索作者名称或别名"
            placeholder="搜索作者名称或别名"
            enterKeyHint="search"
            autoCapitalize="none"
            autoCorrect="off"
            value={search}
            onChange={(event) => changeSearch(event.target.value)}
          />
          {search && (
            <button
              className="icon"
              aria-label="清除搜索"
              onClick={() => changeSearch("")}
            >
              <X size={16} />
            </button>
          )}
        </div>
        <div className="filters">
          <TagInput
            label="按作品标签筛选作者"
            placeholder="按作品标签筛选"
            options={tags}
            value={selectedTags}
            onChange={changeSelectedTags}
          />
        </div>
      </div>

      <div className="section-title">
        <span>
          全部作者 <small>{filtered.length} 位作者</small>
        </span>
        <div className="sort-controls">
          <select
            aria-label="作者排序"
            value={sort}
            onChange={(event) =>
              saveSort(event.target.value as AuthorSort, ascending)
            }
          >
            <option value="name">名称排序</option>
            <option value="works">作品数量</option>
            <option value="chapters">总话数</option>
            <option value="pages">总页数</option>
            <option value="created">最近导入</option>
            <option value="updated">最近更新</option>
          </select>
          <button
            className="icon"
            aria-label={ascending ? "升序，切换为降序" : "降序，切换为升序"}
            title={ascending ? "升序" : "降序"}
            onClick={() => saveSort(sort, !ascending)}
          >
            {ascending ? <ArrowUp size={18} /> : <ArrowDown size={18} />}
          </button>
        </div>
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {!loaded ? (
        <div className="loading">正在整理作者…</div>
      ) : filtered.length ? (
        <>
          <div className="manga-grid author-grid">
            {filtered.map((author, index) => (
              <Link
                key={author.name}
                className="manga-card author-card"
                to={authorPath(author.name)}
                state={authorsRouteState}
                onClick={() => saveState({ scrollY: window.scrollY })}
              >
                <article>
                  <StackedCover
                    covers={author.covers}
                    authorName={author.name}
                    workCount={author.workCount}
                    priority={index < 6}
                  />
                  <h3>{author.name}</h3>
                  <p className="author-card-meta">
                    {author.workCount} 部作品<span> · </span>
                    {author.chapterCount} 话
                  </p>
                  {author.aliases.length > 0 && (
                    <p
                      className="author-card-aliases"
                      title={author.aliases.join(" / ")}
                    >
                      {author.aliases.join(" / ")}
                    </p>
                  )}
                </article>
              </Link>
            ))}
          </div>
          {unauthoredCount > 0 && !search && !selectedTags.length && (
            <p className="author-unauthored-note">
              另有 {unauthoredCount} 部作品未填写作者，可在
              <Link to="/" replace onClick={() => saveLibraryView("works")}>
                作品视图
              </Link>
              查看。
            </p>
          )}
        </>
      ) : (
        <div className="empty">
          <Users size={40} />
          <h2>{authors.length ? "没有找到相关作者" : "暂无作者信息"}</h2>
          <p>
            {authors.length
              ? "试试其他作者名称、别名或标签。"
              : unauthoredCount > 0
                ? `当前书架有 ${unauthoredCount} 部未填写作者的作品，可在作品详情中补充作者。`
                : user.isAdmin
                  ? "在系统设置中管理导入目录与可见用户。"
                  : "暂无已授权的漫画。"}
          </p>
          {unauthoredCount > 0 && !authors.length && (
            <Link
              className="primary"
              to="/"
              replace
              onClick={() => saveLibraryView("works")}
            >
              前往作品视图
            </Link>
          )}
        </div>
      )}
    </>
  );
}
