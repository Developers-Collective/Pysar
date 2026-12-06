import type { ReactElement, ReactNode, SVGProps } from "react";

export type IconProps = SVGProps<SVGSVGElement>;

/** Render an SVG grid. Screen readers skip it unless it has an aria-label. */
export function Icon({ size, children, ...props }: IconProps & { size: number }): ReactElement {
  return (
    <svg viewBox={`0 0 ${size} ${size}`} aria-hidden={props["aria-label"] ? undefined : true} {...props}>
      {children}
    </svg>
  );
}

/** Return most icons' style: round strokes in the text color. */
export function outline(strokeWidth: number): IconProps {
  return { fill: "none", stroke: "currentColor", strokeWidth, strokeLinecap: "round", strokeLinejoin: "round" };
}

/** Make an outlined icon component. Props and CSS can override its style. */
export function line(size: number, strokeWidth: number, shapes: ReactNode): (props: IconProps) => ReactElement {
  return (props: IconProps): ReactElement => (
    <Icon size={size} {...outline(strokeWidth)} {...props}>
      {shapes}
    </Icon>
  );
}

/** Make an icon component filled in the text color. */
export function solid(size: number, shapes: ReactNode): (props: IconProps) => ReactElement {
  return (props: IconProps): ReactElement => (
    <Icon size={size} fill="currentColor" {...props}>
      {shapes}
    </Icon>
  );
}
