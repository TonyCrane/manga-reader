import { Link } from "react-router-dom";
import { BookOpen, Users } from "lucide-react";
import { saveLibraryView, type LibraryView } from "../lib/libraryView";

export function LibraryViewSwitch({ active }: { active: LibraryView }) {
  return (
    <div
      className="library-view-switch"
      role="navigation"
      aria-label="书架视图切换"
    >
      <Link
        to="/"
        replace
        className={active === "works" ? "active" : undefined}
        aria-current={active === "works" ? "page" : undefined}
        onClick={() => saveLibraryView("works")}
      >
        <BookOpen size={15} aria-hidden="true" />
        <span>作品</span>
      </Link>
      <Link
        to="/authors"
        replace
        className={active === "authors" ? "active" : undefined}
        aria-current={active === "authors" ? "page" : undefined}
        onClick={() => saveLibraryView("authors")}
      >
        <Users size={15} aria-hidden="true" />
        <span>作者</span>
      </Link>
    </div>
  );
}
