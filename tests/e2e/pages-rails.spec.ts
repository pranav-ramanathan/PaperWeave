// Pages, switched on (`PAGES=1`, README.md "Test slots"): the view takes the whole width, the PDF
// pane and its divider step aside, Source brings them back, and the build goes on behind both.
// Runs only where the web server was started with the switch on; the rest of the suite is the
// proof that with it off nothing changes.
import { expect, test } from '@playwright/test';
import { newPaper, person, run, showSource, signIn } from './helpers';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

test('with PAGES on the editor shows the pages at the full width and no PDF pane', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const { page, email } = await person(browser, 'pages-rails');
  await page.goto('/sign-in');
  await signIn(page, email);
  await newPaper(page, 'Pages rails', 'article');

  const view = page.getByRole('group', { name: 'View' });
  const pagesView = page.getByTestId('pages-view');
  const pdfPane = page.locator('.build');
  const handle = page.getByRole('separator', { name: 'Resize the editor and the PDF' });
  const panes = page.locator('.panes');
  // The build is the pane's own, drawn or not: asked as the DOM has it.
  const status = pdfPane.getByRole('status', { includeHidden: true });

  // Pages: the toolbar says so, the frame holds the paper's sheets and is as wide as the
  // workspace's panes.
  await expect(view.getByRole('button', { name: 'Pages' })).toHaveAttribute('aria-pressed', 'true');
  await expect(view.getByRole('button', { name: 'Visual' })).toHaveCount(0);
  await expect(pagesView).toBeVisible();
  await expect(pagesView.locator('.pg-sheet').first()).toBeVisible();
  await expect(pdfPane).toBeHidden();
  await expect(handle).toBeHidden();
  await expect(page.getByRole('button', { name: 'PDF', exact: true })).toBeVisible();
  const [frame, row] = [await pagesView.boundingBox(), await panes.boundingBox()];
  // Inside the pane's own gutter (0.75rem each side) and no narrower.
  expect(row!.width - frame!.width).toBeLessThanOrEqual(30);

  // The build runs in the background, with nothing of it on screen.
  await expect(status).toHaveText('The PDF is up to date.', { timeout: 90_000 });

  // Source: the code and the PDF pane side by side, with the divider, as before.
  await showSource(page);
  await expect(pagesView).toHaveCount(0);
  await expect(page.locator('.editor .cm-content')).toBeVisible();
  await expect(pdfPane).toBeVisible();
  await expect(handle).toBeVisible();
  const [code, pdf] = [
    await page.locator('.editor .cm-content').boundingBox(),
    await pdfPane.boundingBox(),
  ];
  expect(code!.x + code!.width).toBeLessThanOrEqual(pdf!.x);
  await expect(status).toHaveText('The PDF is up to date.');
  // Nothing was selected in Pages, so nothing is selected in the code (and no selection's menu
  // stands over the toolbar).
  expect(await page.evaluate(() => getSelection()!.isCollapsed)).toBe(true);
  await expect(page.getByRole('toolbar', { name: 'Selection actions' })).toHaveCount(0);

  // And back: the PDF pane steps aside again.
  await view.getByRole('button', { name: 'Pages' }).click();
  await expect(pagesView).toBeVisible();
  await expect(pdfPane).toBeHidden();
  await expect(handle).toBeHidden();
});

// A file read before \begin{document} holds definitions, and Pages draws the paper, not them: it
// opens in Source alone. With Pages on (the default) the old visual view is offered nowhere, and
// that file had been the one place left that still offered it (the View group's "Visual").
test('with PAGES on a file of definitions opens in Source, with no old visual view to choose', async ({
  browser,
}) => {
  const { page, email } = await person(browser, 'pages-rails-defs');
  await signInWithPaper(page, email, `pages-rails-defs ${run}`, [
    {
      path: 'main.tex',
      text: '\\documentclass{article}\n\\input{macros}\n\\begin{document}\nHello from \\sys.\n\\end{document}\n',
    },
    { path: 'macros.tex', text: '\\newcommand{\\sys}{PaperWeave}\n' },
  ]);
  await page.getByRole('link', { name: 'macros.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for macros.tex' })).toBeVisible();
  await expect(page.locator('.editor .source .cm-content')).toContainText('\\newcommand');
  await expect(page.getByRole('toolbar', { name: 'Editor tools' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'View' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Visual', exact: true })).toHaveCount(0);
  await expect(page.locator('.editor .visual')).toBeHidden();
  await expect(page.getByTestId('pages-view')).toHaveCount(0);
});
