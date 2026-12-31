import type { Metadata } from "next";
import { Playbook } from "./_components/playbook";

export const metadata: Metadata = { title: "Playbook" };

export default function PlaybookPage() {
  return <Playbook />;
}
