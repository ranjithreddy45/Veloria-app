// Seed the spec 5.2 checklist templates once (by key). Never overwrites an
// edited template or item; owners default to the HR Head role.

import { prisma } from "@/lib/prisma";
import { SEED_TEMPLATES } from "../checklist";

export async function seedChecklistDefaults(actorId: string): Promise<string[]> {
  const created: string[] = [];
  for (const t of SEED_TEMPLATES) {
    let tpl = await prisma.hrChecklistTemplate.findUnique({ where: { key: t.key }, select: { id: true } });
    if (!tpl) {
      tpl = await prisma.hrChecklistTemplate.create({ data: { key: t.key, name: t.name, ownerRole: "HR_HEAD", active: t.active, createdById: actorId }, select: { id: true } });
      created.push(`checklist: ${t.name}${t.active ? "" : " (off)"}`);
    }
    const have = new Set((await prisma.hrChecklistTemplateItem.findMany({ where: { key: { in: t.items.map((i) => i.key) } }, select: { key: true } })).map((i) => i.key));
    const missing = t.items.map((i, n) => ({ i, n })).filter(({ i }) => !have.has(i.key));
    if (missing.length) {
      await prisma.hrChecklistTemplateItem.createMany({
        data: missing.map(({ i, n }) => ({
          key: i.key, templateId: tpl!.id, title: i.title, frequency: i.frequency, completionCriteria: i.completionCriteria, verification: i.verification,
          autoRuleKey: i.autoRuleKey ?? null, evidenceRule: i.evidenceRule, dueDay: i.dueDay ?? null, dueTime: i.dueTime ?? null, sortOrder: n,
        })),
        skipDuplicates: true,
      });
      if (have.size) created.push(`checklist items added to ${t.name}: ${missing.length}`);
    }
  }
  return created;
}
