import { sendEmail } from "@/lib/email";
import { previewRecipients } from "./mode";

const esc = (v: string) =>
  v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * "This is what would have happened." Goes to WHATSAPP_PREVIEW_TO only, never
 * to a customer or the team. Never throws: a preview must not break a call or
 * a lead that is being recorded.
 */
export async function sendPreview(subject: string, lines: [label: string, value: string][]): Promise<boolean> {
  const to = previewRecipients();
  if (to.length === 0) {
    console.warn("[FRONT_DESK_PREVIEW] WHATSAPP_PREVIEW_TO is empty; nothing sent");
    return false;
  }
  try {
    const rows = lines
      .map(
        ([k, v]) =>
          `<tr><td style="padding:6px 14px 6px 0;color:#666;vertical-align:top;white-space:nowrap">${esc(k)}</td><td style="padding:6px 0;white-space:pre-line">${esc(v)}</td></tr>`,
      )
      .join("");
    const res = await sendEmail({
      to,
      subject: `[Preview] ${subject}`,
      html: `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:620px;color:#111">
  <p style="margin:0 0 12px"><strong>Preview only.</strong> Nothing was saved, and no customer or team member was messaged.</p>
  <table style="border-collapse:collapse;font-size:14px">${rows}</table>
</div>`,
    });
    if (!res.success) console.error("[FRONT_DESK_PREVIEW] email failed", res.error);
    return res.success;
  } catch (e) {
    console.error("[FRONT_DESK_PREVIEW] email failed", e);
    return false;
  }
}
