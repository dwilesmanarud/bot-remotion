import React from "react";
import { Composition } from "remotion";
import { DioramaEpisode, resolveTimeline } from "./videos/diorama/DioramaEpisode";
import { SAMPLE_EPISODE } from "./episode/defaultEpisode";
import type { EpisodeInputProps } from "./episode/types";

export const Root: React.FC = () => (
  <>
    <Composition
      id="DioramaEpisode"
      component={DioramaEpisode}
      durationInFrames={360}
      fps={30}
      width={1080}
      height={1920}
      defaultProps={{ episode: SAMPLE_EPISODE } satisfies EpisodeInputProps}
      calculateMetadata={({ props }) => {
        const ep = (props as EpisodeInputProps).episode ?? SAMPLE_EPISODE;
        const fps = ep.fps ?? 30;
        const { totalFrames } = resolveTimeline(ep, fps);
        return {
          durationInFrames: totalFrames,
          fps,
          width: 1080,
          height: 1920,
        };
      }}
    />
  </>
);
