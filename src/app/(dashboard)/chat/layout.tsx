import { notFound } from "next/navigation";
import { TEAM_CHAT_ENABLED } from "@/config/feature-flags";

// Team Chat is removed (TEAM_CHAT_ENABLED, src/config/feature-flags.ts):
// the page 404s, the messages stay in the database.
export default function ChatLayout({ children }: { children: React.ReactNode }) {
  if (!TEAM_CHAT_ENABLED) notFound();
  return children;
}
