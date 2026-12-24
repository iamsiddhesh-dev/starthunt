// Pictures of the real app (scripts/capture-screens.mjs), in a phone or a window.
// Where there is more than one, each later picture shows in turn and the last is
// the one that stays.

import Image from "next/image";

export function Stack({
  names,
  alt,
  width,
  height,
  sizes,
  first = 0.9,
  eager,
}: {
  names: string[];
  alt: string;
  width: number;
  height: number;
  sizes: string;
  /** Seconds before the second picture shows. */
  first?: number;
  eager?: boolean;
}) {
  return (
    <div className="relative w-full overflow-hidden bg-ink" style={{ aspectRatio: `${width} / ${height}` }}>
      {names.map((name, i) => (
        <Image
          key={name}
          src={`/how/${name}.webp`}
          alt={i === names.length - 1 ? alt : ""}
          width={width}
          height={height}
          sizes={sizes}
          loading={eager ? "eager" : "lazy"}
          data-frame={i ? "" : undefined}
          className="absolute inset-0 h-full w-full object-cover object-top"
          style={i ? { animationDelay: `${(first + (i - 1) * 1.7).toFixed(1)}s` } : undefined}
        />
      ))}
    </div>
  );
}

export function Phone({
  names,
  alt,
  className,
  style,
  data,
  first,
  eager,
}: {
  names: string[];
  alt: string;
  className: string;
  style?: React.CSSProperties;
  /** For data-dev: "second" comes a little after the first. */
  data?: "first" | "second";
  first?: number;
  eager?: boolean;
}) {
  return (
    <div data-dev={data ?? ""} style={style} className={`rounded-[46px] border border-[#3a383d] bg-ink p-[9px] ${className}`}>
      <div className="overflow-hidden rounded-[38px]">
        <Stack names={names} alt={alt} width={780} height={1688} sizes="(min-width: 1024px) 336px, 75vw" first={first} eager={eager} />
      </div>
    </div>
  );
}
