import { type RefObject, useEffect } from "react";

// A ref for something that replaces the control the user just pressed, or that they asked to see.
export const focusOnMount = (element: HTMLElement | null) => element?.focus();

// A control that disappears or turns off takes the keyboard's place with it. While a dialog is
// open this puts the place back on the dialog, so the next Tab stays inside it.
export function useKeepFocus(dialog: RefObject<HTMLDialogElement | null>) {
  useEffect(() => {
    if (dialog.current?.open && document.activeElement === document.body) dialog.current.focus();
  });
}
