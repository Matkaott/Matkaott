"use client";

import { type ReactNode, useEffect, useRef } from "react";

// One-colour line icons on a 24 unit grid.
const paths = {
  overview: "M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z",
  library: "M4 4v16M9 4v16M14 5l5 15",
  homepage: "M3 5h18v14H3zM3 10h18M9 10v9",
  plans: "M7 5h10M7 9h10M7 5c7 0 7 9 0 9l8 6",
  subscribers:
    "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 20c0-3.5 2.7-6 6-6s6 2.500 6 6M16 5a3 3 0 0 1 0 6M18 14c2 .8 3 3 3 6",
  staff: "M12 3l8 3v6c0 4.500-3.4 7.800-8 9-4.600-1.200-8-4.500-8-9V6z",
  menu: "M4 7h16M4 12h16M4 17h16",
  theme: "M20 14.500A8 8 0 0 1 9.500 4a8 8 0 1 0 10.5 10.500z",
  close: "M6 6l12 12M18 6L6 18",
  up: "M12 19V5M6 11l6-6 6 6",
  down: "M12 5v14M6 13l6 6 6-6",
  grip: "M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01",
  plus: "M12 5v14M5 12h14",
  external: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  out: "M10 4H4v16h6M15 8l4 4-4 4M19 12H9",
};

export type IconName = keyof typeof paths;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === "grip" ? 3 : 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}

export function PageHeader({
  title,
  description,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        {description && <p className="hint">{description}</p>}
      </div>
      {children}
    </header>
  );
}

const tones: Record<string, string> = {
  PUBLISHED: "good",
  READY: "good",
  Paid: "good",
  Live: "good",
  REVIEW: "warn",
  PENDING: "warn",
  PROCESSING: "warn",
  SCHEDULED: "info",
  Complimentary: "info",
  WITHDRAWN: "bad",
  FAILED: "bad",
  Suspended: "bad",
};

const sentence = (value: string) =>
  value === value.toUpperCase() ? value.charAt(0) + value.slice(1).toLowerCase() : value;

export function Status({ value }: { value: string }) {
  return <span className={`status ${tones[value] ?? ""}`}>{sentence(value)}</span>;
}

// Staff see every date in India time, whatever the browser's zone is.
export const india = (value: string | Date) =>
  `${new Date(value).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })} IST`;

export const rupees = (minor: number) =>
  `₹${(minor / 100).toLocaleString("en-IN", { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

// A modal dialog that is open for as long as it is mounted.
export function Modal({
  label,
  drawer,
  onClose,
  children,
}: {
  label: string;
  drawer?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);
  return (
    <dialog ref={dialog} aria-label={label} className={drawer ? "drawer" : undefined} onClose={onClose}>
      <div className="dialog-body">{children}</div>
    </dialog>
  );
}
