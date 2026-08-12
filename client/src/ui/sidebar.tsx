type SidebarOption = {
  id: string;
  label: string;
};

type SidebarProps = {
  options: readonly SidebarOption[];
  activeId: string;
  onSelect: (id: string) => void;
};

export function Sidebar({ options, activeId, onSelect }: SidebarProps) {
  return (
    <nav className="sidebar" aria-label="Workspace">
      <ul className="sidebar-list">
        {options.map((option) => {
          const isActive = activeId === option.id;
          return (
            <li key={option.id}>
              <button
                type="button"
                className={isActive ? "sidebar-item sidebar-item-active" : "sidebar-item"}
                aria-current={isActive ? "page" : undefined}
                onClick={() => onSelect(option.id)}
              >
                {option.label}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
