/**
 * The synthetic sample document and the three questions used by the README, the
 * empty chat screen, the integration tests and the Playwright smoke test. Keeping
 * them in one place means the documented expectations are the tested ones.
 *
 * Client-safe: imported by the chat UI, so it must stay free of server code.
 */

export const SAMPLE_DOCUMENT = {
  filename: 'sample-equipment-travel-policy.md',
  /** Served from `public/demo/`. */
  url: '/demo/sample-equipment-travel-policy.md',
  /** Section titles the Markdown extractor produces, in document order. */
  sections: [
    'Example Robotics Equipment and Travel Policy',
    'Laptop Refresh',
    'Home Office Stipend',
    'Travel Booking',
    'Expense Claims',
    'Lost or Damaged Equipment',
  ],
} as const;

export type DemoQuestion = {
  id: 'known-answer' | 'two-sections' | 'unanswerable';
  /** Short label shown on the suggestion chip. */
  label: string;
  question: string;
  /** What a correct answer says, written from the sample document. */
  expectedAnswer: string;
  /** Section titles the evidence cards should cite; empty means no evidence. */
  expectedSections: string[];
};

export const DEMO_QUESTIONS: readonly DemoQuestion[] = [
  {
    id: 'known-answer',
    label: 'Known answer',
    question: 'How often are laptops replaced?',
    expectedAnswer:
      'Every 36 months, or sooner if a repair quote exceeds half the cost of a new machine.',
    expectedSections: ['Laptop Refresh'],
  },
  {
    id: 'two-sections',
    label: 'Needs two sections',
    question: 'How much is the home office stipend, and how long do I have to submit the claim?',
    expectedAnswer:
      '600 euros, claimable during the first 90 days; each expense claim must be submitted within 30 days of the purchase date.',
    expectedSections: ['Home Office Stipend', 'Expense Claims'],
  },
  {
    id: 'unanswerable',
    label: 'Not in the document',
    question: 'What is the parental leave policy?',
    expectedAnswer:
      'The assistant says it could not find enough information in the document, and shows no evidence cards.',
    expectedSections: [],
  },
];
