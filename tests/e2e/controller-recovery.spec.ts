import { expect, test } from '@playwright/test';

for (const failure of [
  { code: 'session-expired', status: 410, text: 'has expired' },
  { code: 'session-not-found', status: 404, text: 'could not be found' },
  { code: 'session-superseded', status: 410, text: 'taken over the board' },
]) {
  test(`explains ${failure.code} and starts a fresh game only on request`, async ({
    page,
  }) => {
    let creates = 0;
    await page.route('**/api/sessions**', async (route) => {
      if (route.request().method() === 'POST') {
        creates++;
        await route.fulfill({
          status: 201,
          json: {
            protocolVersion: 1,
            sessionId: 'fresh-session',
            view: {
              version: 0,
              kind: 'class-select',
              display: { status: 'ready', legalChoices: [1, 2, 3] },
            },
          },
        });
      } else {
        await route.fulfill({
          status: failure.status,
          json: {
            protocolVersion: 1,
            error: { code: failure.code, message: 'untrusted detail' },
          },
        });
      }
    });
    await page.goto('/?mode=controller&session=old-session');
    await expect(page.getByText(failure.text, { exact: false })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reconnect' })).toHaveCount(
      0,
    );
    expect(creates).toBe(0);
    await page.getByRole('button', { name: 'New Game' }).click();
    await expect(page.getByRole('button', { name: 'Choose 1' })).toBeEnabled();
    expect(creates).toBe(1);
    await expect
      .poll(() =>
        page.evaluate(() =>
          localStorage.getItem('vestaquest.controller.session'),
        ),
      )
      .toBe('fresh-session');
    // A superseded link must not keep overriding the new, confirmed session on reload.
    expect(new URL(page.url()).searchParams.get('session')).toBeNull();
  });
}

test('explicit board refresh locks choices and preserves the linked game', async ({
  page,
}) => {
  const ready = {
    protocolVersion: 1,
    sessionId: 'refresh-session',
    view: {
      version: 0,
      kind: 'class-select',
      display: { status: 'ready', legalChoices: [1, 2, 3] },
    },
  };
  let finish!: () => void;
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let refreshes = 0;
  await page.route('**/api/sessions**', async (route) => {
    if (route.request().url().endsWith('/display/retry')) {
      refreshes++;
      await held;
      await route.fulfill({
        status: 200,
        json: {
          ...ready,
          view: {
            ...ready.view,
            display: { status: 'locked', legalChoices: [] },
          },
        },
      });
    } else await route.fulfill({ status: 200, json: ready });
  });
  await page.goto('/?mode=controller&session=refresh-session');
  await expect(
    page.getByRole('link', { name: 'Link to this game' }),
  ).toHaveAttribute('href', '?mode=controller&session=refresh-session');
  await page.getByRole('button', { name: 'Show Current Board' }).click();
  await expect(page.getByRole('button', { name: 'Choose 1' })).toBeDisabled();
  finish();
  await expect(page.getByRole('button', { name: 'Choose 1' })).toBeEnabled();
  expect(refreshes).toBe(1);
});
