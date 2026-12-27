export function discoveryClarification(text: string, firstTurn: boolean) {
  if (!firstTurn) return undefined;
  const request = text.toLowerCase().trim().replace(/[.!?]+$/, "").replace(/,?\s+please$/, "");
  if (/^(?:something (?:good|nice|tasty)|(?:i['’]m|i am) hungry|(?:find|order|get me) (?:some )?(?:food|breakfast|lunch|dinner))$/.test(request)) {
    return "What kind of food are you in the mood for?";
  }
}

export function asksForUnspecifiedQuantity(text: string) {
  return /^(?:please\s+)?make\s+(?:it|that)\s+(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)(?:,?\s+please)?[.!?]*$/i.test(text.trim());
}

export function strictSearchBudget(text: string) {
  // shortcut: recognize explicit whole-rupee ceilings on this turn; let the model interpret other budget phrasing.
  const match = text.match(/\bunder\s+(?:(?:₹|rs\.?|inr)\s*(\d{1,3}(?:,\d{3})+|\d+)|(\d{1,3}(?:,\d{3})+|\d{3,}))\b(?![.,]\d|\s*(?:min(?:ute)?s?|h(?:ou)?rs?|km|items?|dishes|people|calories|kcal|g|kg)\b)/i);
  if (!match) return undefined;
  const amount = Number((match[1] ?? match[2]).replaceAll(",", ""));
  if (amount > 0 && amount <= 2_147_483_647) return Math.max(1, amount - 1);
}
