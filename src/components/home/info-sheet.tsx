"use client";

import { Info } from "lucide-react";
import type { ReactNode } from "react";
import { IconButton } from "@/components/ui/icon-button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";

/** A small ⓘ next to a figure that opens what it is made of. */
export function InfoSheet({
  label,
  title,
  description,
  children,
}: {
  /** The button's name, e.g. "What's in your net worth". */
  label: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <Sheet>
      <SheetTrigger asChild>
        <IconButton label={label} variant="plain" size="sm">
          <Info aria-hidden />
        </IconButton>
      </SheetTrigger>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        {children}
      </SheetContent>
    </Sheet>
  );
}
