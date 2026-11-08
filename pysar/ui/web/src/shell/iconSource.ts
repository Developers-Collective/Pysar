/** icon if it's a PNG or JPEG base64 data URI, else null. Rejects anything that could load remotely. */
export function gameIconSource(icon: string | null | undefined): string | null {
  return icon && /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(icon) ? icon : null;
}
