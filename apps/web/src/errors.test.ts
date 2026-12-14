import { describe, expect, it } from 'vitest';
import { OUT_OF_SPACE, errorText } from './errors.ts';

describe('errorText', () => {
  it('says what failed when the browser rejects with null', () => {
    expect(errorText(null, 'Starting the handout')).toBe('Starting the handout failed, and the browser gave no reason. Try again; if it fails again, try another browser.');
    expect(errorText(new Error(''), 'Building the deck')).toMatch(/^Building the deck failed/);
  });

  it('keeps the message of an error that has one', () => {
    expect(errorText(new Error('The PDF has no pages.'), 'Starting the handout')).toBe('The PDF has no pages.');
    expect(errorText('Quota exceeded', 'Starting the handout')).toBe('Quota exceeded');
  });

  it('names the cause when the browser has no room left, whatever message it gives', () => {
    expect(errorText(new DOMException('', 'QuotaExceededError'), 'Starting the handout')).toBe(OUT_OF_SPACE);
    expect(errorText(new DOMException('The transaction was aborted.', 'AbortError'), 'Starting the handout')).toBe('The transaction was aborted.');
  });
});
