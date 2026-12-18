/**
 * The name to greet a customer by in an automatic message.
 *
 * Leads that arrive without a real name carry a placeholder ("Unnamed",
 * "Unknown", "Facebook") or the caller's own number, and "Hi Unnamed" or
 * "Hi 9876543210" reads as a machine talking. Those become "there".
 */
const PLACEHOLDER =
  /^(\[?(meta )?test\]?|unknown|unnamed|facebook|instagram|meta|google|website|whatsapp|lead|enquiry|inquiry|caller|customer|guest|user|visitor|configurator|configurator visitor|phone|info|sales|admin|contact|hello|support|n\/?a|na|none|null|nil|-+|\.+)$/i;

export function welcomeGreetingName(firstName: string | null | undefined): string {
  const name = (firstName ?? "").replace(/\s+/g, " ").trim();
  if (!name) return "there";
  // A phone number, or a name with one in it.
  if (/\d{4,}/.test(name)) return "there";
  if (PLACEHOLDER.test(name)) return "there";
  // Nothing a person could be called by: punctuation or symbols only.
  if (!/\p{L}/u.test(name)) return "there";
  return name.slice(0, 40);
}
