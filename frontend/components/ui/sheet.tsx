"use client";

import * as Dialog from "@radix-ui/react-dialog";
import type { ComponentProps } from "react";

// shadcn Sheet structure, with Twiggy's side panel styling.
export const Sheet = Dialog.Root;
export const SheetClose = Dialog.Close;
export const SheetTitle = Dialog.Title;
export const SheetDescription = Dialog.Description;

export function SheetContent({ children, className, ...props }: ComponentProps<typeof Dialog.Content>) {
  return (
    <Dialog.Portal>
      <Dialog.Overlay className="sheet-overlay" />
      <Dialog.Content className={className ? `sheet-panel ${className}` : "sheet-panel"} {...props}>{children}</Dialog.Content>
    </Dialog.Portal>
  );
}
