import type { Metadata } from "next";
import Link from "next/link";
import { LOOK_BUTTON } from "@/lib/ui/workspace-look";
import { PageHeader } from "@/components/layout/page-header";
import { ArrowLeft } from "lucide-react";
import { SocialPostForm } from "../../_components/social-post-form";

export const metadata: Metadata = { title: "New Social Post" };

// ============================================================
// New Social Post Page
// ============================================================

export default function NewSocialPostPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="New social post"
        description="Create a new social media post draft."
      >
        <Link href="/settings/integrations/social/posts" className={LOOK_BUTTON}>
          <ArrowLeft className="size-4" aria-hidden />
          Back to posts
        </Link>
      </PageHeader>

      <SocialPostForm />
    </div>
  );
}
