import type { ReactNode } from "react";
import { icons } from "../icons";
import { Icon } from "../primitives/Icon";
import styles from "./EmptyState.module.css";

export interface EmptyStateProps {
  title: string;
  headingLevel?: 2 | 3 | 4;
  /** One or two sentences on what to do next. */
  detail?: string;
  icon?: ReactNode;
  /** A single call to action, e.g. "Start review". */
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ title, headingLevel, detail, icon, action, className = "" }: EmptyStateProps) {
  const Title = headingLevel ? `h${headingLevel}` as const : "span";
  return (
    <div className={`${styles.empty} ${className}`.trim()}>
      <span className={styles.icon} aria-hidden="true">{icon ?? <Icon name={icons.info} size={20} />}</span>
      <Title className={styles.title}>{title}</Title>
      {detail ? <span className={styles.detail}>{detail}</span> : null}
      {action ? <div className={styles.action}>{action}</div> : null}
    </div>
  );
}
