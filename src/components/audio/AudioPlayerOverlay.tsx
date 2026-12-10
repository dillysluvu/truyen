"use client";

import React from "react";
import { MiniPlayer, MINI_PLAYER_HEIGHT_PX } from "./MiniPlayer";
import { FullPlayerSheet } from "./FullPlayerSheet";

export { MINI_PLAYER_HEIGHT_PX };

export function AudioPlayerOverlay() {
  return (
    <>
      <MiniPlayer />
      <FullPlayerSheet />
    </>
  );
}
