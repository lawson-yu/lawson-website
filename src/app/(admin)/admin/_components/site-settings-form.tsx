"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SocialIcon } from "@/components/social-icon";
import { AdminIntlProvider } from "@/components/admin/admin-intl-provider";
import { SOCIAL_ICON_OPTIONS, type SiteSettingsDraft } from "@/lib/site-settings";
import { saveSiteSettings, type SiteSettingsActionState } from "@/server/site-settings-actions";

interface SiteSettingsFormProps {
  initialValues: SiteSettingsDraft;
}

interface EditableSocialLink {
  id: string;
  name: string;
  url: string;
  icon: string;
}

const initialActionState: SiteSettingsActionState = { status: "idle" };

const socialIconLabels = {
  code: "socialIconCode",
  work: "socialIconWork",
  camera: "socialIconCamera",
  video: "socialIconVideo",
  link: "socialIconLink",
  github: "socialIconGithub",
  x: "socialIconX",
  google: "socialIconGoogle",
} satisfies Record<(typeof SOCIAL_ICON_OPTIONS)[number], string>;

export function SiteSettingsForm(props: SiteSettingsFormProps) {
  return (
    <AdminIntlProvider>
      <SiteSettingsFormContent {...props} />
    </AdminIntlProvider>
  );
}

function SiteSettingsFormContent({ initialValues }: SiteSettingsFormProps) {
  const t = useTranslations("Admin");
  const [state, formAction, isPending] = useActionState(
    saveSiteSettings,
    initialActionState,
  );
  const [heroIntroduction, setHeroIntroduction] = useState(
    initialValues.heroIntroduction,
  );
  const [heroIntroductionEn, setHeroIntroductionEn] = useState(initialValues.heroIntroductionEn);
  const [contactUrl, setContactUrl] = useState(initialValues.contactUrl);
  const [socialLinks, setSocialLinks] = useState<EditableSocialLink[]>(() =>
    initialValues.socialLinks.map((link, index) => ({
      ...link,
      id: `initial-${index}`,
    })),
  );

  const contactInput = useRef<HTMLInputElement>(null);
  const socialLinksError = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (state.errors?.contactUrl) contactInput.current?.focus();
    else if (state.errors?.socialLinks) socialLinksError.current?.focus();
  }, [state]);

  const invalidFields = [
    state.errors?.heroIntroduction ? t("homeIntroductionZh") : null,
    state.errors?.heroIntroductionEn ? t("homeIntroductionEn") : null,
    state.errors?.contactUrl ? t("contactLinkLabel") : null,
    state.errors?.socialLinks ? t("socialLinksLabel") : null,
  ].filter(Boolean);

  const missingFields = [
    !heroIntroduction.trim() ? t("homeIntroductionZh") : null,
    !heroIntroductionEn.trim() ? t("homeIntroductionEn") : null,
    !contactUrl.trim() ? t("contactLinkLabel") : null,
    socialLinks.length === 0 ? t("socialLinksLabel") : null,
  ].filter((field): field is string => field !== null);

  function updateSocialLink(
    id: string,
    field: "name" | "url" | "icon",
    value: string,
  ) {
    setSocialLinks((current) =>
      current.map((link) =>
        link.id === id ? { ...link, [field]: value } : link,
      ),
    );
  }

  function moveSocialLink(index: number, offset: -1 | 1) {
    setSocialLinks((current) => {
      const reordered = [...current];
      const [link] = reordered.splice(index, 1);
      reordered.splice(index + offset, 0, link);
      return reordered;
    });
  }

  return (
    <form action={formAction} className="admin-settings-form">
      {missingFields.length > 0 && (
        <p className="admin-feedback" role="status">
          {t("homeMissingFields", { fields: missingFields.join("、") })}
        </p>
      )}

      <fieldset>
        <legend>{t("homeIntroductionSection")}</legend>
        <label className="admin-settings-form__field" htmlFor="hero-introduction">
          {t("homeIntroductionZh")}
          <Textarea
            id="hero-introduction"
            name="heroIntroduction"
            rows={3}
            value={heroIntroduction}
            onChange={(event) => setHeroIntroduction(event.target.value)}
            aria-invalid={Boolean(state.errors?.heroIntroduction)}
            aria-describedby="hero-introduction-help"
          />
          <small id="hero-introduction-help">
            {t("homeIntroductionHelp")}
          </small>
        </label>
        <label className="admin-settings-form__field" htmlFor="hero-introduction-en">
          {t("homeIntroductionEn")}
          <Textarea
            id="hero-introduction-en"
            name="heroIntroductionEn"
            rows={3}
            value={heroIntroductionEn}
            onChange={(event) => setHeroIntroductionEn(event.target.value)}
            aria-invalid={Boolean(state.errors?.heroIntroductionEn)}
            aria-describedby="hero-introduction-help"
          />
        </label>
      </fieldset>

      <fieldset>
        <legend>{t("contactSocialSection")}</legend>
        <label className="admin-settings-form__field" htmlFor="contact-url">
          {t("contactLinkLabel")}
          <Input
            ref={contactInput}
            id="contact-url"
            name="contactUrl"
            type="text"
            inputMode="url"
            value={contactUrl}
            onChange={(event) => setContactUrl(event.target.value)}
            aria-invalid={Boolean(state.errors?.contactUrl)}
            aria-describedby={
              state.errors?.contactUrl ? "contact-url-error" : "contact-url-help"
            }
          />
          <small id="contact-url-help">{t("contactLinkHelp")}</small>
          {state.errors?.contactUrl && (
            <small className="admin-settings-form__error" id="contact-url-error">
              {state.errors.contactUrl}
            </small>
          )}
        </label>

        <section className="admin-settings-form__section" aria-labelledby="social-links-title">
          <h2 id="social-links-title">{t("socialLinksLabel")}</h2>
          <p>{t("socialLinksHelp")}</p>
          <input
            type="hidden"
            name="socialLinks"
            value={JSON.stringify(
              socialLinks.map(({ name, url, icon }) => ({ name, url, icon })),
            )}
          />
          {socialLinks.map((link, index) => (
            <div className="admin-social-link" key={link.id}>
              <label className="admin-social-link__field" htmlFor={`social-name-${link.id}`}>
                {t("socialLinkName")}
                <Input
                  id={`social-name-${link.id}`}
                  value={link.name}
                  onChange={(event) =>
                    updateSocialLink(link.id, "name", event.target.value)
                  }
                  aria-label={t("socialLinkNameLabel", { index: index + 1 })}
                  aria-invalid={Boolean(state.errors?.socialLinks)}
                />
              </label>
              <div className="admin-social-link__field">
                <label htmlFor={`social-icon-${link.id}`}>{t("socialLinkIcon")}</label>
                <div className="flex items-center gap-2">
                  <span role="img" aria-label={t("socialLinkIconPreview", { index: index + 1 })}>
                    <SocialIcon icon={link.icon} />
                  </span>
                  <Select value={link.icon} onValueChange={(value) => { if (value) updateSocialLink(link.id, "icon", value); }}>
                    <SelectTrigger id={`social-icon-${link.id}`} aria-label={t("socialLinkIconLabel", { index: index + 1 })}>
                      <SelectValue>{t(socialIconLabels[link.icon as keyof typeof socialIconLabels] ?? "socialIconLink")}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {SOCIAL_ICON_OPTIONS.map((icon) => (
                        <SelectItem key={icon} value={icon}><SocialIcon icon={icon} />{t(socialIconLabels[icon])}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="admin-social-link__actions">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={t("moveSocialLinkUp", { index: index + 1 })}
                  disabled={index === 0}
                  onClick={() => moveSocialLink(index, -1)}
                >
                  <ArrowUp aria-hidden="true" size={16} />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={t("moveSocialLinkDown", { index: index + 1 })}
                  disabled={index === socialLinks.length - 1}
                  onClick={() => moveSocialLink(index, 1)}
                >
                  <ArrowDown aria-hidden="true" size={16} />
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="icon"
                  aria-label={t("removeSocialLink", { index: index + 1 })}
                  onClick={() =>
                    setSocialLinks((current) =>
                      current.filter((item) => item.id !== link.id),
                    )
                  }
                >
                  <Trash2 aria-hidden="true" size={16} />
                </Button>
              </div>
              <label
                className="admin-social-link__field admin-social-link__url"
                htmlFor={`social-url-${link.id}`}
              >
                {t("socialLinkUrl")}
                <Input
                  id={`social-url-${link.id}`}
                  type="url"
                  value={link.url}
                  onChange={(event) =>
                    updateSocialLink(link.id, "url", event.target.value)
                  }
                  aria-label={t("socialLinkUrlLabel", { index: index + 1 })}
                  aria-invalid={Boolean(state.errors?.socialLinks)}
                />
              </label>
            </div>
          ))}
          {state.errors?.socialLinks && (
            <p ref={socialLinksError} tabIndex={-1} className="admin-settings-form__error" role="alert">
              {state.errors.socialLinks}
            </p>
          )}
          <Button
            className="admin-button"
            type="button"
            variant="outline"
            size="lg"
            onClick={() =>
              setSocialLinks((current) => [
                ...current,
                { id: crypto.randomUUID(), name: "", url: "", icon: "link" },
              ])
            }
          >
            <Plus aria-hidden="true" size={16} /> {t("addSocialLink")}
          </Button>
        </section>
      </fieldset>

      <div className="admin-actions">
        <Button className="admin-button admin-settings-form__save" type="submit" variant="default" size="lg" disabled={isPending}>
          {isPending ? t("saving") : t("saveSettings")}
        </Button>
        {state.message && (
          <p
            className="admin-settings-form__message"
            data-status={state.status}
            role={state.status === "error" ? "alert" : "status"}
          >
            {invalidFields.length > 0
              ? t("homeInvalidFields", { fields: invalidFields.join(t("homeFieldSeparator")) })
              : state.message}
          </p>
        )}
      </div>
    </form>
  );
}
