import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { TokenCounterTool } from '../components/TokenCounterTool';
import { client } from '../lib/client';
import { TokenCountResponse } from '../proto/proto/privutil';
import { deferred, installClipboard } from './helpers';

vi.mock('../lib/client', () => ({
  client: { tokenCount: vi.fn() },
}));

const tokenCount = client.tokenCount as unknown as Mock;
const wait = { timeout: 2000 };

const strategies = [
  { name: 'gpt-4o', label: 'GPT-4o exact', count: 123, sample: ['Hello', ' world', '\n', '\t'], exact: true, encoding: 'o200k_base', group: 'openai' },
  { name: 'claude', label: 'Claude estimate', count: 99, sample: [], exact: false, encoding: '', group: 'anthropic' },
  { name: 'word', label: 'Word count', count: 5, sample: ['a', 'b', 'c', 'd', 'e'], exact: true, encoding: '', group: 'unmapped-group' },
];

const okResponse = TokenCountResponse.create({ strategies, charCount: 12, byteCount: 14 });

let writeText: Mock;

beforeEach(() => {
  vi.resetAllMocks();
  writeText = installClipboard();
});

const typeText = (value = 'hello world') =>
  fireEvent.change(screen.getByPlaceholderText('Paste or type text to count tokens...'), { target: { value } });

const countedView = async () => {
  tokenCount.mockResolvedValue(okResponse);
  render(<TokenCounterTool />);
  typeText();
  await screen.findByText('GPT-4o exact', {}, wait);
};

describe('TokenCounterTool', () => {
  it('shows an empty state before any input', () => {
    render(<TokenCounterTool />);

    expect(screen.getByText('Enter text to see token count')).toBeInTheDocument();
    expect(tokenCount).not.toHaveBeenCalled();
  });

  it('counts tokens for the input and lists other tokenizers', async () => {
    await countedView();

    expect(tokenCount).toHaveBeenCalledWith({ text: 'hello world' });
    expect(screen.getByText('123')).toBeInTheDocument();
    expect(screen.getByText('encoding: o200k_base')).toBeInTheDocument();
    expect(screen.getByText('Chars: 12')).toBeInTheDocument();
    expect(screen.getByText('Bytes: 14')).toBeInTheDocument();
    expect(screen.getByText('Claude estimate')).toBeInTheDocument();
    expect(screen.getByText('Word count')).toBeInTheDocument();
    expect(screen.queryByText('Estimate')).not.toBeInTheDocument();
  });

  it('debounces rapid typing into a single request', async () => {
    tokenCount.mockResolvedValue(okResponse);
    render(<TokenCounterTool />);

    typeText('a');
    typeText('ab');
    typeText('abc');

    await screen.findByText('GPT-4o exact', {}, wait);
    expect(tokenCount).toHaveBeenCalledTimes(1);
    expect(tokenCount).toHaveBeenCalledWith({ text: 'abc' });
  });

  it('shows a counting indicator while the request is in flight', async () => {
    const pending = deferred<TokenCountResponse>();
    tokenCount.mockReturnValue(pending.promise);
    render(<TokenCounterTool />);

    typeText();
    expect(await screen.findByText('Counting...', {}, wait)).toBeInTheDocument();

    pending.resolve(okResponse);
    await waitFor(() => expect(screen.queryByText('Counting...')).not.toBeInTheDocument());
  });

  it('resets everything when the input is cleared', async () => {
    await countedView();

    typeText('   ');

    expect(await screen.findByText('Enter text to see token count', {}, wait)).toBeInTheDocument();
    expect(tokenCount).toHaveBeenCalledTimes(1);
  });

  it('switches the primary tokenizer from the comparison list and flags estimates', async () => {
    await countedView();

    fireEvent.click(screen.getByRole('button', { name: /Claude estimate/ }));

    expect(screen.getByText('99')).toBeInTheDocument();
    expect(screen.getByText('Estimate')).toBeInTheDocument();
    expect(screen.getByRole('combobox')).toHaveValue('claude');
    expect(screen.getByRole('button', { name: /GPT-4o exact/ })).toBeInTheDocument();
  });

  it('switches the primary tokenizer from the selector', async () => {
    await countedView();

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'word' } });

    expect(screen.getByText('Word count', { selector: 'span.text-sm' })).toBeInTheDocument();
  });

  describe('token preview', () => {
    it('toggles the preview and shows partial sample information', async () => {
      await countedView();
      expect(screen.queryByText('First 4 of 123 tokens')).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Show Token Preview' }));

      expect(screen.getByText('First 4 of 123 tokens')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Hide Token Preview' }));
      expect(screen.queryByText('First 4 of 123 tokens')).not.toBeInTheDocument();
    });

    it('makes whitespace tokens visible', async () => {
      await countedView();

      fireEvent.click(screen.getByRole('button', { name: 'Show Token Preview' }));

      expect(screen.getByText('Hello')).toBeInTheDocument();
      expect(screen.getByText('·world')).toBeInTheDocument();
      expect(screen.getByText('\\n')).toBeInTheDocument();
      expect(screen.getByText('\\t')).toBeInTheDocument();
    });

    it('states the full count when the sample covers every token', async () => {
      await countedView();
      fireEvent.change(screen.getByRole('combobox'), { target: { value: 'word' } });

      fireEvent.click(screen.getByRole('button', { name: 'Show Token Preview' }));

      expect(screen.getByText('5 tokens', { selector: 'span.uppercase' })).toBeInTheDocument();
    });

    it('does not offer a preview when the tokenizer returns no sample', async () => {
      await countedView();

      fireEvent.click(screen.getByRole('button', { name: /Claude estimate/ }));

      expect(screen.queryByRole('button', { name: /Token Preview/ })).not.toBeInTheDocument();
    });

    it('hides the preview when the tokenizer changes', async () => {
      await countedView();
      fireEvent.click(screen.getByRole('button', { name: 'Show Token Preview' }));

      fireEvent.change(screen.getByRole('combobox'), { target: { value: 'word' } });

      expect(screen.getByRole('button', { name: 'Show Token Preview' })).toBeInTheDocument();
    });

    it('copies the sample tokens to the clipboard', async () => {
      await countedView();
      fireEvent.click(screen.getByRole('button', { name: 'Show Token Preview' }));

      fireEvent.click(screen.getByRole('button', { name: 'Copy' }));

      await waitFor(() => expect(writeText).toHaveBeenCalledWith('Hello |  world | \n | \t'));
      expect(await screen.findByText('Copied')).toBeInTheDocument();
    });
  });

  describe('errors', () => {
    it.each([
      ['the error returned by the backend', () => tokenCount.mockResolvedValue(TokenCountResponse.create({ error: 'text too large' })), 'text too large'],
      ['the message of a failed request', () => tokenCount.mockRejectedValue(new Error('network down')), 'network down'],
      ['a fallback for a non-Error rejection', () => tokenCount.mockRejectedValue('nope'), 'Token counting failed'],
    ])('shows %s', async (_name, arrange, message) => {
      arrange();
      render(<TokenCounterTool />);

      typeText();

      expect(await screen.findByText(message, {}, wait)).toBeInTheDocument();
    });
  });
});
