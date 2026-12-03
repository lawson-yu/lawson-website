export const SOCIAL_ICON_OPTIONS = [
  "code",
  "work",
  "camera",
  "video",
  "link",
  "github",
  "x",
  "google",
] as const;

export type SocialIcon = (typeof SOCIAL_ICON_OPTIONS)[number];

export interface SocialLinkDraft {
  name: string;
  url: string;
  icon: string;
}

export interface SocialLink extends SocialLinkDraft {
  icon: SocialIcon;
}

export interface SiteSettingsDraft {
  heroIntroduction: string;
  heroIntroductionEn: string;
  contactUrl: string;
  socialLinks: SocialLinkDraft[];
}

export interface SiteSettingsValues {
  heroIntroduction: string;
  heroIntroductionEn: string;
  contactUrl: string | null;
  socialLinks: SocialLink[];
}

export type SiteSettingsValidation =
  | { ok: true; value: SiteSettingsValues }
  | {
      ok: false;
      errors: { heroIntroduction?: string; heroIntroductionEn?: string; contactUrl?: string; socialLinks?: string };
    };

function isHttpsUrl(value: string) {
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && Boolean(url.hostname);
  } catch {
    return false;
  }
}

function normalizeContactUrl(address: string) {
  if (address.toLowerCase().startsWith("mailto:")) {
    const recipient = address.slice("mailto:".length).split("?")[0];
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient) ? address : null;
  }

  if (isHttpsUrl(address)) return address;
  return /^[^\s@:/?#]+@[^\s@:/?#]+\.[^\s@:/?#]+$/.test(address) ? `mailto:${address}` : null;
}

export function validateSiteSettings(
  draft: SiteSettingsDraft,
): SiteSettingsValidation {
  const errors: { heroIntroduction?: string; heroIntroductionEn?: string; contactUrl?: string; socialLinks?: string } = {};
  if (!draft.heroIntroduction.trim()) errors.heroIntroduction = "required";
  if (!draft.heroIntroductionEn.trim()) errors.heroIntroductionEn = "required";

  const address = draft.contactUrl.trim();
  const contactUrl = normalizeContactUrl(address);
  if (address && !contactUrl) {
    errors.contactUrl = "contactUrlInvalid";
  }

  if (
    draft.socialLinks.some(
      (link) =>
        !link.name.trim() ||
        !isHttpsUrl(link.url) ||
        !SOCIAL_ICON_OPTIONS.includes(link.icon as SocialIcon),
    )
  ) {
    errors.socialLinks = "socialLinksInvalid";
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  return {
    ok: true,
    value: {
      heroIntroduction: draft.heroIntroduction,
      heroIntroductionEn: draft.heroIntroductionEn,
      contactUrl,
      socialLinks: draft.socialLinks.map((link) => ({
        name: link.name,
        url: link.url.trim(),
        icon: link.icon as SocialIcon,
      })),
    },
  };
}
