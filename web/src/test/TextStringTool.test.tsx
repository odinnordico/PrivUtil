import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { TextStringTool } from '../components/TextStringTool';
import { client } from '../lib/client';
import {
  ListAction,
  SlugifyResponse,
  HiddenCharsResponse,
  TextReplaceResponse,
  StringObfuscateResponse,
  NumeronymResponse,
  NatoResponse,
  ListResponse,
} from '../proto/proto/privutil';
import { installClipboard } from './helpers';

vi.mock('../lib/client', () => ({
  client: {
    slugify: vi.fn(),
    hiddenChars: vi.fn(),
    textReplace: vi.fn(),
    stringObfuscate: vi.fn(),
    numeronymGenerate: vi.fn(),
    natoAlphabet: vi.fn(),
    listProcess: vi.fn(),
  },
}));

const wait = { timeout: 2000 };

let writeText: Mock;

beforeEach(() => {
  vi.resetAllMocks();
  writeText = installClipboard();
});

const openTab = (name: string) => {
  const view = render(<TextStringTool />);
  fireEvent.click(screen.getByRole('button', { name }));
  return view;
};

const settle = (ms = 450) => new Promise((r) => setTimeout(r, ms));

describe('TextStringTool', () => {
  it.each([
    ['Slugify', () => screen.getByPlaceholderText('Hello Wörld! This is a test...')],
    ['Hidden Chars', () => screen.getByPlaceholderText('Paste text here to inspect for hidden characters...')],
    ['Text Replacer', () => screen.getByPlaceholderText('Paste your text here...')],
    ['Obfuscator', () => screen.getByPlaceholderText('sk-AbCdEfGhIjKlMnOpQrStUvWxYz...')],
    ['Numeronym', () => screen.getByPlaceholderText('internationalization kubernetes accessibility')],
    ['NATO Alphabet', () => screen.getByPlaceholderText('SOS')],
    ['List Tools', () => screen.getByText('Action')],
  ])('switches to the %s tab', (tab, marker) => {
    openTab(tab);
    expect(marker()).toBeInTheDocument();
  });
});

