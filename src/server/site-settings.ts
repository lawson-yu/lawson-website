import "server-only";

import { cacheLife, cacheTag } from "next/cache";
import { connection } from "next/server";
import { getPrisma } from "@/server/db";
import { SOCIAL_ICON_OPTIONS, type SocialIcon, type SocialLink } from "@/lib/site-settings";

export const SITE_SETTINGS_CACHE_TAG = "site-settings";

export async function getSiteSetting() {
  await connection();
  return getCachedSiteSetting();
}

async function getCachedSiteSetting() {
  "use cache";
  cacheLife("hours");
  cacheTag(SITE_SETTINGS_CACHE_TAG);

  const setting = await getPrisma().siteSetting.findUnique({ where: { id: 1 } });
  if (!setting) return null;
  return {
    heroIntroduction: setting.heroIntroduction,
    heroIntroductionEn: setting.heroIntroductionEn,
    contactUrl: setting.contactUrl,
    socialLinks: decodeSocialLinks(setting.socialLinks),
  };
}

function decodeSocialLinks(value: unknown): SocialLink[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): SocialLink[] => {
    if (
      typeof item !== "object" || item === null ||
      !("name" in item) || typeof item.name !== "string" ||
      !("url" in item) || typeof item.url !== "string" ||
      !("icon" in item) || typeof item.icon !== "string" ||
      !SOCIAL_ICON_OPTIONS.includes(item.icon as SocialIcon)
    ) return [];
    return [{ name: item.name, url: item.url, icon: item.icon as SocialIcon }];
  });
}
