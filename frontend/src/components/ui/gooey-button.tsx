import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface GooeyButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  size?: "sm" | "md";
  children: ReactNode;
}

export function GooeySvgFilter() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      version="1.1"
      aria-hidden="true"
      focusable="false"
      className="gooey-filter-svg"
    >
      <defs>
        <filter id="gooey" x="-40%" y="-90%" width="180%" height="280%">
          <feGaussianBlur in="SourceGraphic" stdDeviation="8" result="blur" />
          <feColorMatrix
            in="blur"
            mode="matrix"
            values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -7"
            result="goo"
          />
          <feBlend in="SourceGraphic" in2="goo" />
        </filter>
      </defs>
    </svg>
  );
}

export function GooeyButton({
  size = "md",
  className,
  children,
  type = "button",
  ...props
}: GooeyButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "gooey-button",
        size === "sm" && "gooey-button-sm",
        className
      )}
      {...props}
    >
      <span className="gooey-label">{children}</span>
      <span className="bubbles" aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
        <span />
      </span>
    </button>
  );
}

export default GooeyButton;
