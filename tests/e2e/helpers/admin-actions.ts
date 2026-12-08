import { expect, type Locator, type Page } from "@playwright/test";

export function decodeHtmlAttribute(value: string): string {
  return value
    .replaceAll("&quot;", '"')
    .replaceAll("&#x27;", "'")
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

/**
 * 从服务端渲染 HTML 中提取满足条件表单的隐藏字段（含 Next Server Action 标记）。
 */
export function extractHiddenFormFields(
  html: string,
  predicate: (formMarkup: string) => boolean,
): Array<[string, string]> {
  const forms = [...html.matchAll(/<form\b[\s\S]*?<\/form>/g)].map((match) => match[0]);
  const form = forms.find(predicate);
  expect(form, "页面上应找到目标表单").toBeTruthy();

  return [...form!.matchAll(/<input\b[^>]*>/g)]
    .map(([input]) => {
      const attributes = Object.fromEntries(
        [...input.matchAll(/\b(name|value|type)="([^"]*)"/g)].map(([, key, value]) => [key, value]),
      );
      return attributes;
    })
    .filter((input) => input.type === "hidden" && Boolean(input.name))
    .map(({ name, value = "" }) => [name, decodeHtmlAttribute(value)]);
}

/**
 * 提交携带隐藏字段与业务字段的 Server Action 表单请求。
 */
export async function submitFormAction(
  origin: string,
  path: string,
  hiddenFields: Array<[string, string]>,
  values: Record<string, string>,
  cookie?: string,
): Promise<Response> {
  const formData = new FormData();
  for (const [name, value] of hiddenFields) {
    formData.append(name, value);
  }
  for (const [name, value] of Object.entries(values)) {
    formData.set(name, value);
  }
  return fetch(`${origin}${path}`, {
    method: "POST",
    headers: {
      ...(cookie ? { cookie } : {}),
      origin,
      referer: `${origin}${path}`,
    },
    body: formData,
    redirect: "manual",
  });
}

/**
 * 点击会触发确认对话框的按钮，校验提示文案后点击取消关闭。
 */
export async function expectAlertConfirmation(
  page: Page,
  button: Locator,
  expectedMessage: string,
): Promise<void> {
  await button.click();
  const dialog = page.getByRole("alertdialog");
  await dialog.waitFor();
  const escaped = expectedMessage.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  expect(await dialog.innerText()).toMatch(new RegExp(escaped));
  await dialog.getByRole("button", { name: "取消" }).click();
}
