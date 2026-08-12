export type Detail = {
  label: string;
  value: string;
};

type DetailListProps = {
  details: Detail[];
};

export function DetailList({ details }: DetailListProps) {
  return (
    <dl className="profile-details">
      {details.map((detail) => (
        <div key={detail.label}>
          <dt>{detail.label}</dt>
          <dd>{detail.value}</dd>
        </div>
      ))}
    </dl>
  );
}
