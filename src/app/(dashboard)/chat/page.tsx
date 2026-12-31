import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { listChannels, listChatUsers } from "@/actions/chat.actions";
import { ChatClient } from "./_components/chat-client";

export const metadata: Metadata = { title: "Team Chat" };
export const dynamic = "force-dynamic";

export default async function ChatPage() {
  const [channelsRes, usersRes] = await Promise.all([listChannels(), listChatUsers()]);

  if (!channelsRes.success) {
    return (
      <div className="space-y-6">
        <PageHeader title="Team chat" />
        <p className="text-sm text-muted-foreground">{channelsRes.error}</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Team chat"
        description="Message teammates one-to-one or in channels."
      />
      <ChatClient
        initialChannels={channelsRes.data}
        users={usersRes.success ? usersRes.data : []}
      />
    </div>
  );
}
