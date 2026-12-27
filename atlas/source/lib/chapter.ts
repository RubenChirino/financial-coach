import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { HubTide } from "@/components/shell/hubs";
import type { Text } from "./text";

export interface Section {
  /** The anchor, shared by both languages. */
  id: string;
  title: Text;
  /** One or two plain sentences: what a reader takes away if they stop here. */
  lead: Text;
  body: () => ReactNode;
}

export type Part = "meet" | "works" | "looks" | "built";

export interface Chapter {
  /** File name, shared by both languages. */
  slug: string;
  part: Part;
  icon: LucideIcon;
  /** The tide behind the page: the atlas wears the app's own hub colours. */
  hub: HubTide;
  title: Text;
  /** Short name for the sidebar. */
  short: Text;
  summary: Text;
  sections: readonly Section[];
}

export const PARTS: Record<Part, Text> = {
  meet: { en: "Meet the app", es: "Conoce la app" },
  works: { en: "How it works", es: "Cómo funciona" },
  looks: { en: "How it looks and feels", es: "Cómo se ve y se siente" },
  built: { en: "How it's built", es: "Cómo se construye" },
};
