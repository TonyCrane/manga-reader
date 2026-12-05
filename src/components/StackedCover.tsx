import { Layers, Users } from "lucide-react";
import type { AuthorCoverItem } from "../types";

export function StackedCover({
  covers,
  authorName,
  workCount,
  size = "card",
  priority = false,
  showOverlay = true,
}: {
  covers: AuthorCoverItem[];
  authorName: string;
  workCount?: number;
  size?: "card" | "hero";
  priority?: boolean;
  showOverlay?: boolean;
}) {
  const stack = covers.slice(0, 3);
  const layers = Math.max(1, stack.length);

  return (
    <div
      className={`author-cover-stack author-cover-stack-${size}`}
      data-layers={layers}
    >
      {stack.length >= 3 && (
        <div className="stack-card stack-back" aria-hidden="true">
          <img
            src={`/api/manga/${stack[2].id}/cover?size=small`}
            alt=""
            loading="lazy"
            decoding="async"
          />
        </div>
      )}
      {stack.length >= 2 && (
        <div className="stack-card stack-middle" aria-hidden="true">
          <img
            src={`/api/manga/${stack[1].id}/cover?size=small`}
            alt=""
            loading={priority ? "eager" : "lazy"}
            decoding="async"
          />
        </div>
      )}
      <div className="stack-card stack-front">
        {stack[0] ? (
          <img
            src={`/api/manga/${stack[0].id}/cover?size=small`}
            alt={`${authorName} 作品封面`}
            loading={priority ? "eager" : "lazy"}
            decoding="async"
            fetchPriority={priority ? "high" : "auto"}
          />
        ) : (
          <div className="stack-placeholder" aria-hidden="true">
            <Users size={28} />
          </div>
        )}
        {typeof workCount === "number" && size === "card" && (
          <span className="stack-count-badge" aria-hidden="true">
            <Layers size={12} />
            {workCount} 部
          </span>
        )}
        {showOverlay && size === "card" && (
          <span className="cover-open" aria-hidden="true">
            <Users size={18} />
            查看作品
          </span>
        )}
      </div>
    </div>
  );
}
