import katex from "katex";
import "katex/dist/katex.min.css";
import { cn } from "../../lib/utils";

type LatexProps = {
  math: string;
  block?: boolean;
  className?: string;
  ariaLabel?: string;
};

/** Render a mathematical expression with KaTeX. */
export function Latex({ math, block = false, className, ariaLabel }: LatexProps) {
  const html = katex.renderToString(math, {
    displayMode: block,
    throwOnError: false,
    strict: "ignore",
    trust: false,
    output: "htmlAndMathml",
  });

  return (
    <span
      role="math"
      aria-label={ariaLabel ?? math}
      className={cn(block ? "block" : "inline-block", className)}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/** Format a number in scientific notation as LaTeX, e.g. 1e-10 -> 1 \times 10^{-10}. */
export function scientificToLatex(value: number | string): string {
  const raw = typeof value === "number" ? value.toExponential() : String(value);
  const match = raw.trim().match(/^([+-]?\d+(?:\.\d+)?)e([+-]?\d+)$/i);
  if (!match) return raw;
  const [, mantissa, exponent] = match;
  const exp = Number(exponent);
  return `${mantissa} \\times 10^{${exp}}`;
}

/** Render values like "5.669y" as LaTeX duration. */
export function durationToLatex(value: number, unit = "y", decimals = 3): string {
  return `${value.toFixed(decimals)}\\,\\mathrm{${unit}}`;
}
