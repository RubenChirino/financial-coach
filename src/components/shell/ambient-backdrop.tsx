"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import type { HubTide } from "./hubs";

/** How long the old tide takes to fade out; matches --dur-tide. */
const CROSSFADE_MS = 700;

interface Layer {
  hub: HubTide;
  id: number;
}

/**
 * The liquid gradient behind every page, coloured by the current hub.
 *
 * At most two fixed layers: the current hub's and, for one crossfade, the
 * previous one's. Each layer sets its own `data-hub`, so the tide colours
 * resolve per layer. Switching hubs fades the new layer in on top (opacity
 * only), and a slow drift moves one blob with `transform`: both stay on the
 * compositor, so nothing repaints the screen frame by frame. Under reduced
 * motion the global rule stops the drift and the fade is instant.
 */
export function AmbientBackdrop({ hub }: { hub: HubTide }) {
  const next = useRef(1);
  const [layers, setLayers] = useState<Layer[]>([{ hub, id: 0 }]);

  useEffect(() => {
    setLayers((prev) => {
      const top = prev[prev.length - 1];
      if (top?.hub === hub) return prev;
      const id = next.current++;
      return [...(top ? [top] : []), { hub, id }];
    });
  }, [hub]);

  // Once the new tide has faded in, drop the old one.
  useEffect(() => {
    if (layers.length < 2) return;
    const timer = window.setTimeout(() => setLayers((prev) => prev.slice(-1)), CROSSFADE_MS);
    return () => window.clearTimeout(timer);
  }, [layers]);

  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-abyss">
      {layers.map((layer, i) => (
        <div
          key={layer.id}
          data-hub={layer.hub}
          className={cn("absolute inset-0", i > 0 && "animate-tide-in")}
        >
          <div className="absolute inset-0 bg-tide" />
          <div className="absolute -top-1/4 -left-1/4 h-[90vmax] w-[90vmax] animate-drift bg-tide-blob will-change-transform" />
        </div>
      ))}
    </div>
  );
}
