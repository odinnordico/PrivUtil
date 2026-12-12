import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BaseTool } from '../components/BaseTool';
import { client } from '../lib/client';
import { BaseConvertResponse } from '../proto/proto/privutil';

vi.mock('../lib/client', () => ({
  client: { baseConvert: vi.fn() },
}));

const baseConvert = client.baseConvert as unknown as Mock;
const wait = { timeout: 2000 };

const converted = BaseConvertResponse.create({
  decimal: '255',
  hex: 'ff',
  binary: '11111111',
  octal: '377',
  base64: '/w',
});

const fields = {
  decimal: 'e.g. 255',
  hex: 'e.g. FF',
  binary: 'e.g. 11111111',
  octal: 'e.g. 377',
  base64: 'e.g. /w',
};

beforeEach(() => {
  vi.resetAllMocks();
});

const field = (placeholder: string) => screen.getByPlaceholderText(placeholder);

describe('BaseTool', () => {
  it.each([
    ['decimal', fields.decimal, '255', 10],
    ['hexadecimal', fields.hex, 'ff', 16],
    ['binary', fields.binary, '11111111', 2],
    ['octal', fields.octal, '377', 8],
    ['base64', fields.base64, '/w', 64],
  ])('converts a %s value and fills every field', async (_name, placeholder, typed, sourceBase) => {
    baseConvert.mockResolvedValue(converted);
    render(<BaseTool />);

    fireEvent.change(field(placeholder), { target: { value: typed } });

    await waitFor(() => expect(baseConvert).toHaveBeenCalledWith({ input: typed, sourceBase }), wait);
    await waitFor(() => expect(field(fields.decimal)).toHaveValue('255'), wait);
    expect(field(fields.hex)).toHaveValue('ff');
    expect(field(fields.binary)).toHaveValue('11111111');
    expect(field(fields.octal)).toHaveValue('377');
    expect(field(fields.base64)).toHaveValue('/w');
  });

  it('trims the input before converting', async () => {
    baseConvert.mockResolvedValue(converted);
    render(<BaseTool />);

    fireEvent.change(field(fields.hex), { target: { value: '  ff ' } });

    await waitFor(() => expect(baseConvert).toHaveBeenCalledWith({ input: 'ff', sourceBase: 16 }), wait);
  });

  it('debounces rapid typing into a single request', async () => {
    baseConvert.mockResolvedValue(converted);
    render(<BaseTool />);

    fireEvent.change(field(fields.decimal), { target: { value: '2' } });
    fireEvent.change(field(fields.decimal), { target: { value: '25' } });
    fireEvent.change(field(fields.decimal), { target: { value: '255' } });

    await waitFor(() => expect(field(fields.hex)).toHaveValue('ff'), wait);
    expect(baseConvert).toHaveBeenCalledTimes(1);
    expect(baseConvert).toHaveBeenCalledWith({ input: '255', sourceBase: 10 });
  });

  it('clears every field without calling the backend when the input is emptied', async () => {
    baseConvert.mockResolvedValue(converted);
    render(<BaseTool />);
    fireEvent.change(field(fields.decimal), { target: { value: '255' } });
    await waitFor(() => expect(field(fields.hex)).toHaveValue('ff'), wait);

    fireEvent.change(field(fields.decimal), { target: { value: ' ' } });

    await waitFor(() => expect(field(fields.hex)).toHaveValue(''), wait);
    expect(field(fields.binary)).toHaveValue('');
    expect(field(fields.octal)).toHaveValue('');
    expect(field(fields.base64)).toHaveValue('');
    expect(baseConvert).toHaveBeenCalledTimes(1);
  });

  it('keeps the typed value and leaves other fields alone when the backend reports an error', async () => {
    baseConvert.mockResolvedValue(BaseConvertResponse.create({ error: 'invalid digit' }));
    render(<BaseTool />);

    fireEvent.change(field(fields.binary), { target: { value: '12' } });

    await waitFor(() => expect(baseConvert).toHaveBeenCalledTimes(1), wait);
    expect(field(fields.binary)).toHaveValue('12');
    expect(field(fields.decimal)).toHaveValue('');
  });

  it('logs and survives a failed request', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    baseConvert.mockRejectedValue(new Error('network down'));
    render(<BaseTool />);

    fireEvent.change(field(fields.decimal), { target: { value: '1' } });

    await waitFor(() => expect(consoleError).toHaveBeenCalled(), wait);
    expect(field(fields.decimal)).toHaveValue('1');
    consoleError.mockRestore();
  });

  it('does not call the backend when unmounted before the debounce fires', async () => {
    const { unmount } = render(<BaseTool />);
    fireEvent.change(field(fields.decimal), { target: { value: '1' } });
    unmount();

    await new Promise((r) => setTimeout(r, 350));

    expect(baseConvert).not.toHaveBeenCalled();
  });
});
