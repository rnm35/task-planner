/** Up to two initials from a display name ("Ada Lovelace" → "AL"), for avatars. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const picked = parts.length > 1 ? [parts[0], parts.at(-1)] : parts.slice(0, 1);
  // Spread by code point, so a name starting with an emoji or accented letter isn't split.
  return picked.map((part) => ([...(part ?? "")][0] ?? "").toUpperCase()).join("") || "?";
}
