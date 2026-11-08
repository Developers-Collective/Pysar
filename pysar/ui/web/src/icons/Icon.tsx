import type { ReactNode, SVGProps } from "react";

export type IconProps = SVGProps<SVGSVGElement>;

/** An icon's <svg> on a size × size grid, hidden from screen readers unless it has an aria-label. */
export function Icon({ size, children, ...props }: IconProps & { size: number }) {
  return <svg viewBox={`0 0 ${size} ${size}`} aria-hidden={props["aria-label"] ? undefined : true} {...props}>{children}</svg>;
}

/** Most icons' style: round strokes in the text color. */
export function outline(strokeWidth: number): IconProps {
  return { fill: "none", stroke: "currentColor", strokeWidth, strokeLinecap: "round", strokeLinejoin: "round" };
}

/** An outline icon component. Its props and the CSS around it override the drawing style. */
export function line(size: number, strokeWidth: number, shapes: ReactNode) {
  return (props: IconProps) => <Icon size={size} {...outline(strokeWidth)} {...props}>{shapes}</Icon>;
}

/** An icon component filled in the text color. */
export function solid(size: number, shapes: ReactNode) {
  return (props: IconProps) => <Icon size={size} fill="currentColor" {...props}>{shapes}</Icon>;
}
