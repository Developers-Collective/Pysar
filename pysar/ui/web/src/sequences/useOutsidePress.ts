import { useEffect } from 'react';

/** Closes a popover on any pointer press outside `inside`. */
export function useOutsidePress(open: boolean, inside: React.RefObject<HTMLElement | null>, setOpen: (open: boolean) => void) {
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (!inside.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open, inside, setOpen]);
}
