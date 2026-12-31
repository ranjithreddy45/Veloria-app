import { describe, expect, it } from "vitest";
import { URL_FILTER_PAGES, allFilterKeys, namesAnyFilter, pickFilterQuery, restoredUrl, urlFilterPage } from "./url-pages";

describe("address-bar filter pages", () => {
  it("lists each page once, with at least one key, and no paging or one-shot keys", () => {
    const paths = URL_FILTER_PAGES.map((p) => p.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const page of URL_FILTER_PAGES) {
      expect(page.path.startsWith("/"), page.path).toBe(true);
      expect(page.path.endsWith("/"), page.path).toBe(false);
      const keys = allFilterKeys(page);
      expect(keys.length, page.path).toBeGreaterThan(0);
      expect(new Set(keys).size, page.path).toBe(keys.length);
      for (const key of keys) {
        // Never remember where in the list someone was, or a key that opens a
        // dialog / pre-fills a form.
        expect(["page", "cursor", "offset", "new", "edit", "id", "leadId", "contactId", "bookingId", "open", "dialog"], `${page.path} ${key}`).not.toContain(key);
      }
    }
  });

  it("has Leads, with the keys its filter bar clears", () => {
    const leads = urlFilterPage("/leads");
    expect(leads).toBeDefined();
    for (const key of ["status", "venue", "area", "quality", "eventFrom", "eventTo", "createdFrom", "createdTo", "wonFrom", "wonTo", "channel", "occasion", "sort", "due"]) {
      expect(allFilterKeys(leads!), key).toContain(key);
    }
    // "Created today" must not silently become "created yesterday".
    expect(leads!.dayKeys).toEqual(["createdFrom", "createdTo", "wonFrom", "wonTo", "soldFrom", "soldTo"]);
  });

  it("does not treat a record page or an unlisted page as a list", () => {
    expect(urlFilterPage("/leads/cmu9pyohn0536ehoi02k1yf6x")).toBeUndefined();
    expect(urlFilterPage("/leads/new")).toBeUndefined();
    expect(urlFilterPage("/quotations/builder")).toBeUndefined();
    expect(urlFilterPage("/leads/")).toBe(urlFilterPage("/leads"));
  });
});

describe("pickFilterQuery", () => {
  const keys = ["status", "venue", "area"];
  it("keeps only the page's filter keys, in a stable order", () => {
    expect(pickFilterQuery("venue=v1&page=3&status=NEW&new=1", keys)).toBe("status=NEW&venue=v1");
    expect(pickFilterQuery("status=NEW&venue=v1", keys)).toBe(pickFilterQuery("venue=v1&status=NEW", keys));
  });
  it("treats empty values as no filter", () => {
    expect(pickFilterQuery("status=&venue=", keys)).toBe("");
    expect(pickFilterQuery("", keys)).toBe("");
  });
  it("keeps repeated keys", () => {
    expect(pickFilterQuery("area=A&area=B", keys)).toBe("area=A&area=B");
  });
});

describe("restoredUrl", () => {
  it("leaves an emptied, submitted search box alone (?q= is a clear, not a bare visit)", () => {
    // /invoices and /payments search with a plain GET form: emptying the box and
    // pressing Search loads "?q=". Putting the old text back there undid the
    // clear and produced "?q=&q=INV-12", which the page cannot read.
    expect(restoredUrl("/invoices", "q=", "q=INV-12")).toBeNull();
    expect(restoredUrl("/payments", "q=", "q=PAY-7")).toBeNull();
    expect(namesAnyFilter("q=", ["q"])).toBe(true);
    expect(namesAnyFilter("page=2", ["q"])).toBe(false);
  });
  it("never puts the same key in an address twice", () => {
    const out = restoredUrl("/leads", "view=board", "status=NEW&area=HSR_LAYOUT")!;
    const params = new URLSearchParams(out.split("?")[1]);
    for (const key of new Set(params.keys())) expect(params.getAll(key)).toHaveLength(1);
  });
  it("does not remember the BD leads city dropdown, which the list never reads", () => {
    expect(allFilterKeys(urlFilterPage("/bd/leads")!)).not.toContain("city");
  });
  it("puts saved filters back on a bare visit", () => {
    expect(restoredUrl("/leads", "", "status=NEW&area=HSR_LAYOUT")).toBe("/leads?area=HSR_LAYOUT&status=NEW");
  });
  it("keeps non-filter keys the link carried, and the hash", () => {
    const out = restoredUrl("/leads", "view=board", "status=NEW", "#top");
    expect(out).toBe("/leads?view=board&status=NEW#top");
  });
  it("never overrides a link that names its own filters", () => {
    expect(restoredUrl("/leads", "due=overdue", "status=NEW")).toBeNull();
  });
  it("returns nothing when nothing is saved, or for an unlisted page", () => {
    expect(restoredUrl("/leads", "", undefined)).toBeNull();
    expect(restoredUrl("/leads", "", "")).toBeNull();
    expect(restoredUrl("/quotations/builder", "", "leadId=abc")).toBeNull();
  });
  it("puts dates back the same day, and leaves them out from the next day on", () => {
    const saved = "status=NEW&createdFrom=2026-12-18&createdTo=2026-12-18";
    const morning = new Date(2026, 11, 18, 9, 0).getTime();
    const evening = new Date(2026, 11, 18, 19, 30).getTime();
    const nextDay = new Date(2026, 11, 19, 9, 0).getTime();
    expect(restoredUrl("/leads", "", saved, "", morning, evening)).toBe(
      "/leads?createdFrom=2026-12-18&createdTo=2026-12-18&status=NEW"
    );
    expect(restoredUrl("/leads", "", saved, "", morning, nextDay)).toBe("/leads?status=NEW");
  });
  it("a page with only a period remembers nothing the next day", () => {
    const morning = new Date(2026, 11, 18, 9, 0).getTime();
    const nextDay = new Date(2026, 11, 19, 9, 0).getTime();
    expect(restoredUrl("/calendar", "", "month=2&year=2027", "", morning, morning)).toBe("/calendar?month=2&year=2027");
    expect(restoredUrl("/calendar", "", "month=2&year=2027", "", morning, nextDay)).toBeNull();
  });
  it("ignores saved keys the page no longer lists", () => {
    expect(restoredUrl("/leads", "", "leadId=abc&page=4")).toBeNull();
    expect(restoredUrl("/leads", "", "leadId=abc&status=WON")).toBe("/leads?status=WON");
  });
});