describe('single-input tabs', () => {
  const tabs = [
    {
      tab: 'Slugify',
      placeholder: 'Hello Wörld! This is a test...',
      fn: () => client.slugify as unknown as Mock,
      input: 'Hello World',
      ok: SlugifyResponse.create({ result: 'hello-world' }),
      failed: SlugifyResponse.create({ error: 'text too long' }),
      call: { text: 'Hello World', separator: '-', uppercase: false, maxLen: 0 },
      output: 'hello-world',
    },
    {
      tab: 'Obfuscator',
      placeholder: 'sk-AbCdEfGhIjKlMnOpQrStUvWxYz...',
      fn: () => client.stringObfuscate as unknown as Mock,
      input: 'sk-secret-token-1234',
      ok: StringObfuscateResponse.create({ result: 'sk-s************1234' }),
      failed: StringObfuscateResponse.create({ error: 'keep exceeds length' }),
      call: { text: 'sk-secret-token-1234', keepStart: 4, keepEnd: 4, maskChar: '*' },
      output: 'sk-s************1234',
    },
    {
      tab: 'NATO Alphabet',
      placeholder: 'SOS',
      fn: () => client.natoAlphabet as unknown as Mock,
      input: 'SOS',
      ok: NatoResponse.create({ result: 'Sierra Oscar Sierra' }),
      failed: NatoResponse.create({ error: 'unsupported character' }),
      call: { text: 'SOS', action: 'encode' },
      output: 'Sierra Oscar Sierra',
    },
    {
      tab: 'Numeronym',
      placeholder: 'internationalization kubernetes accessibility',
      fn: () => client.numeronymGenerate as unknown as Mock,
      input: 'internationalization',
      ok: NumeronymResponse.create({ result: 'mocked-numeronym', words: ['mocked-numeronym'] }),
      failed: NumeronymResponse.create({ error: 'nothing to convert' }),
      call: { text: 'internationalization' },
      output: 'mocked-numeronym',
    },
  ];

  describe.each(tabs)('$tab', ({ tab, placeholder, fn, input, ok, failed, call, output }) => {
    const type = (value: string) =>
      fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } });

    it('sends the debounced input and shows the result', async () => {
      fn().mockResolvedValue(ok);
      openTab(tab);

      type(input);

      expect(await screen.findByText(output, {}, wait)).toBeInTheDocument();
      expect(fn()).toHaveBeenCalledWith(call);
    });

    it('debounces rapid typing into a single request', async () => {
      fn().mockResolvedValue(ok);
      openTab(tab);

      type('a');
      type('ab');
      type(input);

      await screen.findByText(output, {}, wait);
      expect(fn()).toHaveBeenCalledTimes(1);
    });

    it('shows the backend error without a result', async () => {
      fn().mockResolvedValue(failed);
      openTab(tab);

      type(input);

      expect(await screen.findByText(failed.error, {}, wait)).toBeInTheDocument();
      expect(screen.queryByText(output)).not.toBeInTheDocument();
    });

    it('shows the failure when the request is rejected', async () => {
      fn().mockRejectedValue(new Error('network down'));
      openTab(tab);

      type(input);

      expect(await screen.findByText('Error: network down', {}, wait)).toBeInTheDocument();
    });

    it('does not call the backend for a blank input', async () => {
      openTab(tab);

      type('   ');
      await settle();

      expect(fn()).not.toHaveBeenCalled();
    });

    it('copies the result', async () => {
      fn().mockResolvedValue(ok);
      openTab(tab);
      type(input);
      await screen.findByText(output, {}, wait);

      fireEvent.click(screen.getByRole('button', { name: /Copy/ }));

      await waitFor(() => expect(writeText).toHaveBeenCalledWith(output));
      expect(await screen.findByText('Copied')).toBeInTheDocument();
    });
  });

  describe('Slugify options', () => {
    it.each([
      ['separator', () => screen.getByRole('combobox'), '_', { separator: '_' }],
      ['uppercase', () => screen.getByRole('checkbox'), true, { uppercase: true }],
      ['max length', () => screen.getByRole('spinbutton'), '20', { maxLen: 20 }],
    ])('re-queries with the %s option', async (_name, control, value, expected) => {
      (client.slugify as unknown as Mock).mockResolvedValue(SlugifyResponse.create({ result: 'x' }));
      openTab('Slugify');
      fireEvent.change(screen.getByPlaceholderText('Hello Wörld! This is a test...'), { target: { value: 'Hello' } });
      await waitFor(() => expect(client.slugify).toHaveBeenCalledTimes(1), wait);

      if (typeof value === 'boolean') fireEvent.click(control());
      else fireEvent.change(control(), { target: { value } });

      await waitFor(
        () => expect(client.slugify).toHaveBeenLastCalledWith(expect.objectContaining(expected)),
        wait,
      );
    });
  });

  describe('Obfuscator options', () => {
    it.each([
      ['keep start', 0, '2', { keepStart: 2 }],
      ['keep end', 1, '6', { keepEnd: 6 }],
    ])('re-queries with the %s option', async (_name, index, value, expected) => {
      (client.stringObfuscate as unknown as Mock).mockResolvedValue(StringObfuscateResponse.create({ result: 'x' }));
      openTab('Obfuscator');
      fireEvent.change(screen.getByPlaceholderText('sk-AbCdEfGhIjKlMnOpQrStUvWxYz...'), { target: { value: 'secret' } });
      await waitFor(() => expect(client.stringObfuscate).toHaveBeenCalledTimes(1), wait);

      fireEvent.change(screen.getAllByRole('spinbutton')[index], { target: { value } });

      await waitFor(
        () => expect(client.stringObfuscate).toHaveBeenLastCalledWith(expect.objectContaining(expected)),
        wait,
      );
    });

    it.each([
      ['uses the chosen mask character', '#', '#'],
      ['falls back to * when the mask is cleared', '', '*'],
    ])('%s', async (_name, typed, expected) => {
      (client.stringObfuscate as unknown as Mock).mockResolvedValue(StringObfuscateResponse.create({ result: 'x' }));
      openTab('Obfuscator');
      fireEvent.change(screen.getByPlaceholderText('sk-AbCdEfGhIjKlMnOpQrStUvWxYz...'), { target: { value: 'secret' } });
      await waitFor(() => expect(client.stringObfuscate).toHaveBeenCalledTimes(1), wait);

      fireEvent.change(screen.getAllByRole('textbox')[1], { target: { value: typed } });

      await waitFor(
        () => expect(client.stringObfuscate).toHaveBeenLastCalledWith(expect.objectContaining({ maskChar: expected })),
        wait,
      );
    });
  });

  describe('NATO direction', () => {
    it('decodes when switched to NATO → Text', async () => {
      (client.natoAlphabet as unknown as Mock).mockResolvedValue(NatoResponse.create({ result: 'SOS' }));
      openTab('NATO Alphabet');

      fireEvent.click(screen.getByRole('button', { name: 'NATO → Text' }));
      fireEvent.change(screen.getByPlaceholderText('Sierra Oscar Sierra'), { target: { value: 'Sierra Oscar Sierra' } });

      await waitFor(
        () => expect(client.natoAlphabet).toHaveBeenCalledWith({ text: 'Sierra Oscar Sierra', action: 'decode' }),
        wait,
      );
    });
  });

  describe('Numeronym table', () => {
    const type = (value: string) =>
      fireEvent.change(screen.getByPlaceholderText('internationalization kubernetes accessibility'), { target: { value } });

    it('lists each word with its numeronym when there are several', async () => {
      (client.numeronymGenerate as unknown as Mock).mockResolvedValue(
        NumeronymResponse.create({ result: 'i18n k8s a11y', words: ['i18n', 'k8s', 'a11y'] }),
      );
      openTab('Numeronym');

      type('internationalization kubernetes accessibility');

      expect(await screen.findByText('kubernetes', {}, wait)).toBeInTheDocument();
      expect(screen.getByText('k8s')).toBeInTheDocument();
      expect(screen.getByText('accessibility')).toBeInTheDocument();
      expect(screen.getByText('a11y')).toBeInTheDocument();
    });

    it('falls back to the original word when the backend returns fewer results', async () => {
      (client.numeronymGenerate as unknown as Mock).mockResolvedValue(
        NumeronymResponse.create({ result: 'i18n', words: ['i18n'] }),
      );
      openTab('Numeronym');

      type('internationalization cat');

      expect(await screen.findAllByText('cat', {}, wait)).toHaveLength(2);
    });

    it('omits the table for a single word', async () => {
      (client.numeronymGenerate as unknown as Mock).mockResolvedValue(
        NumeronymResponse.create({ result: 'one-word-result', words: ['one-word-result'] }),
      );
      openTab('Numeronym');

      type('internationalization');

      await screen.findByText('one-word-result', {}, wait);
      expect(screen.queryByRole('table')).not.toBeInTheDocument();
    });
  });
});

