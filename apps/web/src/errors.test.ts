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

  it('names an App too old for the plan when a Role that runs on the plan cannot start, though the person is signed in', () => {
    const signIn = new GatewayError('missing-key', 'Sign in with ChatGPT in AI connections to use GPT-6 Luna.', 'chatgpt');
    local.version = '0.1.2';
    expect(errorText(signIn, 'Running the handout')).toMatch(/^The Knowsis App on this computer is version 0\.1\.2, and making material on a ChatGPT plan needs 0\.1\.3 or newer\. /);
    expect(errorText(signIn, 'Running the handout')).not.toContain('Sign in with ChatGPT');
    // A key that is missing, or an error that is another's, is not the App's doing.
    expect(errorText(new GatewayError('missing-key', 'Add your Anthropic key in AI connections.', 'anthropic'), 'Running the handout')).toBe('Add your Anthropic key in AI connections.');
    expect(errorText(new GatewayError('bad-output', 'GPT-6 Luna returned the wrong shape.', 'chatgpt'), 'Running the handout')).toBe('GPT-6 Luna returned the wrong shape.');
    local.version = '0.1.3';
    expect(errorText(signIn, 'Running the handout')).toBe(signIn.message);
    delete local.version;
    expect(errorText(signIn, 'Running the handout')).toBe(signIn.message);
  });

  it('adds that App as a cause when nothing connected can fill a Role, and keeps what the person is told to do', () => {
    const noRole = new GatewayError('no-role', 'Nothing you connected can read page images yet. In AI connections, add an AI key or a local model that reads images, or pick a vision model.');
    local.version = '0.1.2';
    expect(errorText(noRole, 'Starting the handout')).toMatch(/^Nothing you connected can read page images yet\. In AI connections, add .* a vision model\. The Knowsis App on this computer is version 0\.1\.2, /);
    local.version = '0.1.3';
    expect(errorText(noRole, 'Starting the handout')).toBe(noRole.message);
    delete local.version;
  });
});
