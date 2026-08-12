export type ListItem = {
  id: string;
  title: string;
  detail: string;
  status?: string;
};

type ListHeadingProps = {
  title: string;
  meta: string;
};

type ItemListProps = {
  items: ListItem[];
  onSelect?: (id: string) => void;
  selectedId?: string | null;
};

export function ListHeading({ title, meta }: ListHeadingProps) {
  return (
    <div className="list-heading">
      <h2>{title}</h2>
      <span>{meta}</span>
    </div>
  );
}

export function ItemList({ items, onSelect, selectedId }: ItemListProps) {
  return (
    <ul className="item-list">
      {items.map((item) => {
        const content = (
          <>
            <span className="item-title">{item.title}</span>
            <div className="item-meta">
              <span className="item-detail">{item.detail}</span>
              {item.status ? (
                <span className="item-status" data-status={item.status}>
                  {item.status}
                </span>
              ) : null}
            </div>
          </>
        );

        const className = [
          "item-row",
          selectedId === item.id ? "item-row-selected" : "",
        ]
          .filter(Boolean)
          .join(" ");

        return (
          <li key={item.id}>
            {onSelect ? (
              <button
                type="button"
                className={className}
                onClick={() => onSelect(item.id)}
              >
                {content}
              </button>
            ) : (
              <div className={className}>{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
