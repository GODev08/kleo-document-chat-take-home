import { expect, test } from '@playwright/test';
import { DEMO_QUESTIONS, SAMPLE_DOCUMENT } from '../../lib/demo';

/**
 * Smoke test of the reviewer's path, against the production build in fixture
 * mode: an in-memory database that starts empty for each run and the scripted
 * FIXTURE MODEL (not live AI). It proves the UI, routes, persistence and
 * evidence cards work together, not live answer quality.
 */

const known = DEMO_QUESTIONS.find((item) => item.id === 'known-answer')!;
const unanswerable = DEMO_QUESTIONS.find((item) => item.id === 'unanswerable')!;
const INSUFFICIENT = "I couldn't find enough information in the uploaded document to answer that.";

test('sample upload, cited answer, evidence card, and persistence across reload', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('note')).toContainText('Fixture mode — not live AI');

  // Upload the sample through the empty-state button (same path as a user file).
  await page.getByRole('button', { name: 'Use the sample document' }).click();
  const documents = page.getByRole('list', { name: 'Uploaded documents' });
  await expect(documents).toContainText(SAMPLE_DOCUMENT.filename);
  await expect(documents).toContainText('Ready');

  // Ask the known-answer question via its suggestion chip.
  await page.getByRole('button', { name: known.question }).click();
  await expect(page.getByLabel('Ask a question about the document')).toHaveValue(known.question);
  await page.getByRole('button', { name: 'Send' }).click();

  await expect(page.getByText('replaced every 36 months').first()).toBeVisible();
  const evidence = page.getByRole('region', { name: 'Evidence' });
  await expect(evidence).toHaveCount(1);
  await expect(evidence).toContainText('Evidence (1)');
  await expect(evidence).toContainText(`${SAMPLE_DOCUMENT.filename} · Laptop Refresh`);

  // Open the evidence card: the excerpt is the stored chunk text.
  const card = evidence.getByRole('button', { name: /Laptop Refresh/ });
  await card.click();
  await expect(card).toHaveAttribute('aria-expanded', 'true');
  await expect(evidence.locator('blockquote')).toContainText(
    'Laptops are replaced every 36 months, or sooner if a repair quote exceeds half the cost of a new machine.',
  );
  // Generation is finished once the composer offers Send again.
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible();

  // Reload: documents, question, answer and evidence come back from the database.
  await page.reload();
  await expect(documents).toContainText(SAMPLE_DOCUMENT.filename);
  await expect(page.getByText(known.question, { exact: true })).toBeVisible();
  await expect(page.getByText('replaced every 36 months').first()).toBeVisible();
  const restored = page.getByRole('region', { name: 'Evidence' });
  await expect(restored).toContainText(`${SAMPLE_DOCUMENT.filename} · Laptop Refresh`);
  const restoredCard = restored.getByRole('button', { name: /Laptop Refresh/ });
  await restoredCard.click();
  await expect(restored.locator('blockquote')).toContainText('Laptops are replaced every 36 months');

  // The unsupported question: an explicit refusal and no new evidence cards.
  await page.getByRole('button', { name: unanswerable.question }).click();
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText(INSUFFICIENT)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Evidence' })).toHaveCount(1);
});

test('oversized files never leave the browser; a non-JSON host error shows a readable message', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/);

  const uploadRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/documents') uploadRequests.push(request.method());
  });

  const fileInput = page.locator('#document-upload');
  await fileInput.setInputFiles({
    name: 'too-big.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.alloc(4 * 1024 * 1024 + 1),
  });
  // Scoped to the dismissible upload alert; Next.js also renders an empty
  // role="alert" route announcer.
  const alert = page.getByRole('alert').filter({ has: page.getByRole('button', { name: 'Dismiss' }) });
  await expect(alert).toContainText('"too-big.pdf" is larger than the 4 MB limit.');
  expect(uploadRequests).toEqual([]);
  await alert.getByRole('button', { name: 'Dismiss' }).click();

  // Simulate the hosting layer answering with plain text instead of the route's JSON.
  await page.route('**/api/documents', (route) =>
    route.fulfill({
      status: 413,
      contentType: 'text/plain',
      body: 'Request Entity Too Large\n\nFUNCTION_PAYLOAD_TOO_LARGE',
    }),
  );
  await fileInput.setInputFiles({
    name: 'small.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Small\n\nA tiny synthetic file.'),
  });
  await expect(alert).toContainText('This file is too large to upload. The limit is 4 MB.');
  expect(uploadRequests).toEqual(['POST']);
});
