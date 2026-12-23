import type { MarkupAnnotation } from '@pm/contracts';
import { expect, test, type Page } from '@playwright/test';
import { pickTool, serveMarkup } from './markup-data';
import { longSheet, turnedSheet } from './sheet-fixtures';

// Nothing a person drew or typed may vanish quietly, or go out under another person.

const sheet = turnedSheet();

test.use({ viewport: { width: 1440, height: 900 } });

const surface = (page: Page) => page.getByTestId('mark-surface');
const saveState = (page: Page) => page.getByTestId('save-state');
const form = (page: Page) => page.locator('[data-sheet-form]');

async function ready(page: Page) {
  await expect(surface(page)).toBeVisible({ timeout: 20_000 });
  await surface(page).scrollIntoViewIfNeeded();
}

async function press(page: Page, x: number, y: number, to?: [number, number]) {
  const box = await page.locator('canvas[role="img"]').boundingBox();
  if (!box) throw new Error('No sheet.');
  await page.mouse.move(box.x + box.width * x, box.y + box.height * y);
  await page.mouse.down();
  if (to) {
    const [u, v] = to;
    await page.mouse.move(box.x + box.width * u, box.y + box.height * v, { steps: 6 });
  }
  await page.mouse.up();
}

const unsentKeys = (page: Page) =>
  page.evaluate(() => Object.keys(sessionStorage).filter((key) => key.startsWith('pm.markup')));

test('a press elsewhere sends the comment being typed, and only that', async ({ page }) => {
  const server = await serveMarkup(page, sheet, { initial: { commentDelayMs: 1_500 } });
  await ready(page);
  await pickTool(page, 'Comment');
  await press(page, 0.2, 0.2);
  await form(page).getByRole('textbox').fill('First remark');
  await press(page, 0.7, 0.7);
  await press(page, 0.6, 0.6);
  await expect(form(page).getByRole('textbox')).toHaveValue('First remark');
  await expect(form(page)).toHaveCount(0);
  expect(server.comments.map((comment) => comment.body)).toEqual(['First remark']);

  // A refused comment keeps its words.
  server.failComments = true;
  await press(page, 0.3, 0.3);
  await form(page).getByRole('textbox').fill('Second remark');
  await press(page, 0.8, 0.8);
  await expect(form(page).getByRole('alert')).toBeVisible();
  await expect(form(page).getByRole('textbox')).toHaveValue('Second remark');
  await expect(form(page)).toHaveCount(1);
});

const box = (i: number): MarkupAnnotation => ({
  page: 1,
  kind: 'rectangle',
  geometry: { rect: [1_000 + i, 1_000, 2_000, 2_000] },
});

test('a full file says so, and no stroke starts', async ({ page }) => {
  const annotations = Array.from({ length: 500 }, (_, i) => box(i));
  const server = await serveMarkup(page, sheet, {
    initial: { draft: { schema: 1, annotations }, version: 1 },
  });
  await ready(page);
  await pickTool(page, 'Rectangle');
  await expect(page.getByText('This file holds as many marks as it can.')).toBeVisible();
  await press(page, 0.4, 0.4, [0.6, 0.6]);
  await expect(page.getByTestId('mark-preview')).toHaveCount(0);
  await expect(saveState(page)).toHaveAttribute('data-state', 'saved');
  expect(server.saves).toEqual([]);
});

