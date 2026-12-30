"use client";

import { type KeyboardEvent, type ReactNode, useEffect, useRef } from "react";
import { useKeepFocus } from "../../focus";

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
    const opener = document.activeElement;
    if (element && !element.open) element.showModal();
    // Taking an open dialog off the page does not give focus back the way closing it does.
    return () => {
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);
  useKeepFocus(dialog);
  return (
    <dialog
      ref={dialog}
      tabIndex={-1}
      aria-label={label}
      className={drawer ? "drawer" : undefined}
      onClose={onClose}
    >
      <div className="dialog-body">{children}</div>
    </dialog>
  );
}

// One stop for the Tab key. The arrow keys, Home and End move between the tabs.
export function Tabs({
  tabs,
  active,
  onSelect,
}: {
  tabs: Array<{ key: string; label: string }>;
  active: string;
  onSelect: (key: string) => void;
}) {
  function press(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const steps: Record<string, number> = {
      ArrowRight: index + 1,
      ArrowLeft: index - 1,
      Home: 0,
      End: tabs.length - 1,
    };
    if (!(event.key in steps)) return;
    event.preventDefault();
    const next = (steps[event.key] + tabs.length) % tabs.length;
    onSelect(tabs[next].key);
    document.getElementById(`tab-${tabs[next].key}`)?.focus();
  }
  return (
    <div className="tabs" role="tablist">
      {tabs.map(({ key, label }, index) => (
        <button
          key={key}
          type="button"
          role="tab"
          id={`tab-${key}`}
          aria-controls={`panel-${key}`}
          aria-selected={key === active}
          tabIndex={key === active ? 0 : -1}
          onClick={() => onSelect(key)}
          onKeyDown={(event) => press(event, index)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

// The attributes a panel needs to belong to its tab.
export const tabPanel = (key: string) => ({
  role: "tabpanel",
  id: `panel-${key}`,
  "aria-labelledby": `tab-${key}`,
});

// Up and down for one item of a list. At either end the button just pressed turns off, so focus
// goes to the other one instead of being lost.
export function MoveButtons({
  up,
  down,
  first,
  last,
  onMove,
}: {
  up: string;
  down: string;
  first: boolean;
  last: boolean;
  onMove: (step: 1 | -1) => void;
}) {
  const upButton = useRef<HTMLButtonElement>(null);
  const downButton = useRef<HTMLButtonElement>(null);
  const pressed = useRef(false);
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    // The move may have finished late, after the person went on to something else.
    const now = document.activeElement;
    if (now !== document.body && now !== upButton.current && now !== downButton.current) return;
    if (first) downButton.current?.focus();
    else if (last) upButton.current?.focus();
  }, [first, last]);
  function move(step: 1 | -1) {
    pressed.current = true;
    onMove(step);
  }
  return (
    <>
      <button
        ref={upButton}
        type="button"
        className="quiet icon"
        aria-label={up}
        disabled={first}
        onClick={() => move(-1)}
      >
        <Icon name="up" />
      </button>
      <button
        ref={downButton}
        type="button"
        className="quiet icon"
        aria-label={down}
        disabled={last}
        onClick={() => move(1)}
      >
        <Icon name="down" />
      </button>
    </>
  );
}
