import { describe, expect, test } from "vitest";
import { validateSiteSettings } from "@/lib/site-settings";

const validSettings = {
  heroIntroduction: "  原文介绍\n保留换行  ",
  heroIntroductionEn: "English introduction",
  contactUrl: "mailto:hello@example.com",
  socialLinks: [
    { name: "GitHub", url: "https://github.com/lawson", icon: "code" },
  ],
};

describe("validateSiteSettings", () => {
  test("站点联系入口接受 mailto 与 HTTPS，并保留介绍原文", () => {
    const result = validateSiteSettings(validSettings);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.heroIntroduction).toBe("  原文介绍\n保留换行  ");

    const httpsResult = validateSiteSettings({
      ...validSettings,
      contactUrl: "https://example.com/contact",
    });
    expect(httpsResult.ok).toBe(true);

    const emailResult = validateSiteSettings({ ...validSettings, contactUrl: "  hello@example.com  " });
    expect(emailResult.ok).toBe(true);
    if (!emailResult.ok) return;
    expect(emailResult.value.contactUrl).toBe("mailto:hello@example.com");
  });

  test("站点联系入口拒绝 HTTP 和非邮件的 mailto 地址", () => {
    for (const contactUrl of ["http://example.com", "http://user@example.com", "mailto:not-an-email", "hello@example"]) {
      const result = validateSiteSettings({ ...validSettings, contactUrl });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.errors.contactUrl).toBe("contactUrlInvalid");
    }
  });

  test("社交链接必须有名称、HTTPS 地址和受支持图标", () => {
    for (const socialLink of [
      { name: "", url: "https://github.com/lawson", icon: "code" },
      { name: "GitHub", url: "http://github.com/lawson", icon: "code" },
      { name: "GitHub", url: "https://github.com/lawson", icon: "unknown" },
    ]) {
      const result = validateSiteSettings({
        ...validSettings,
        socialLinks: [socialLink],
      });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.errors.socialLinks).toBeTruthy();
    }

    const emptyLinks = validateSiteSettings({ ...validSettings, socialLinks: [] });
    expect(emptyLinks.ok).toBe(true);
  });
});
