type SortOption = {
  id: string;
  label: string;
};

type SortBarProps = {
  label: string;
  options: readonly SortOption[];
  activeSort: string;
  onSortChange: (id: string) => void;
};

export function SortBar({
  label,
  options,
  activeSort,
  onSortChange,
}: SortBarProps) {
  return (
    <div className="sort-bar">
      <span>{label}</span>
      <div className="sort-options" role="group" aria-label={label}>
        {options.map((option) => {
          const isActive = activeSort === option.id;

          return (
            <button
              key={option.id}
              type="button"
              className={
                isActive ? "sort-option sort-option-active" : "sort-option"
              }
              aria-label={option.label}
              aria-pressed={isActive}
              title={option.label}
              onClick={() => onSortChange(option.id)}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
