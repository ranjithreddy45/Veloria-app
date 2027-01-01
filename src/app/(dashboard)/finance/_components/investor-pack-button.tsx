import { FileText } from "lucide-react";
import { Button } from "@/components/ui/button";

export function InvestorPackButton({ fy }: { fy?: string }) {
  const href = `/api/finance/investor-pack${fy ? `?fy=${encodeURIComponent(fy)}` : ""}`;
  return (
    <Button asChild variant="outline">
      <a href={href} target="_blank" rel="noopener noreferrer">
        <FileText className="size-4 text-[#c4934a]" />
        Board / investor pack
      </a>
    </Button>
  );
}
