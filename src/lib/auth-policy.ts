/** 解析站长邮箱白名单配置，归一化为去重后的小写邮箱列表。 */
export function parseAdminEmails(configuredEmails = process.env.ADMIN_EMAILS ?? ""): string[] {
  const seen = new Set<string>();
  for (const raw of configuredEmails.split(",")) {
    const normalized = raw.trim().toLowerCase();
    if (normalized) {
      seen.add(normalized);
    }
  }
  return Array.from(seen);
}

/** 判断给定已验证邮箱是否命中站长白名单。 */
export function isSiteOwner(
  email: string | null | undefined,
  emailVerified: boolean,
  configuredEmails = process.env.ADMIN_EMAILS ?? "",
): boolean {
  if (!email || !emailVerified) return false;
  return parseAdminEmails(configuredEmails).includes(email.trim().toLowerCase());
}