describe('Hidden Chars tab', () => {
  const placeholder = 'Paste text here to inspect for hidden characters...';
  const type = (value: string) => fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } });
  const hidden = (count: number) =>
    HiddenCharsResponse.create({
      hasHidden: true,
      annotated: 'a[U+200B]b',
      cleaned: 'ab',
      chars: Array.from({ length: count }, (_, i) => ({ name: `ZERO WIDTH ${i}`, codepoint: `U+200${i}`, count: i + 2 })),
    });

  it('reports clean text', async () => {
    (client.hiddenChars as unknown as Mock).mockResolvedValue(HiddenCharsResponse.create({ hasHidden: false }));
    openTab('Hidden Chars');

    type('plain');

    expect(await screen.findByText(/No hidden characters found/, {}, wait)).toBeInTheDocument();
    expect(client.hiddenChars).toHaveBeenCalledWith({ text: 'plain' });
  });

  it.each([
    [1, '1 type of hidden characters found'],
    [2, '2 types of hidden characters found'],
  ])('lists %i hidden character type(s)', async (count, summary) => {
    (client.hiddenChars as unknown as Mock).mockResolvedValue(hidden(count));
    openTab('Hidden Chars');

    type('a​b');

    expect(await screen.findByText(summary, { exact: false }, wait)).toBeInTheDocument();
    expect(screen.getByText('ZERO WIDTH 0')).toBeInTheDocument();
    expect(screen.getByText('U+2000')).toBeInTheDocument();
    expect(screen.getByText('a[U+200B]b')).toBeInTheDocument();
    expect(screen.getByText('ab')).toBeInTheDocument();
  });

  it('copies the cleaned text', async () => {
    (client.hiddenChars as unknown as Mock).mockResolvedValue(hidden(1));
    openTab('Hidden Chars');
    type('a​b');
    await screen.findByText('ab', {}, wait);

    fireEvent.click(screen.getAllByRole('button', { name: /Copy/ })[1]);

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('ab'));
  });

  it.each([
    ['the backend error', () => (client.hiddenChars as unknown as Mock).mockResolvedValue(HiddenCharsResponse.create({ error: 'bad text' })), 'bad text'],
    ['the failure when the request is rejected', () => (client.hiddenChars as unknown as Mock).mockRejectedValue(new Error('boom')), 'Error: boom'],
  ])('shows %s', async (_name, arrange, message) => {
    arrange();
    openTab('Hidden Chars');

    type('x');

    expect(await screen.findByText(message, {}, wait)).toBeInTheDocument();
  });
});

