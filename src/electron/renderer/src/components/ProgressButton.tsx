import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from "react";
import { Button } from "./Button";
import "./ProgressButton.scss";

type ProgressButtonProps = {
  // Dims the track so the fill can grow from the left. Set for the whole run, even at 0%.
  active?: boolean;
  // 0–1 fill, growing from the left. Used while a run reports known totals.
  progress?: number;
  // Sweeping left-to-right fill when we don't have a known total (preview scan, restore).
  indeterminate?: boolean;
  children: ReactNode;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className">;

// Primary action whose background itself is the progress bar — fill grows left-to-right so the
// separate footer status / thin progress track aren't needed.
export function ProgressButton({
  active = false,
  progress = 0,
  indeterminate = false,
  children,
  ...rest
}: ProgressButtonProps) {
  const pct = Math.max(0, Math.min(1, progress));
  const running = active || indeterminate;
  const classes = [
    "progress-button",
    running ? "is-running" : "",
    indeterminate ? "indeterminate" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <Button
      variant="primary"
      {...rest}
      className={classes}
      style={{ "--progress": String(pct) } as CSSProperties}
      aria-busy={running}
    >
      <span className="progress-button-fill" aria-hidden="true" />
      <span className="progress-button-label">{children}</span>
    </Button>
  );
}
