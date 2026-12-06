// Explanations and result text for sound exports. Used by the export sheet
// alongside the model's count and progress formatting.

import { count } from "../../core/wording/words";

export const ALL_GONE = "None of these sounds are in the archive anymore.";

/** Label the omitted names in a list, like "12 more". */
export const moreText = (more: number): string => `${count(more)} more`;
