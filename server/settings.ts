import { normalizeSettings } from "../src/core/settings";
import type { Settings } from "../src/core/types";
import { readData, writeData } from "./store";

export function loadSettings(): Settings {
  return normalizeSettings(readData("settings.json"));
}

/** Merge a partial update over the current settings, validate, store. */
export function updateSettings(patch: Record<string, unknown>): Settings {
  const next = normalizeSettings({ ...loadSettings(), ...patch });
  writeData("settings.json", next);
  return next;
}