describe('Text Replacer tab', () => {
  const type = (placeholder: string, value: string) =>
    fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } });
  const fill = () => {
    type('Paste your text here...', 'foo foo');
    type('foo', 'foo');
    type('bar', 'baz');
  };

  it('replaces text and reports the number of replacements', async () => {
    (client.textReplace as unknown as Mock).mockResolvedValue(TextReplaceResponse.create({ result: 'baz baz', count: 2 }));
    openTab('Text Replacer');

    fill();

    expect(await screen.findByText('2 replacements made', {}, wait)).toBeInTheDocument();
    expect(screen.getByDisplayValue('baz baz')).toBeInTheDocument();
    expect(client.textReplace).toHaveBeenLastCalledWith({
      text: 'foo foo', find: 'foo', replaceWith: 'baz', useRegex: false, caseInsensitive: false,
    });
  });

  it('uses the singular for one replacement', async () => {
    (client.textReplace as unknown as Mock).mockResolvedValue(TextReplaceResponse.create({ result: 'baz', count: 1 }));
    openTab('Text Replacer');

    fill();

    expect(await screen.findByText('1 replacement made', {}, wait)).toBeInTheDocument();
  });

  it('shows the count but no result when nothing matched', async () => {
    (client.textReplace as unknown as Mock).mockResolvedValue(TextReplaceResponse.create({ result: '', count: 0 }));
    openTab('Text Replacer');

    fill();

    expect(await screen.findByText('0 replacements made', {}, wait)).toBeInTheDocument();
    expect(screen.queryByText('Result')).not.toBeInTheDocument();
  });

  it.each([
    ['Use regex', 'useRegex'],
    ['Case insensitive', 'caseInsensitive'],
  ])('sends the "%s" option', async (label, key) => {
    (client.textReplace as unknown as Mock).mockResolvedValue(TextReplaceResponse.create({ result: 'x', count: 1 }));
    openTab('Text Replacer');
    fill();
    await waitFor(() => expect(client.textReplace).toHaveBeenCalled(), wait);

    fireEvent.click(screen.getByLabelText(label));

    await waitFor(
      () => expect(client.textReplace).toHaveBeenLastCalledWith(expect.objectContaining({ [key]: true })),
      wait,
    );
  });

  it('switches the find placeholder and label in regex mode', () => {
    openTab('Text Replacer');

    fireEvent.click(screen.getByLabelText('Use regex'));

    expect(screen.getByPlaceholderText('^hello.+')).toBeInTheDocument();
    expect(screen.getByText('Find (regex)')).toBeInTheDocument();
  });

  it.each([
    ['without text', () => type('foo', 'foo')],
    ['without a search term', () => type('Paste your text here...', 'foo foo')],
  ])('does not call the backend %s', async (_name, act) => {
    openTab('Text Replacer');

    act();
    await settle();

    expect(client.textReplace).not.toHaveBeenCalled();
  });

  it('copies the result', async () => {
    (client.textReplace as unknown as Mock).mockResolvedValue(TextReplaceResponse.create({ result: 'baz baz', count: 2 }));
    openTab('Text Replacer');
    fill();
    await screen.findByDisplayValue('baz baz', {}, wait);

    fireEvent.click(screen.getByRole('button', { name: /Copy/ }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('baz baz'));
  });

  it.each([
    ['the backend error', () => (client.textReplace as unknown as Mock).mockResolvedValue(TextReplaceResponse.create({ error: 'invalid regex' })), 'invalid regex'],
    ['the failure when the request is rejected', () => (client.textReplace as unknown as Mock).mockRejectedValue(new Error('boom')), 'Error: boom'],
  ])('shows %s', async (_name, arrange, message) => {
    arrange();
    openTab('Text Replacer');

    fill();

    expect(await screen.findByText(message, {}, wait)).toBeInTheDocument();
  });
});

