type StackedHeadingProps = {
  id?: string;
  title: string;
  description: string;
};

export function StackedHeading({
  id,
  title,
  description,
}: StackedHeadingProps) {
  return (
    <div className="stacked-heading">
      <h2 id={id}>{title}</h2>
      <p>{description}</p>
    </div>
  );
}
