import topics from "../../data/topics.json";
import type { EpisodeData } from "./types";

export const SAMPLE_EPISODE: EpisodeData = topics.items[0].prebuilt as unknown as EpisodeData;
