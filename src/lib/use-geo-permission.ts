"use client";

import { useCallback, useEffect, useState } from "react";
import {
  detectPlatform,
  readGeoPermission,
  requestGeoPermission,
  type GeoPermission,
  type GeoPlatform,
} from "@/lib/geo-permission";

/**
 * Tracks the device's location permission while a drive is active.
 *
 * It reads the state without prompting, follows a change made in the browser's
 * settings, and exposes `request()` for the button — the only path that shows a
 * prompt, because iOS ignores a prompt that was not started by a tap.
 */
export function useGeoPermission(active: boolean) {
  const [state, setState] = useState<GeoPermission>("checking");
  const [platform, setPlatform] = useState<GeoPlatform>("desktop");

  useEffect(() => {
    setPlatform(detectPlatform());
  }, []);

  const refresh = useCallback(async () => {
    setState(await readGeoPermission());
  }, []);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;

    void readGeoPermission().then((next) => {
      if (!cancelled) setState(next);
    });

    // A technician who changes the setting and comes back should not have to
    // reload: the Permissions API reports the change.
    let status: PermissionStatus | null = null;
    const onChange = () => void refresh();
    navigator.permissions
      ?.query({ name: "geolocation" as PermissionName })
      .then((result) => {
        status = result;
        result.addEventListener?.("change", onChange);
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      status?.removeEventListener?.("change", onChange);
    };
  }, [active, refresh]);

  const request = useCallback(async () => {
    const next = await requestGeoPermission();
    setState(next);
    return next;
  }, []);

  return { state, platform, request, refresh };
}
