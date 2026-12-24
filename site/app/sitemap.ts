import type { MetadataRoute } from "next";
import { legalReady, product } from "@/lib/product";

// The date the pages last changed. Update it when the copy changes.
const LAST_CHANGED = "2026-12-24";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: product.siteUrl, lastModified: LAST_CHANGED, changeFrequency: "weekly", priority: 1 },
    { url: `${product.siteUrl}/changelog`, lastModified: LAST_CHANGED, changeFrequency: "weekly", priority: 0.5 },
    { url: `${product.siteUrl}/privacy`, lastModified: LAST_CHANGED, changeFrequency: "monthly", priority: 0.3 },
    // Only once the terms page can be shown (see `legal` in lib/product.ts).
    ...(legalReady ? [{ url: `${product.siteUrl}/terms`, lastModified: LAST_CHANGED, changeFrequency: "monthly" as const, priority: 0.3 }] : []),
  ];
}