describe('List Tools tab', () => {
  const type = (value: string) => fireEvent.change(screen.getByRole('textbox'), { target: { value } });

  it('processes a list with the default sort and reports line counts', async () => {
    (client.listProcess as unknown as Mock).mockResolvedValue(
      ListResponse.create({ result: 'apple\nbanana', inputCount: 4, outputCount: 2 }),
    );
    openTab('List Tools');

    type('banana\napple\napple\napple');

    expect(await screen.findByText('Input: 4 lines → Output: 2 lines', {}, wait)).toBeInTheDocument();
    expect(client.listProcess).toHaveBeenCalledWith({
      text: 'banana\napple\napple\napple', action: ListAction.LIST_SORT_AZ, caseInsensitive: false,
    });
    expect(screen.getAllByRole('textbox')[1]).toHaveValue('apple\nbanana');
  });

  it('uses the singular for single lines', async () => {
    (client.listProcess as unknown as Mock).mockResolvedValue(ListResponse.create({ result: 'a', inputCount: 1, outputCount: 1 }));
    openTab('List Tools');

    type('a');

    expect(await screen.findByText('Input: 1 line → Output: 1 line', {}, wait)).toBeInTheDocument();
  });

  it.each([
    ['Sort Z → A', ListAction.LIST_SORT_ZA],
    ['Sort numeric', ListAction.LIST_SORT_NUMERIC],
    ['Shuffle', ListAction.LIST_SHUFFLE],
    ['Remove duplicates', ListAction.LIST_DEDUPE],
    ['Reverse', ListAction.LIST_REVERSE],
  ])('sends the "%s" action', async (label, action) => {
    (client.listProcess as unknown as Mock).mockResolvedValue(ListResponse.create({ result: 'x', inputCount: 1, outputCount: 1 }));
    openTab('List Tools');
    type('b\na');
    await waitFor(() => expect(client.listProcess).toHaveBeenCalledTimes(1), wait);

    const select = screen.getByRole('combobox') as HTMLSelectElement;
    const option = Array.from(select.options).find((o) => o.text === label)!;
    fireEvent.change(select, { target: { value: option.value } });

    await waitFor(() => expect(client.listProcess).toHaveBeenLastCalledWith(expect.objectContaining({ action })), wait);
  });

  it('sends the case-insensitive option', async () => {
    (client.listProcess as unknown as Mock).mockResolvedValue(ListResponse.create({ result: 'x', inputCount: 1, outputCount: 1 }));
    openTab('List Tools');
    type('a\nA');
    await waitFor(() => expect(client.listProcess).toHaveBeenCalledTimes(1), wait);

    fireEvent.click(screen.getByRole('checkbox'));

    await waitFor(
      () => expect(client.listProcess).toHaveBeenLastCalledWith(expect.objectContaining({ caseInsensitive: true })),
      wait,
    );
  });

  describe('frequency action', () => {
    const chooseFrequency = () => {
      const select = screen.getByRole('combobox') as HTMLSelectElement;
      const option = Array.from(select.options).find((o) => o.text === 'Frequency count')!;
      fireEvent.change(select, { target: { value: option.value } });
    };

    it('renders a frequency table with percentages and a placeholder for empty lines', async () => {
      (client.listProcess as unknown as Mock).mockResolvedValue(
        ListResponse.create({
          result: 'apple: 3',
          inputCount: 4,
          outputCount: 2,
          frequency: [{ line: 'apple', count: 3 }, { line: '', count: 1 }],
        }),
      );
      openTab('List Tools');
      chooseFrequency();

      type('apple\napple\napple\n');

      expect(await screen.findByText('75.0%', {}, wait)).toBeInTheDocument();
      expect(screen.getByText('25.0%')).toBeInTheDocument();
      expect(screen.getByText('(empty)')).toBeInTheDocument();
      expect(screen.getByRole('table')).toBeInTheDocument();
    });

    it('shows 0% when the input count is zero', async () => {
      (client.listProcess as unknown as Mock).mockResolvedValue(
        ListResponse.create({ result: 'x', inputCount: 0, outputCount: 0, frequency: [{ line: 'x', count: 1 }] }),
      );
      openTab('List Tools');
      chooseFrequency();

      type('x');

      expect(await screen.findByText('0%', {}, wait)).toBeInTheDocument();
    });

    it('falls back to plain output when there is no frequency data', async () => {
      (client.listProcess as unknown as Mock).mockResolvedValue(
        ListResponse.create({ result: 'plain', inputCount: 1, outputCount: 1, frequency: [] }),
      );
      openTab('List Tools');
      chooseFrequency();

      type('x');

      expect(await screen.findByDisplayValue('plain', {}, wait)).toBeInTheDocument();
      expect(screen.queryByRole('table')).not.toBeInTheDocument();
    });
  });

  it('copies the result', async () => {
    (client.listProcess as unknown as Mock).mockResolvedValue(ListResponse.create({ result: 'a\nb', inputCount: 2, outputCount: 2 }));
    openTab('List Tools');
    type('b\na');
    await screen.findByText('Input: 2 lines → Output: 2 lines', {}, wait);

    fireEvent.click(screen.getByRole('button', { name: /Copy/ }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('a\nb'));
  });

  it.each([
    ['the backend error', () => (client.listProcess as unknown as Mock).mockResolvedValue(ListResponse.create({ error: 'too many lines' })), 'too many lines'],
    ['the failure when the request is rejected', () => (client.listProcess as unknown as Mock).mockRejectedValue(new Error('boom')), 'Error: boom'],
  ])('shows %s', async (_name, arrange, message) => {
    arrange();
    openTab('List Tools');

    type('a');

    expect(await screen.findByText(message, {}, wait)).toBeInTheDocument();
  });

  it('does not call the backend for a blank list', async () => {
    openTab('List Tools');

    type('  \n ');
    await settle();

    expect(client.listProcess).not.toHaveBeenCalled();
  });
});
