import { useEffect, useRef } from "react";

/** A ref that's true while the component is mounted. Check it after awaiting the host. */
export function useMounted() {
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  return mounted;
}
