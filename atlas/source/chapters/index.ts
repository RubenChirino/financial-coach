import type { Chapter } from "../lib/chapter";
import { ai } from "./ai";
import { architecture } from "./architecture";
import { charts } from "./charts";
import { components } from "./components";
import { data } from "./data";
import { delivery } from "./delivery";
import { design } from "./design";
import { features } from "./features";
import { insight } from "./insight";
import { investments } from "./investments";
import { libraries } from "./libraries";
import { requests } from "./requests";
import { security } from "./security";
import { services } from "./services";
import { start } from "./start";
import { ux } from "./ux";

/** The atlas, in reading order. */
export const CHAPTERS: readonly Chapter[] = [
  start,
  features,
  architecture,
  requests,
  services,
  libraries,
  data,
  security,
  ai,
  insight,
  investments,
  design,
  components,
  charts,
  ux,
  delivery,
];
