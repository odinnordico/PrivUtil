import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MarkdownTool } from '../components/MarkdownTool';
import { client } from '../lib/client';
import { TextResponse } from '../proto/proto/privutil';
import { deferred } from './helpers';

vi.mock('../lib/client', () => ({
  client: { markdownToHtml: vi.fn(), htmlToMarkdown: vi.fn() },
}));

const markdownToHtml = client.markdownToHtml as unknown as Mock;
const htmlToMarkdown = client.htmlToMarkdown as unknown as Mock;

beforeEach(() => {
  vi.resetAllMocks();
});

const [inputBox, outputBox] = [() => screen.getAllByRole('textbox')[0], () => screen.getAllByRole('textbox')[1]];
const convert = () => fireEvent.click(screen.getByRole('button', { name: 'Convert' }));

describe('MarkdownTool', () => {
  it('defaults to Markdown → HTML', () => {
    render(<MarkdownTool />);

    expect(screen.getByText('Markdown to HTML')).toBeInTheDocument();
    expect(screen.getByText('Markdown Input')).toBeInTheDocument();
    expect(screen.getByText('HTML Output')).toBeInTheDocument();
  });

  it.each([
    ['Markdown → HTML', () => markdownToHtml, () => htmlToMarkdown, '# Title', '<h1>Title</h1>'],
    ['HTML → Markdown', () => htmlToMarkdown, () => markdownToHtml, '<h1>Title</h1>', '# Title'],
  ])('converts using %s', async (tab, expectedCall, otherCall, input, output) => {
    expectedCall().mockResolvedValue(TextResponse.create({ text: output }));
    render(<MarkdownTool />);
    fireEvent.click(screen.getByRole('button', { name: tab }));

    fireEvent.change(inputBox(), { target: { value: input } });
    convert();

    await waitFor(() => expect(outputBox()).toHaveValue(output));
    expect(expectedCall()).toHaveBeenCalledWith({ text: input });
    expect(otherCall()).not.toHaveBeenCalled();
  });

  it('switches labels and placeholders between directions', () => {
    render(<MarkdownTool />);

    fireEvent.click(screen.getByRole('button', { name: 'HTML → Markdown' }));

    expect(screen.getByText('HTML to Markdown')).toBeInTheDocument();
    expect(screen.getByText('HTML Input')).toBeInTheDocument();
    expect(screen.getByText('Markdown Output')).toBeInTheDocument();
    expect(inputBox()).toHaveAttribute('placeholder', expect.stringContaining('<h1>Hello World</h1>'));
  });

  it('disables the button while converting', async () => {
    const pending = deferred<TextResponse>();
    markdownToHtml.mockReturnValue(pending.promise);
    render(<MarkdownTool />);

    convert();

    const busy = await screen.findByRole('button', { name: 'Converting…' });
    expect(busy).toBeDisabled();

    pending.resolve(TextResponse.create({ text: 'done' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Convert' })).toBeEnabled());
  });

  it('shows the error and clears the output when conversion fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    markdownToHtml.mockResolvedValueOnce(TextResponse.create({ text: '<p>ok</p>' }));
    markdownToHtml.mockRejectedValueOnce(new Error('boom'));
    render(<MarkdownTool />);
    convert();
    await waitFor(() => expect(outputBox()).toHaveValue('<p>ok</p>'));

    convert();

    expect(await screen.findByText('Error: boom')).toBeInTheDocument();
    expect(outputBox()).toHaveValue('');
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('clears the output and error when the direction changes', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    markdownToHtml.mockRejectedValue(new Error('boom'));
    render(<MarkdownTool />);
    convert();
    await screen.findByText('Error: boom');

    fireEvent.click(screen.getByRole('button', { name: 'HTML → Markdown' }));

    expect(screen.queryByText('Error: boom')).not.toBeInTheDocument();
    consoleError.mockRestore();
  });

  it('clears a previous result when switching back to Markdown → HTML', async () => {
    htmlToMarkdown.mockResolvedValue(TextResponse.create({ text: '# Title' }));
    render(<MarkdownTool />);
    fireEvent.click(screen.getByRole('button', { name: 'HTML → Markdown' }));
    convert();
    await waitFor(() => expect(outputBox()).toHaveValue('# Title'));

    fireEvent.click(screen.getByRole('button', { name: 'Markdown → HTML' }));

    expect(outputBox()).toHaveValue('');
  });
});
