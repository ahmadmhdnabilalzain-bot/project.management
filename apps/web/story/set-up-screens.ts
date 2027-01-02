import { expect, type Page } from '@playwright/test';

// What the set-up walk does with the dialogs of the set-up screens.

export const dialogOf = (page: Page) => page.getByRole('dialog');

/** Makes the invitation the open dialog is for, and gives back its one-time link. */
export async function linkFor(page: Page, name: string, email: string): Promise<string> {
  const dialog = dialogOf(page);
  await dialog.getByLabel('Name', { exact: false }).first().fill(name);
  await dialog.getByLabel('Email address').fill(email);
  await dialog.getByRole('button', { name: 'Make the link' }).click();
  const link = await dialog.getByLabel('Link', { exact: true }).inputValue();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toBeHidden();
  return link;
}

export async function addCompany(page: Page, name: string, type: string, nameAr?: string) {
  await page.getByRole('button', { name: 'Add a company' }).click();
  const dialog = dialogOf(page);
  await dialog.getByLabel('Name in English').fill(name);
  if (nameAr) await dialog.getByLabel('Name in Arabic').fill(nameAr);
  await dialog.getByRole('checkbox', { name: type, exact: true }).check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('link', { name })).toBeVisible();
}

export async function appoint(page: Page, company: string) {
  await page.getByRole('button', { name: 'Appoint a company' }).click();
  const dialog = dialogOf(page);
  await dialog.getByLabel('Company', { exact: false }).first().selectOption({ label: company });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
}
