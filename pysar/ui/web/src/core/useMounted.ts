import { type RefObject, useEffect, useRef } from "react";

/**
 * Return a ref that is true while the component is mounted. Check the ref after
 * awaiting the host before updating component state.
 */
export function useMounted(): RefObject<boolean> {
  const mounted = useRef(false);

  // StrictMode cleans up and mounts again. Reset the flag on each mount.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  return mounted;
}