test('strokes full of points stop the pen, not the other tools', async ({ page }) => {
  const points = Array.from({ length: 2_000 }, (_, i): [number, number] => [1_000 + i, 1_000]);
  const stroke: MarkupAnnotation = { page: 1, kind: 'pen', geometry: { points } };
  const annotations = Array.from({ length: 10 }, () => stroke);
  const server = await serveMarkup(page, sheet, {
    initial: { draft: { schema: 1, annotations }, version: 1 },
  });
  await ready(page);
  await pickTool(page, 'Pen');
  await expect(page.getByText('This file holds as many marks as it can.')).toBeVisible();
  const canvas = await page.locator('canvas[role="img"]').boundingBox();
  if (!canvas) throw new Error('No sheet.');
  await page.mouse.move(canvas.x + canvas.width * 0.4, canvas.y + canvas.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(canvas.x + canvas.width * 0.6, canvas.y + canvas.height * 0.6, {
    steps: 6,
  });
  await expect(page.getByTestId('mark-preview')).toHaveCount(0);
  await page.mouse.up();
  await pickTool(page, 'Rectangle');
  await expect(page.getByText('This file holds as many marks as it can.')).toHaveCount(0);
  await press(page, 0.4, 0.4, [0.6, 0.6]);
  await expect.poll(() => server.draft?.annotations.length).toBe(11);
});

async function signOut(page: Page) {
  await page.getByRole('button', { name: /Account menu/ }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
}

test('signing out sends what is unsent and leaves nothing behind', async ({ page }) => {
  const server = await serveMarkup(page, sheet, { initial: { failWith: 503 } });
  await ready(page);
  await pickTool(page, 'Rectangle');
  await press(page, 0.1, 0.1, [0.3, 0.3]);
  await expect(saveState(page)).toHaveAttribute('data-state', 'offline');
  // The marks are kept under the person and the company they belong to.
  expect((await unsentKeys(page))[0]).toMatch(
    /^pm\.markup:0190c7a1-0000-7000-8000-000000000001:[0-9a-f-]{36}:/,
  );

  const asked: string[] = [];
  page.once('dialog', (dialog) => {
    asked.push(dialog.message());
    void dialog.dismiss();
  });
  await signOut(page);
  await expect.poll(() => asked.length).toBe(1);
  await expect(page).toHaveURL(/submittals/);
  expect(await unsentKeys(page)).toHaveLength(1);

  server.failWith = undefined;
  await page.keyboard.press('Escape');
  await signOut(page);
  await expect(page).toHaveURL(/signed-out/);
  expect(server.draft?.annotations).toHaveLength(1);
  expect(await unsentKeys(page)).toEqual([]);
  expect(asked).toHaveLength(1);
});

test('signing out anyway removes what could not be sent', async ({ page }) => {
  await serveMarkup(page, sheet, { initial: { failWith: 503 } });
  await ready(page);
  await pickTool(page, 'Rectangle');
  await press(page, 0.1, 0.1, [0.3, 0.3]);
  await expect(saveState(page)).toHaveAttribute('data-state', 'offline');
  page.once('dialog', (dialog) => void dialog.accept());
  await signOut(page);
  await expect(page).toHaveURL(/signed-out/);
  expect(await unsentKeys(page)).toEqual([]);
});

test('the decision waits for the marks: they are sent at once, and Record waits', async ({
  page,
}) => {
  const server = await serveMarkup(page, sheet, { initial: { failWith: 503 } });
  await ready(page);
  await pickTool(page, 'Rectangle');
  await press(page, 0.1, 0.1, [0.3, 0.3]);
  await expect(saveState(page)).toHaveAttribute('data-state', 'offline');
  await page.getByRole('radio').first().check();
  server.failWith = undefined;
  // Without the flush the next attempt would be seconds away.
  const asked = Date.now();
  await page.getByRole('button', { name: 'Record decision' }).click();
  await expect.poll(() => server.saves.length, { timeout: 1_000 }).toBe(1);
  expect(Date.now() - asked).toBeLessThan(1_500);
  const record = page.getByRole('dialog').getByRole('button', { name: /Record/ });
  await expect(record).toBeEnabled();
});

test('Record is off while a comment is still being typed', async ({ page }) => {
  await serveMarkup(page, sheet);
  await ready(page);
  await pickTool(page, 'Comment');
  await press(page, 0.2, 0.2);
  await form(page).getByRole('textbox').fill('Not sent yet');
  await page.getByRole('radio').first().check();
  await page.getByRole('button', { name: 'Record decision' }).click();
  const record = page.getByRole('dialog').getByRole('button', { name: /Record/ });
  await expect(record).toBeDisabled();
});

test('a decision sends what was shown, and shows it again when a colleague changed it', async ({
  page,
}) => {
  const server = await serveMarkup(page, sheet);
  await ready(page);
  await pickTool(page, 'Rectangle');
  await press(page, 0.1, 0.1, [0.3, 0.3]);
  await pickTool(page, 'Comment');
  await press(page, 0.5, 0.5);
  await form(page).getByRole('textbox').fill('Move the drain');
  await form(page).getByRole('button', { name: 'Add comment' }).click();
  await expect(form(page)).toHaveCount(0);
  await page.getByRole('radio').first().check();
  await page
    .getByRole('textbox', { name: /^(Reason|Comments for the contractor|Comment \(optional\))/ })
    .fill('See the marks');
  await page.getByRole('button', { name: 'Record decision' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('1 mark and 1 comment');
  await expect(dialog.getByRole('listitem')).toContainText('Move the drain');

  server.colleagueChanges = 1;
  await dialog.getByRole('button', { name: /Record/ }).click();
  await expect(dialog.getByRole('alert')).toContainText('changed since you opened this');
  await expect(dialog).toContainText('2 marks and 1 comment');
  await expect(dialog).toContainText('See the marks');
  await dialog.getByRole('button', { name: /Record/ }).click();
  await expect(dialog).toHaveCount(0);
  const [first, second] = server.decisions;
  expect(first?.reviewDrafts).toMatchObject({ marks: 1, comments: 1 });
  expect(second?.reviewDrafts).toMatchObject({ marks: 2, comments: 1 });
  expect(second?.comment).toBe('See the marks');
});

const pageLeft = (page: Page) => {
  page.on('dialog', (dialog) => void dialog.accept());
  return page.reload();
};

test('a note typed and not placed survives a reload, and sign-out asks', async ({ page }) => {
  await serveMarkup(page, sheet);
  await ready(page);
  await pickTool(page, 'Text');
  await press(page, 0.2, 0.2, [0.4, 0.3]);
  await form(page).getByRole('textbox').fill('Check the invert level');
  const asked: string[] = [];
  page.on('dialog', (dialog) => asked.push(dialog.type()));
  await pageLeft(page);
  await ready(page);
  await expect(form(page).getByRole('textbox')).toHaveValue('Check the invert level');
  expect(asked).toEqual(['beforeunload']);
  await signOut(page);
  await expect.poll(() => asked).toEqual(['beforeunload', 'confirm']);
});

test('the tool keys and undo work on an Arabic keyboard', async ({ page }) => {
  const server = await serveMarkup(page, sheet);
  await ready(page);
  await surface(page).dispatchEvent('keydown', { key: 'ق', code: 'KeyR', bubbles: true });
  await press(page, 0.1, 0.1, [0.3, 0.3]);
  await expect
    .poll(() => server.draft?.annotations.map((mark) => mark.kind))
    .toEqual(['rectangle']);
  const undo = { key: 'ئ', code: 'KeyZ', ctrlKey: true, bubbles: true };
  await surface(page).dispatchEvent('keydown', undo);
  await expect.poll(() => server.draft?.annotations).toEqual([]);
});

test('a conflict keeps both versions, and asks before it deletes', async ({ page }) => {
  const server = await serveMarkup(page, sheet);
  await ready(page);
  // Somebody of the same company saves two marks in the meantime.
  server.draft = { schema: 1, annotations: [box(1), box(2)] };
  server.version = 1;
  await pickTool(page, 'Rectangle');
  await press(page, 0.4, 0.4, [0.6, 0.6]);
  await expect(saveState(page)).toHaveAttribute('data-state', 'conflict');
  const asked: string[] = [];
  page.once('dialog', (dialog) => {
    asked.push(dialog.message());
    void dialog.dismiss();
  });
  await page.getByRole('button', { name: 'Keep only this screen' }).click();
  await expect.poll(() => asked).toEqual([expect.stringContaining('deletes 2 marks')]);
  expect(server.saves).toEqual([]);
  await page.getByRole('button', { name: 'Keep both' }).click();
  await expect(saveState(page)).toHaveAttribute('data-state', 'saved');
  expect(server.draft.annotations).toHaveLength(3);
});

test('marks of a step taken away stay readable until they are discarded', async ({ page }) => {
  const server = await serveMarkup(page, sheet, { initial: { failWith: 503 } });
  await ready(page);
  await pickTool(page, 'Rectangle');
  await press(page, 0.1, 0.1, [0.3, 0.3]);
  await expect(saveState(page)).toHaveAttribute('data-state', 'offline');
  server.isDecided = true;
  await pageLeft(page);
  await expect(saveState(page)).toHaveAttribute('data-state', 'closed', { timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Copy as text' })).toBeVisible();
  await page.getByRole('button', { name: 'Discard' }).click();
  await expect(page.getByRole('button', { name: 'Discard' })).toHaveCount(0);
  expect(await unsentKeys(page)).toEqual([]);
});

test('a restored comment on another sheet is announced, and is not sent unseen', async ({
  page,
}) => {
  const server = await serveMarkup(page, longSheet());
  await ready(page);
  await page.getByRole('button', { name: 'Next page' }).click();
  await ready(page);
  await pickTool(page, 'Comment');
  await press(page, 0.3, 0.3);
  await form(page).getByRole('textbox').fill('On the second sheet');
  await pageLeft(page);
  await ready(page);
  const waiting = page.getByRole('group', { name: 'Not sent yet' });
  await expect(waiting).toContainText('A comment on sheet 2 is not sent.');
  // A press on this sheet leads to it, and sends nothing.
  await pickTool(page, 'Comment');
  await press(page, 0.6, 0.6);
  await expect(form(page).getByRole('textbox')).toHaveValue('On the second sheet');
  await expect(waiting).toHaveCount(0);
  expect(server.commentKeys).toEqual([]);
});

test('saving a comment again after leaving makes no second one', async ({ page }) => {
  const server = await serveMarkup(page, sheet, { initial: { commentDelayMs: 4_000 } });
  await ready(page);
  await pickTool(page, 'Comment');
  await press(page, 0.3, 0.3);
  await form(page).getByRole('textbox').fill('Once only');
  await form(page).getByRole('button', { name: 'Add comment' }).click();
  await expect.poll(() => server.commentKeys.length).toBe(1);
  await pageLeft(page);
  await ready(page);
  await form(page).getByRole('button', { name: 'Add comment' }).click();
  await expect.poll(() => server.commentKeys.length).toBe(2);
  expect(server.commentKeys[1]).toBe(server.commentKeys[0]);
});
