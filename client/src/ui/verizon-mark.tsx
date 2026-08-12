import markUrl from "../assets/verizon-mark.png";

type VerizonMarkProps = {
  title?: string;
};

export function VerizonMark({ title = "Verizon" }: VerizonMarkProps) {
  return (
    <img
      className="brand-mark"
      src={markUrl}
      alt={title}
      width={24}
      height={24}
      draggable={false}
    />
  );
}
