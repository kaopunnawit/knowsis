import { describe, expect, it } from 'vitest';
import { GatewayError } from '@knowsis/ai/contract';
import { local } from './companion.ts';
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

  it('names an App too old for the plan as the likely cause when a plan request comes back in the wrong shape', () => {
    const wrongShape = new GatewayError('bad-output', 'GPT-6.2 Sol returned an answer in the wrong shape twice. Try again, or pick another model for this Role.', 'chatgpt');
    local.version = '0.1.2';
    expect(errorText(wrongShape, 'Running the handout')).toMatch(/^GPT-6\.2 Sol returned an answer in the wrong shape twice\..* Most likely the Knowsis App is too old\. The Knowsis App on this computer is version 0\.1\.2, /);
    // Another provider's answer, or another kind of failure, is not the App's.
    expect(errorText(new GatewayError('bad-output', 'Claude returned the wrong shape.', 'anthropic'), 'Running the handout')).toBe('Claude returned the wrong shape.');
    expect(errorText(new GatewayError('offline', 'Could not reach ChatGPT.', 'chatgpt'), 'Running the handout')).toBe('Could not reach ChatGPT.');
    local.version = '0.1.3';
    expect(errorText(wrongShape, 'Running the handout')).toBe(wrongShape.message);
    delete local.version;
    expect(errorText(wrongShape, 'Running the handout')).toBe(wrongShape.message);
  });
});
